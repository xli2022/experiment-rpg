"""Sculpt Afterlight's hero Archer GT cyberpunk coupe in Blender 5.0+.

Blender space (+X right, +Y forward, +Z up) exports to
Three.js space (+X right, -Z forward, +Y up). All geometry stays inside the
carCollider envelope and under 4,800 triangles for real-time instancing.
"""
import bpy
import math
import sys
from pathlib import Path
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_glb import export_glb

ROOT = Path(__file__).resolve().parents[1]
OUT_GLB = ROOT / 'public' / 'models' / 'vehicles' / 'archer-gt.glb'
OUT_BLEND = ROOT / 'assets' / 'vehicles' / 'archer-gt.blend'
OUT_RENDER = ROOT / 'test-results' / 'archer-gt-blender.png'
for p in (OUT_GLB.parent, OUT_BLEND.parent, OUT_RENDER.parent):
    p.mkdir(parents=True, exist_ok=True)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

def make_mat(name, color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs['Alpha'].default_value = alpha
    return mat

MAT_PAINT = make_mat('Paint', (1.0, 1.0, 1.0), roughness=0.16, metallic=0.56)
MAT_DARK = make_mat('DarkTrim', (0.045, 0.068, 0.095), roughness=0.55, metallic=0.35)
MAT_ALLOY = make_mat('AlloyTrim', (0.42, 0.50, 0.56), roughness=0.24, metallic=0.88)
MAT_GLASS = make_mat('Glass', (0.03, 0.08, 0.13), roughness=0.06, metallic=0.18, alpha=0.72)
MAT_RUBBER = make_mat('Rubber', (0.035, 0.042, 0.052), roughness=0.90, metallic=0.0)
MAT_HEADLIGHT = make_mat('Headlight', (0.82, 0.99, 0.96), roughness=0.15, emission=(0.75, 0.98, 0.95), emission_strength=2.4)
MAT_TAILLIGHT = make_mat('Taillight', (1.0, 0.14, 0.22), roughness=0.18, emission=(1.0, 0.08, 0.18), emission_strength=2.5)
MAT_ACCENT = make_mat('AccentGlow', (0.32, 0.90, 0.86), roughness=0.2, emission=(0.18, 0.82, 0.78), emission_strength=1.5)

body_buckets = {m.name: [] for m in (MAT_PAINT, MAT_DARK, MAT_ALLOY, MAT_GLASS, MAT_HEADLIGHT, MAT_TAILLIGHT, MAT_ACCENT)}
mats_by_name = {m.name: m for m in (MAT_PAINT, MAT_DARK, MAT_ALLOY, MAT_GLASS, MAT_RUBBER, MAT_HEADLIGHT, MAT_TAILLIGHT, MAT_ACCENT)}

def smooth_shade(obj, angle_deg=38):
    mesh = obj.data
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(angle_deg))

