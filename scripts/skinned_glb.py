"""Finish Blender's single-buffer character exports without rebaking animation."""
import json
import math
import struct

import bpy
from mathutils import Vector


def corner_tangents(positions, normals, uvs, triangles):
    # Compute MikkTSpace after triangulation, in the actual exported UV space.
    mesh = bpy.data.meshes.new('Tangent bake')
    try:
        mesh.from_pydata(positions, [], triangles, shade_flat=False)
        mesh.update()
        mesh.normals_split_custom_set_from_vertices(normals)
        uv = mesh.uv_layers.new()
        uv.data.foreach_set('uv', [x for tri in triangles for i in tri for x in uvs[i]])
        mesh.calc_tangents(uvmap=uv.name)
        tangents = []
        for loop in mesh.loops:
            normal = Vector(normals[loop.vertex_index])
            tangent = loop.tangent - normal * loop.tangent.dot(normal)
            if tangent.length_squared < 1e-10:  # pinched UVs on clothing seams
                tangent = normal.orthogonal()
            tangents.append((*tangent.normalized(), loop.bitangent_sign))
        return tangents
    finally:
        bpy.data.meshes.remove(mesh)


def clean_primitive(doc, chunks, primitive):
    # The authoring scripts export indexed triangles with independent, tightly
    # packed attribute views. Never silently rewrite a compressed or shared view.
    attrs = primitive['attributes']
    assert primitive.get('mode', 4) == 4 and 'targets' not in primitive

    def layout(a, width):
        code = {5121: 'B', 5123: 'H', 5125: 'I', 5126: 'f'}[a['componentType']]
        return struct.Struct('<' + str(width) + code)

    def rows(index):
        a = doc['accessors'][index]
        view = doc['bufferViews'][a['bufferView']]
        width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        fmt = layout(a, width)
        assert not a.get('byteOffset') and not a.get('sparse') and not view.get('byteStride')
        assert fmt.size * a['count'] == view['byteLength']
        return list(fmt.iter_unpack(chunks[a['bufferView']]))

    indices = [i for i, in rows(primitive['indices'])]
    attributes = {name: rows(index) for name, index in attrs.items()}
    positions, normals = attributes['POSITION'], attributes['NORMAL']
    triangles = []
    for offset in range(0, len(indices), 3):
        tri = indices[offset:offset + 3]
        a, b, c = (positions[i] for i in tri)
        # Stay in double precision here. Some of the bevels are small enough
        # that normalizing a float32 cross product produces a zero vector.
        x, y, z = (v - u for u, v in zip(a, b))
        u, v, w = (v - u for u, v in zip(a, c))
        face = (y * w - z * v, z * u - x * w, x * v - y * u)
        area = math.hypot(*face)
        if not area:
            continue  # coincident vertices on caps and sphere poles
        # Sharp cloth folds can point behind all three interpolated normals.
        # Split just those corners, preserving winding, UVs and skin weights.
        if all(sum(n * d for n, d in zip(normals[i], face)) < -.1 * area for i in tri):
            face = tuple(d / area for d in face)
            for j, old in enumerate(tri):
                tri[j] = len(positions)
                for name, values in attributes.items():
                    values.append(face if name == 'NORMAL' else values[old])
        triangles.append(tri)

    material = doc['materials'][primitive['material']]
    if 'normalTexture' in material and 'TANGENT' not in attrs:
        tangents = corner_tangents(positions, normals, attributes['TEXCOORD_0'], triangles)
        attributes['TANGENT'] = [None] * len(positions)
        attrs['TANGENT'] = len(doc['accessors'])
        doc['accessors'].append(dict(bufferView=len(chunks), componentType=5126, type='VEC4'))
        doc['bufferViews'].append(dict(buffer=0, target=34962))
        chunks.append(b'')
        # Split mirrored UV islands that shared an index before the bake.
        corners = {}
        for j, tangent in enumerate(tangents):
            tri, k = triangles[j // 3], j % 3
            i = tri[k]
            key = (i, tangent[3])
            if key not in corners:
                if attributes['TANGENT'][i] is None:
                    corners[key] = i
                    attributes['TANGENT'][i] = tangent
                else:
                    corners[key] = len(positions)
                    for name, values in attributes.items():
                        values.append(tangent if name == 'TANGENT' else values[i])
            tri[k] = corners[key]

    def write(index, values):
        a = doc['accessors'][index]
        fmt = layout(a, len(values[0]))
        chunks[a['bufferView']] = b''.join(fmt.pack(*row) for row in values)
        a['count'] = len(values)
        if 'min' in a:
            a['min'] = list(map(min, zip(*values)))
            a['max'] = list(map(max, zip(*values)))

    used = sorted({i for tri in triangles for i in tri})
    remap = {old: new for new, old in enumerate(used)}
    write(primitive['indices'], [(remap[i],) for tri in triangles for i in tri])
    for name, index in attrs.items():
        write(index, [attributes[name][i] for i in used])
    return len(triangles)


def finish_skin(path, *, extras=None, colors=None):
    data = path.read_bytes()
    length = struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20:20 + length])
    assert len(doc['buffers']) == len(doc['scenes']) == 1
    if extras:
        doc['extras'] = extras
    for material in doc['materials']:
        if material.get('name') == 'Hair':
            material.update(alphaMode='MASK', alphaCutoff=.38)
        if colors and material['name'] in colors:
            material.setdefault('pbrMetallicRoughness', {})['baseColorFactor'] = colors[material['name']]

    # Skinning is in scene space. Blender puts each mesh under its rig, whose
    # transform glTF viewers ignore for a skinned child. Keep the bones there.
    roots = doc['scenes'][0]['nodes']
    for root in list(roots):
        rig = doc['nodes'][root]
        for child in list(rig.get('children', [])):
            if 'skin' in doc['nodes'][child]:
                assert not {'matrix', 'rotation', 'translation', 'scale'}.intersection(rig)
                assert all(c['target'].get('node') != root for a in doc['animations'] for c in a['channels'])
                rig['children'].remove(child)
                roots.append(child)

    binary = memoryview(data)[28 + length:]
    chunks = []
    for view in doc['bufferViews']:
        start = view.get('byteOffset', 0)
        chunks.append(binary[start:start + view['byteLength']])
    primitives = [p for mesh in doc['meshes'] for p in mesh['primitives']]
    views = [doc['accessors'][i]['bufferView'] for p in primitives
             for i in (p['indices'], *p['attributes'].values())]
    assert len(views) == len(set(views)), 'Expected one buffer view per character attribute'
    triangles = sum(clean_primitive(doc, chunks, p) for p in primitives)
    packed = bytearray()
    for view, chunk in zip(doc['bufferViews'], chunks):
        view.update(byteOffset=len(packed), byteLength=len(chunk))
        packed.extend(chunk)
        packed.extend(bytes(-len(packed) % 4))
    doc['buffers'][0]['byteLength'] = len(packed)
    encoded = json.dumps(doc, separators=(',', ':')).encode()
    encoded += b' ' * (-len(encoded) % 4)
    header = struct.pack('<4sIII4s', b'glTF', 2, 28 + len(encoded) + len(packed), len(encoded), b'JSON')
    path.write_bytes(header + encoded + struct.pack('<I4s', len(packed), b'BIN\0') + packed)
    return doc, triangles
