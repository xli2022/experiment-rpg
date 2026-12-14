"""Zero-dependency pure-Python glTF 2.0 binary (.glb) exporter for Blender 5.0+.

Works without numpy/io_scene_gltf2 while producing spec-compliant glTF 2.0
binary files with hierarchical EMPTY pivots, smooth/sharp corner normals, UVs,
and Principled BSDF PBR materials.
"""
import json
import struct
import bpy
from mathutils import Matrix


def _to_gltf_vec(v):
    return (float(v[0]), float(v[2]), float(-v[1]))


def _extract_material(mat, mat_cache, materials_json):
    if mat is None:
        return None
    if mat.name in mat_cache:
        return mat_cache[mat.name]
    idx = len(materials_json)
    mat_cache[mat.name] = idx

    base_color = [1.0, 1.0, 1.0, 1.0]
    roughness = 0.5
    metallic = 0.0
    emissive = [0.0, 0.0, 0.0]
    alpha = 1.0
    if mat.use_nodes and mat.node_tree:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if bsdf:
            if 'Base Color' in bsdf.inputs:
                c = bsdf.inputs['Base Color'].default_value
                base_color = [float(c[0]), float(c[1]), float(c[2]), float(c[3])]
            if 'Roughness' in bsdf.inputs:
                roughness = float(bsdf.inputs['Roughness'].default_value)
            if 'Metallic' in bsdf.inputs:
                metallic = float(bsdf.inputs['Metallic'].default_value)
            if 'Alpha' in bsdf.inputs:
                alpha = float(bsdf.inputs['Alpha'].default_value)
                base_color[3] = alpha
            if 'Emission Color' in bsdf.inputs and 'Emission Strength' in bsdf.inputs:
                ec = bsdf.inputs['Emission Color'].default_value
                es = float(bsdf.inputs['Emission Strength'].default_value)
                if es > 0:
                    emissive = [
                        min(1.0, float(ec[0]) * es),
                        min(1.0, float(ec[1]) * es),
                        min(1.0, float(ec[2]) * es),
                    ]
    entry = {
        'name': mat.name,
        'pbrMetallicRoughness': {
            'baseColorFactor': base_color,
            'metallicFactor': metallic,
            'roughnessFactor': roughness,
        },
        'doubleSided': False,
    }
    if any(v > 1e-4 for v in emissive):
        entry['emissiveFactor'] = emissive
    if alpha < 0.99:
        entry['alphaMode'] = 'BLEND'
    materials_json.append(entry)
    return idx


def _mesh_to_gltf(obj, xform, depsgraph, mat_cache, materials_json, buffer_views, accessors, bin_buf):
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()

    uv_layer = mesh.uv_layers.active.data if mesh.uv_layers.active else None
    color_attr = None
    if hasattr(mesh, 'color_attributes') and len(mesh.color_attributes):
        color_attr = mesh.color_attributes.active_color or mesh.color_attributes[0]
    color_domain = color_attr.domain if color_attr else None
    corner_normals = mesh.corner_normals if hasattr(mesh, 'corner_normals') else None
    normal_mat = xform.to_3x3().inverted_safe().transposed()

    # Bucket loop-triangles by material index
    buckets = {}
    for tri in mesh.loop_triangles:
        buckets.setdefault(tri.material_index, []).append(tri)

    primitives = []
    for mat_slot_idx in sorted(buckets):
        tris = buckets[mat_slot_idx]
        mat = obj.material_slots[mat_slot_idx].material if mat_slot_idx < len(obj.material_slots) else None
        mat_idx = _extract_material(mat, mat_cache, materials_json)

        positions = []
        normals = []
        uvs = []
        colors = []
        indices = []
        vert_map = {}

        pmin = [1e30, 1e30, 1e30]
        pmax = [-1e30, -1e30, -1e30]

        for tri in tris:
            for loop_idx in tri.loops:
                vi = mesh.loops[loop_idx].vertex_index
                co = xform @ mesh.vertices[vi].co
                if corner_normals:
                    n = (normal_mat @ corner_normals[loop_idx].vector).normalized()
                else:
                    n = (normal_mat @ mesh.vertices[vi].normal).normalized()
                uv = uv_layer[loop_idx].uv if uv_layer else (0.0, 0.0)
                if color_attr:
                    c_idx = loop_idx if color_domain == 'CORNER' else vi
                    col = color_attr.data[c_idx].color
                    g_col = (float(col[0]), float(col[1]), float(col[2]), float(col[3]))
                else:
                    g_col = None

                g_pos = _to_gltf_vec(co)
                g_nrm = _to_gltf_vec(n)
                g_uv = (float(uv[0]), 1.0 - float(uv[1]))

                key = (
                    round(g_pos[0], 5), round(g_pos[1], 5), round(g_pos[2], 5),
                    round(g_nrm[0], 4), round(g_nrm[1], 4), round(g_nrm[2], 4),
                    round(g_uv[0], 4), round(g_uv[1], 4),
                    tuple(round(c, 3) for c in g_col) if g_col is not None else None,
                )
                idx = vert_map.get(key)
                if idx is None:
                    idx = len(positions) // 3
                    vert_map[key] = idx
                    positions.extend(g_pos)
                    normals.extend(g_nrm)
                    uvs.extend(g_uv)
                    if g_col is not None:
                        colors.extend(g_col)
                    for k in range(3):
                        pmin[k] = min(pmin[k], g_pos[k])
                        pmax[k] = max(pmax[k], g_pos[k])
                indices.append(idx)

        vcount = len(positions) // 3
        if not vcount:
            continue

        def add_view(raw_bytes, target):
            while len(bin_buf) % 4:
                bin_buf.append(0)
            offset = len(bin_buf)
            bin_buf.extend(raw_bytes)
            bv_idx = len(buffer_views)
            buffer_views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(raw_bytes), 'target': target})
            return bv_idx

        pos_bytes = struct.pack(f'<{len(positions)}f', *positions)
        nrm_bytes = struct.pack(f'<{len(normals)}f', *normals)
        uv_bytes = struct.pack(f'<{len(uvs)}f', *uvs)
        use_u32 = vcount > 65535
        idx_bytes = struct.pack(f'<{len(indices)}{"I" if use_u32 else "H"}', *indices)

        pos_bv = add_view(pos_bytes, 34962)
        nrm_bv = add_view(nrm_bytes, 34962)
        uv_bv = add_view(uv_bytes, 34962)
        idx_bv = add_view(idx_bytes, 34963)

        pos_acc = len(accessors)
        accessors.append({'bufferView': pos_bv, 'componentType': 5126, 'count': vcount, 'type': 'VEC3', 'min': pmin, 'max': pmax})
        nrm_acc = len(accessors)
        accessors.append({'bufferView': nrm_bv, 'componentType': 5126, 'count': vcount, 'type': 'VEC3'})
        uv_acc = len(accessors)
        accessors.append({'bufferView': uv_bv, 'componentType': 5126, 'count': vcount, 'type': 'VEC2'})
        idx_acc = len(accessors)
        accessors.append({'bufferView': idx_bv, 'componentType': 5125 if use_u32 else 5123, 'count': len(indices), 'type': 'SCALAR'})

        prim_attrs = {'POSITION': pos_acc, 'NORMAL': nrm_acc, 'TEXCOORD_0': uv_acc}
        if colors:
            col_bytes = struct.pack(f'<{len(colors)}f', *colors)
            col_bv = add_view(col_bytes, 34962)
            col_acc = len(accessors)
            accessors.append({'bufferView': col_bv, 'componentType': 5126, 'count': vcount, 'type': 'VEC4'})
            prim_attrs['COLOR_0'] = col_acc

        prim = {
            'attributes': prim_attrs,
            'indices': idx_acc,
            'mode': 4,
        }
        if mat_idx is not None:
            prim['material'] = mat_idx
        primitives.append(prim)

    eval_obj.to_mesh_clear()
    return primitives