def add_box(name, mat, loc, size, rot=(0, 0, 0), bevel=0.0, segments=1, taper_top=1.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if taper_top != 1.0:
        cx, cy = loc[0], loc[1]
        max_z = max(v.co.z for v in obj.data.vertices)
        for v in obj.data.vertices:
            if abs(v.co.z - max_z) < 1e-4:
                v.co.x = cx + (v.co.x - cx) * taper_top
                v.co.y = cy + (v.co.y - cy) * taper_top
    obj.data.materials.append(mat)
    if bevel > 0:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = segments
        bpy.ops.object.modifier_apply(modifier=mod.name)
    smooth_shade(obj)
    body_buckets[mat.name].append(obj)
    return obj

# Strips of equal-length sections. Keep the vertices on both sides of
# every material seam coincident, including the glass and its surround.
def skin(rows, finishes):
    panels = {}
    def face(mat, points):
        vertices, faces = panels.setdefault(mat, ({}, []))
        faces.append([vertices.setdefault(p, len(vertices)) for p in points])
    for a, b, row in zip(rows, rows[1:], finishes):
        for j, mat in enumerate(row):
            k = (j+1) % len(a)
            face(mat, [a[j], a[k], b[k], b[j]])
    face(MAT_DARK, list(reversed(rows[0])))
    face(MAT_DARK, rows[-1])
    for mat, (points, faces) in panels.items():
        mesh = bpy.data.meshes.new(mat.name)
        mesh.from_pydata(list(points), [], faces)
        mesh.update()
        obj = bpy.data.objects.new(mat.name, mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(mat)
        smooth_shade(obj, 52 if mat == MAT_PAINT else 38)
        body_buckets[mat.name].append(obj)


def section(y, half):
    # Clockwise from the crown to the keel as viewed from the front.
    return [(x, y, z) for x, z in half] + [(-x, y, z) for x, z in half[-2:0:-1]]


def mirror(mats):
    return mats + mats[::-1]


# Model the inner tub, hem, fender, sill and floor as one continuous
# section. Even the short-wheelbase variant has room to turn its tyres.
def body_shell():
    stations = [(-2.28, .27), (-2.22, .27), (-2.12, .27)]
    for axle in (-1.48, 1.43):
        stations.append((axle - .565, .27))
        for i in range(11):
            a = (i-5) * math.pi/10
            stations.append((axle + .55*math.sin(a), .40 + .55*math.cos(a)))
        stations.append((axle + .565, .27))
    stations += [(-.77, .27), (.71, .27), (2.10, .27), (2.24, .27), (2.29, .27)]
    rows = []
    for y, opening in sorted(stations):
        front = max(0, (y - .96)/1.33)
        tail = max(0, (-y - 1.53)/.75)
        deck = 1.045 - .165*front**2 - .076*tail**2
        # The two raised shoulders sweep back into the belt line.
        flare = math.exp(-((abs(y)-1.46)/.54)**2)
        taper = .119*front**5 + .085*tail**4
        w = 1.049 + .058*flare - taper
        shoulder = deck - .039 + .076*flare
        assert shoulder-.086 > opening, "Fender crease crosses wheel opening"
        rows.append(section(y, [
            (0, deck), (.66, deck-.018),
            (.761, deck+.038*flare-.007), (w-.115, shoulder+.024),
            (w-.042, shoulder), (w, shoulder-.048),
            (w-.001, shoulder-.086), (w-.022, opening),
            (.54, opening), (.54, .223), (0, .223)
        ]))
    paint, dark = MAT_PAINT, MAT_DARK
    finish = mirror([paint]*7 + [dark]*3)
    skin(rows, [finish]*(len(rows)-1))


# The windscreen, side glass, pillars and roof occupy distinct panels of
# one greenhouse. There is no transparent solid underneath the painted roof.
def cabin():
    paint, dark, glass = MAT_PAINT, MAT_DARK, MAT_GLASS
    # Station Y, roof height, half-width at roof, top and flank finish
    sections = [
        (-1.56, 1.148, .736, dark, paint),
        (-1.51, 1.178, .729, glass, paint),
        (-1.01, 1.445, .676, glass, paint),
        (-.685, 1.601, .641, glass, paint),
        (-.62, 1.619, .639, paint, glass),
        (-.32, 1.652, .65, paint, dark),
        (-.265, 1.653, .653, paint, glass),
        (.214, 1.632, .678, paint, glass),
        (.302, 1.606, .686, dark, glass),
        (.343, 1.581, .689, glass, glass),
        (.76, 1.339, .733, glass, glass),
        (1.034, 1.177, .759, dark, paint),
        (1.085, 1.144, .763, dark, paint),
    ]
    rows, finishes = [], []
    for y, top, width, crown, side in sections:
        waist = .89 - .028*y*y
        belt = 1.045 + .024*abs(y)
        edge = top-.044
        rows.append(section(y, [
            (0, top), (width*.64, top-.012), (width-.036, top-.027),
            (width, top-.034), (width+.043, edge),
            (width+.057, edge-.013), (waist, belt), (waist+.004, belt-.021),
            (waist-.02, .997), (0, .997)
        ]))
        finishes.append(mirror([crown, crown, dark if crown == glass else paint,
                                paint, dark, side, dark, paint, dark]))
    skin(rows, finishes)


body_shell()
cabin()

# Recessed cockpit. The instrument binnacle sits below the windscreen.
add_box('ParcelShelf', MAT_DARK, (0, -.18, 1.048), (1.63, 2.40, .030))
add_box('Dash', MAT_DARK, (0, .704, 1.101), (1.46, .41, .095))
add_box('Binnacle', MAT_DARK, (-.373, .626, 1.173), (.408, .219, .084), taper_top=.72)
add_box('DashRail', MAT_ALLOY, (0, .839, 1.15), (1.328, .027, .015))
for side in (-1, 1):
    add_box('BucketSeat', MAT_DARK, (side*.377, -.30, 1.192), (.458, .19, .34), rot=(.23, 0, 0), bevel=.055)
    add_box('Headrest', MAT_DARK, (side*.377, -.365, 1.406), (.267, .14, .195), bevel=.044)
    add_box('SeatInset', MAT_ALLOY, (side*.377, -.198, 1.229), (.232, .035, .039))

# Close the painted nose against a dark, stepped grille and a projecting lip.
add_box('FrontSplitter', MAT_DARK, (0, 2.246, .273), (1.904, .194, .064))
add_box('Grille', MAT_DARK, (0, 2.286, .48), (1.37, .068, .249))
for k in range(-4, 5):
    add_box('GrilleVane', MAT_ALLOY, (.133*k, 2.324, .474), (.013, .016, .124), rot=(0, -.2, 0))
add_box('NoseBridge', MAT_PAINT, (0, 2.29, .663), (1.856, .062, .084))
add_box('Badge', MAT_ACCENT, (0, 2.302, .773), (.118, .034, .022))

# The vents follow the rear deck slope. Keep the wing brake light flush.
for i in range(4):
    y = -1.615 - i*.101
    z = 1.045 - .076*((y+1.53)/.75)**2
    add_box('Vent', MAT_DARK, (0, y, z+.002), (1.156, .061, .038), rot=(.04+.028*i, 0, 0))
add_box('RearWing', MAT_DARK, (0, -2.028, 1.23), (2.018, .216, .062), rot=(-.06, 0, 0), bevel=.012)
add_box('WingBrakeBar', MAT_TAILLIGHT, (0, -2.14, 1.235), (1.566, .012, .018))
add_box('Fascia', MAT_DARK, (0, -2.284, .81), (1.925, .067, .234))
add_box('Diffuser', MAT_DARK, (0, -2.267, .367), (1.883, .12, .187))
for x in (-.72, -.51, -.30, .30, .51, .72):
    add_box('DiffuserFin', MAT_ALLOY, (x, -2.287, .344), (.022, .12, .177), rot=(.11, 0, 0))
add_box('LicensePlate', MAT_ALLOY, (0, -2.291, .582), (.395, .048, .137))
add_box('PlateInlay', MAT_DARK, (0, -2.319, .582), (.369, .013, .115))
add_box('LicenseGlow', MAT_ACCENT, (0, -2.328, .582), (.217, .009, .021))

for side in (-1, 1):
    add_box('WingPost', MAT_ALLOY, (side*.68, -2.01, 1.092), (.047, .115, .243), rot=(.2, 0, 0))
    for i in range(3):
        add_box('TailLED', MAT_TAILLIGHT, (side*.552, -2.321, .769+i*.047), (.713, .014, .021))
    add_box('TailBlade', MAT_PAINT, (side*.586, -2.281, .586), (.676, .067, .164))
    add_box('Rocker', MAT_DARK, (side*1.044, -.018, .317), (.092, 1.695, .132))
    add_box('LightGuide', MAT_ACCENT, (side*1.09, -.018, .33), (.013, 1.534, .018))
    # Two raked cooling slots ahead of each rear wheel.
    for y, x in [(-.74, 1.057), (-.625, 1.052)]:
        add_box('SideVent', MAT_DARK, (side*x, y, .673), (.032, .045, .237), rot=(.33, 0, 0))
    add_box('Handle', MAT_ALLOY, (side*1.052, -.29, .918), (.026, .217, .028))
    # The mirror arm reaches into the A pillar at the base of the glass.
    add_box('MirrorArm', MAT_DARK, (side*.937, .715, 1.111), (.253, .055, .048), rot=(0, -.28*side, 0))
    add_box('Mirror', MAT_PAINT, (side*1.069, .702, 1.165), (.184, .161, .106), bevel=.032)
    add_box('MirrorLens', MAT_ALLOY, (side*1.069, .619, 1.165), (.129, .012, .061))
    add_box('Intake', MAT_PAINT, (side*.802, 2.276, .476), (.219, .097, .224), bevel=.033)
    add_box('Inlet', MAT_DARK, (side*.802, 2.326, .482), (.121, .012, .121))
    add_box('HeadHousing', MAT_DARK, (side*.557, 2.291, .769), (.731, .067, .12))
    add_box('HeadLED', MAT_HEADLIGHT, (side*.563, 2.326, .788), (.65, .014, .03))
    add_box('LowerLED', MAT_HEADLIGHT, (side*.779, 2.326, .743), (.21, .014, .018))

# Merge static body meshes by material (all sit at world origin with identity transform)
for mat_name, objs in body_buckets.items():
    if not objs:
        continue
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    merged = bpy.context.object
    merged.name = f'Body_{mat_name}'


# Four independent wheel pivots, each with one mesh per material.
def build_wheel(name, pos, side):
    pivot = bpy.data.objects.new(name, None)
    pivot.location = pos
    bpy.context.collection.objects.link(pivot)
    parts = {m: [] for m in ('Rubber', 'DarkTrim', 'AlloyTrim', 'AccentGlow')}

    # One closed revolution, including the inner face. Assign the tyre,
    # machined lip, light guide and brake shield to neighbouring bands so
    # there are no coplanar discs or floating rings when viewed edge-on.
    profile = [
        (-.135, .34), (-.135, .41), (-.105, .44), (.105, .44), (.135, .41),
        (.135, .37), (.158, .326), (.139, .314), (.139, .295),
    ]
    bands = [MAT_RUBBER]*5 + [MAT_ALLOY, MAT_DARK, MAT_ACCENT]
    segs = 20
    rings = [[(side*x, r*math.cos(i*math.tau/segs), r*math.sin(i*math.tau/segs))
              for i in range(segs)] for x, r in profile]
    for mat in (MAT_RUBBER, MAT_ALLOY, MAT_DARK, MAT_ACCENT):
        faces = []
        for k, band in enumerate(bands):
            if band != mat:
                continue
            for j in range(segs):
                n = (j+1) % segs
                faces.append([k*segs+j, k*segs+n, (k+1)*segs+n, (k+1)*segs+j])
        if mat == MAT_DARK:
            faces += [list(reversed(range(segs))), list(range((len(rings)-1)*segs, len(rings)*segs))]
        if side < 0:
            faces = [f[::-1] for f in faces]
        mesh = bpy.data.meshes.new(name+'_'+mat.name)
        mesh.from_pydata([p for ring in rings for p in ring], [], faces)
        mesh.update()
        obj = bpy.data.objects.new(mesh.name, mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(mat)
        smooth_shade(obj)
        parts[mat.name].append(obj)

    def wheel_cyl(cname, mat, x_off, r, depth, segs=14):
        bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=r, depth=depth, location=(x_off, 0, 0), rotation=(0, math.pi / 2, 0))
        o = bpy.context.object
        o.name = cname
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        o.data.materials.append(mat)
        smooth_shade(o)
        parts[mat.name].append(o)

    wheel_cyl(f'{name}_HubCap', MAT_ALLOY, side * .153, .091, .034, segs=8)
    # Swept blades taper into the inner rim, behind the edge of the lip.
    for i in range(5):
        a = i * math.tau / 5
        bpy.ops.mesh.primitive_cube_add(size=1.0, rotation=(a, 0, 0))
        sp = bpy.context.object
        for v in sp.data.vertices:
            outer = v.co.y > 0
            v.co.x = side * (.149 + v.co.x*.018)
            v.co.y = .323 if outer else .064
            v.co.z = v.co.z*(.043 if outer else .080) + (.023 if outer else -.012)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        sp.data.materials.append(MAT_ALLOY)
        parts['AlloyTrim'].append(sp)

    for mat_name, objs in parts.items():
        if not objs:
            continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()
        joined = bpy.context.object
        joined.name = f'{name}_{mat_name}'
        joined.parent = pivot


for wname, wx, wy, side in [
    ('WheelFL', -0.957, 1.43, -1),
    ('WheelFR', 0.957, 1.43, 1),
    ('WheelRL', -0.957, -1.48, -1),
    ('WheelRR', 0.957, -1.48, 1),
]:
    build_wheel(wname, (wx, wy, 0.401), side)

# Verify envelope & triangle budget before export
all_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
tri_count = 0
min_v = Vector((1e9, 1e9, 1e9))
max_v = Vector((-1e9, -1e9, -1e9))
for obj in all_meshes:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    tri_count += len(mesh.loop_triangles)
    for v in mesh.vertices:
        w = obj.matrix_world @ v.co
        min_v.x, min_v.y, min_v.z = min(min_v.x, w.x), min(min_v.y, w.y), min(min_v.z, w.z)
        max_v.x, max_v.y, max_v.z = max(max_v.x, w.x), max(max_v.y, w.y), max(max_v.z, w.z)
    eval_obj.to_mesh_clear()

print(f'ARCHER_GT_STATS meshes={len(all_meshes)} tris={tri_count} min={tuple(round(c,3) for c in min_v)} max={tuple(round(c,3) for c in max_v)}', flush=True)
assert tri_count < 4800, f'Triangle budget exceeded: {tri_count}'

# Export GLB (all objects in scene, Y-up) via pure-Python glTF 2.0 writer
export_glb(OUT_GLB, [o for o in bpy.data.objects if o.type in ('MESH', 'EMPTY')])
print('EXPORTED_ARCHER_GT', OUT_GLB, flush=True)

# Save .blend
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))

if '--no-preview' in sys.argv:
    sys.exit(0)

# Beauty Cycles render for visual inspection (set Paint to reference cobalt blue for preview)
MAT_PAINT.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.06, 0.22, 0.56, 1.0)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.render.resolution_x = 1280
scene.render.resolution_y = 720
scene.view_settings.view_transform = 'AgX'
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes.get('Background')
if bg:
    bg.inputs['Color'].default_value = (0.14, 0.18, 0.25, 1.0)
    bg.inputs['Strength'].default_value = 0.8

bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0.02))
floor = bpy.context.object
floor.data.materials.append(make_mat('StudioFloor', (0.08, 0.09, 0.11), roughness=0.45))

for lname, loc, energy, col, sz in [
    ('Key', (4, -5, 5.5), 900, (1.0, 0.94, 0.85), 4),
    ('Fill', (-5, 4, 3.5), 550, (0.65, 0.82, 1.0), 4),
    ('Rim', (0, 6, 3.2), 700, (0.4, 0.9, 1.0), 3),
]:
    ld = bpy.data.lights.new(lname, 'AREA')
    ld.energy, ld.color, ld.shape, ld.size = energy, col, 'DISK', sz
    lo = bpy.data.objects.new(lname, ld)
    scene.collection.objects.link(lo)
    lo.location = loc
    lo.rotation_euler = (Vector((0, 0, 0.8)) - lo.location).to_track_quat('-Z', 'Y').to_euler()

bpy.ops.object.camera_add(location=(3.4, -4.7, 2.05))
cam = bpy.context.object
cam.rotation_euler = (Vector((0, -0.1, 0.72)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 42
scene.camera = cam
scene.render.filepath = str(OUT_RENDER)
bpy.ops.render.render(write_still=True)
print('RENDERED_ARCHER_GT', OUT_RENDER, flush=True)