def export_glb(filepath, objects=None):
    """Export `objects` (preserving EMPTY parent -> MESH child hierarchy) to a .glb file."""
    objs = list(objects) if objects is not None else [o for o in bpy.context.scene.objects if o.type in ('MESH', 'EMPTY')]
    obj_set = set(objs)
    depsgraph = bpy.context.evaluated_depsgraph_get()

    nodes = []
    meshes = []
    materials = []
    mat_cache = {}
    buffer_views = []
    accessors = []
    bin_buf = bytearray()
    node_index = {}

    # Preserve hierarchy for objects whose parent is also exported; root objects bake world matrix
    roots = [o for o in objs if o.parent not in obj_set]

    def build_node(obj):
        idx = len(nodes)
        node_index[obj.name] = idx
        node = {'name': obj.name}
        nodes.append(node)

        if obj.parent in obj_set:
            if obj.type == 'EMPTY':
                t = _to_gltf_vec(obj.location)
                if any(abs(v) > 1e-6 for v in t):
                    node['translation'] = list(t)
                xform = Matrix.Identity(4)
            else:
                xform = obj.matrix_local if obj.parent.type == 'EMPTY' else Matrix.Identity(4)
        else:
            if obj.type == 'EMPTY':
                t = _to_gltf_vec(obj.matrix_world.to_translation())
                if any(abs(v) > 1e-6 for v in t):
                    node['translation'] = list(t)
                xform = Matrix.Identity(4)
            else:
                xform = obj.matrix_world

        if obj.type == 'MESH':
            prims = _mesh_to_gltf(obj, xform, depsgraph, mat_cache, materials, buffer_views, accessors, bin_buf)
            if prims:
                mesh_idx = len(meshes)
                meshes.append({'name': obj.data.name, 'primitives': prims})
                node['mesh'] = mesh_idx

        children = [c for c in obj.children if c in obj_set]
        if children:
            node['children'] = [build_node(c) for c in children]
        return idx

    scene_nodes = [build_node(o) for o in roots]

    while len(bin_buf) % 4:
        bin_buf.append(0)

    gltf = {
        'asset': {'version': '2.0', 'generator': 'Afterlight Blender Export'},
        'scene': 0,
        'scenes': [{'nodes': scene_nodes}],
        'nodes': nodes,
        'meshes': meshes,
        'accessors': accessors,
        'bufferViews': buffer_views,
        'buffers': [{'byteLength': len(bin_buf)}],
    }
    if materials:
        gltf['materials'] = materials

    json_bytes = json.dumps(gltf, separators=(',', ':')).encode('utf-8')
    while len(json_bytes) % 4:
        json_bytes += b' '

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_buf)
    header = struct.pack('<III', 0x46546C67, 2, total_len)
    json_chunk = struct.pack('<II', len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack('<II', len(bin_buf), 0x004E4942) + bytes(bin_buf)

    with open(filepath, 'wb') as f:
        f.write(header)
        f.write(json_chunk)
        f.write(bin_chunk)
