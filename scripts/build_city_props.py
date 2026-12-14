"""Export street furniture, drone and player props to public/models/props/."""
import bpy
import bmesh
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_glb import export_glb

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / 'public' / 'models' / 'props'
OUT_DIR.mkdir(parents=True, exist_ok=True)


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)


def make_mat(name, color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    return mat


def smooth(obj):
    for p in obj.data.polygons:
        p.use_smooth = True


def join_objs(objs, name, mat=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    res = bpy.context.object
    res.name = name
    if mat is not None:
        res.data.materials.clear()
        res.data.materials.append(mat)
    smooth(res)
    return res


def lathe(name, profile, segs=10, mat=None):
    """Revolve [(radius, z), ...] around Z axis."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-5:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            ring = []
            for i in range(segs):
                a = i * math.tau / segs
                ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
            rings.append(ring)
    for i in range(len(rings) - 1):
        a, b = rings[i], rings[i + 1]
        if len(a) == 1 and len(b) > 1:
            for j in range(len(b)):
                bm.faces.new((a[0], b[(j + 1) % len(b)], b[j]))
        elif len(a) > 1 and len(b) == 1:
            for j in range(len(a)):
                bm.faces.new((a[j], a[(j + 1) % len(a)], b[0]))
        elif len(a) > 1 and len(b) > 1:
            n = len(a)
            for j in range(n):
                bm.faces.new((a[j], a[(j + 1) % n], b[(j + 1) % n], b[j]))
    if len(rings[0]) > 2:
        bm.faces.new(list(reversed(rings[0])))
    if len(rings[-1]) > 2:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat:
        mesh.materials.append(mat)
    smooth(obj)
    return obj


def add_box(name, loc, size, rot=(0, 0, 0), mat=None, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if mat:
        obj.data.materials.append(mat)
    if bevel > 0:
        mod = obj.modifiers.new('Bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = 1
        bpy.ops.object.modifier_apply(modifier=mod.name)
    smooth(obj)
    return obj


# ---------------------------------------------------------------------------
# 1. Streetlamp (height ~8.55 m, base <=0.34m, head within [-1.0, 1.0] along Y)
# ---------------------------------------------------------------------------
def build_streetlamp():
    clear_scene()
    m_body = make_mat('LampMetal', (0.14, 0.20, 0.25), roughness=0.35, metallic=0.82)
    m_glow = make_mat('LampLED', (1.0, 0.94, 0.82), roughness=0.2, emission=(1.0, 0.92, 0.78), emission_strength=2.5)

    # Fluted octagonal pedestal + tapered mast
    pole = lathe('LampPole', [
        (0.16, 0.0), (0.16, 0.28), (0.13, 0.42), (0.105, 0.56),
        (0.095, 3.8), (0.075, 7.65), (0.068, 8.02),
    ], segs=8, mat=m_body)

    # Smooth curved gooseneck arm (cantilevering forward +Y within <= 0.96 m)
    curve = bpy.data.curves.new('ArmCurve', 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = 0.058
    curve.use_fill_caps = True
    curve.bevel_resolution = 2
    sp = curve.splines.new('POLY')
    pts = [(0.0, -0.04, 7.85), (0.0, 0.02, 8.20), (0.0, 0.20, 8.42), (0.0, 0.54, 8.48), (0.0, 0.86, 8.44)]
    sp.points.add(len(pts) - 1)
    for p, co in zip(sp.points, pts):
        p.co = (*co, 1.0)
    arm = bpy.data.objects.new('LampArm', curve)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.convert(target='MESH')
    arm.data.materials.append(m_body)
    smooth(arm)

    # Finned sculpted luminaire cowl
    cowl = add_box('LampCowl', (0.0, 0.46, 8.42), (0.28, 1.08, 0.14), rot=(0.04, 0, 0), mat=m_body, bevel=0.03)
    rib1 = add_box('LampRib1', (0.0, 0.34, 8.50), (0.24, 0.72, 0.04), rot=(0.04, 0, 0), mat=m_body, bevel=0.01)
    collar = lathe('LampCollar', [(0.115, 7.62), (0.115, 7.72), (0.08, 7.75)], segs=8, mat=m_body)
    body = join_objs([pole, arm, cowl, rib1, collar], 'LampBody', m_body)

    glow = add_box('LampGlow', (0.0, 0.50, 8.34), (0.20, 0.90, 0.035), rot=(0.04, 0, 0), mat=m_glow)
    for obj in (body, glow):
        obj.data.set_sharp_from_angle(angle=math.radians(50))
    export_glb(OUT_DIR / 'streetlamp.glb', [body, glow])
    print('EXPORTED streetlamp.glb', flush=True)
    return [body, glow]


# ---------------------------------------------------------------------------
# 2. Cyberpunk Kerbside Bollard (unit [-0.5, 0.5]^3)
# ---------------------------------------------------------------------------
def build_bollard():
    clear_scene()
    m_bollard = make_mat('BollardMetal', (0.16, 0.22, 0.27), roughness=0.36, metallic=0.80)
    b = lathe('Bollard', [
        (0.49, -0.50), (0.49, -0.40), (0.42, -0.35),
        (0.42, 0.28), (0.34, 0.33), (0.43, 0.38),
        (0.43, 0.45), (0.30, 0.49), (0.0, 0.50),
    ], segs=8, mat=m_bollard)
    b.data.set_sharp_from_angle(angle=math.radians(50))
    export_glb(OUT_DIR / 'bollard.glb', [b])
    print('EXPORTED bollard.glb', flush=True)
    return [b]


# ---------------------------------------------------------------------------
# 3. Sculpted Alpha-Card Broadleaf Canopy (Three.js X,Z in [-0.84,0.84], Y in [-0.85,0.84])
# ---------------------------------------------------------------------------
def build_drone():
    clear_scene()
    m_shell = make_mat('DroneShell', (0.20, 0.24, 0.30), roughness=0.42, metallic=0.72)
    m_dark = make_mat('DroneDark', (0.05, 0.08, 0.12), roughness=0.72, metallic=0.28)
    m_glow = make_mat('DroneGlow', (1.0, 0.25, 0.34), roughness=0.18, emission=(1.0, 0.12, 0.26), emission_strength=3.0)

    parts = []
    # Sculpted armored fuselage
    bm = bmesh.new()
    stations = [
        (-0.40, 0.24, -0.10, 0.12),
        (-0.18, 0.48, -0.16, 0.18),
        (0.18, 0.48, -0.15, 0.19),
        (0.42, 0.28, -0.10, 0.12),
    ]
    rings = []
    for y, hw, zb, zt in stations:
        pts = [(0, y, zb), (hw * 0.78, y, zb + 0.03), (hw, y, 0.0), (hw * 0.78, y, zt - 0.02),
               (0, y, zt), (-hw * 0.78, y, zt - 0.02), (-hw, y, 0.0), (-hw * 0.78, y, zb + 0.03)]
        rings.append([bm.verts.new(p) for p in pts])
    for i in range(len(rings) - 1):
        for j in range(8):
            bm.faces.new((rings[i][j], rings[i][(j + 1) % 8], rings[i + 1][(j + 1) % 8], rings[i + 1][j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    f_mesh = bpy.data.meshes.new('Fuse')
    bm.to_mesh(f_mesh)
    bm.free()
    fuse = bpy.data.objects.new('Fuse', f_mesh)
    bpy.context.collection.objects.link(fuse)
    f_mesh.materials.append(m_shell)
    parts.append(fuse)

    # Front optical sensor pod + glowing visor + underslung weapon gimbal
    parts.append(add_box('VisorPod', (0.0, 0.43, -0.01), (0.48, 0.15, 0.16), mat=m_dark, bevel=0.025))
    parts.append(add_box('VisorLens', (0.0, 0.505, 0.0), (0.34, 0.035, 0.065), mat=m_glow))
    parts.append(add_box('Turret', (0.0, 0.18, -0.26), (0.18, 0.24, 0.22), mat=m_dark, bevel=0.02))

    # Twin rotor arms & beveled ducted fan shrouds
    rotors = []
    for rname, side in [('RotorL', -1), ('RotorR', 1)]:
        parts.append(add_box(f'Arm{side}', (side * 0.56, 0.0, 0.02), (0.50, 0.12, 0.08), mat=m_shell, bevel=0.015))
        bpy.ops.mesh.primitive_torus_add(major_segments=18, minor_segments=6, major_radius=0.38, minor_radius=0.055, location=(side * 0.77, 0.0, 0.04))
        ring = bpy.context.object
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        ring.data.materials.append(m_shell)
        parts.append(ring)
        parts.append(add_box(f'NacelleGlow{side}', (side * 0.77, 0.0, 0.11), (0.08, 0.08, 0.035), mat=m_glow))

        # Rotor pivot EMPTY at (side * 0.77, 0, 0.04) -> Three.js (side * 0.77, 0.04, 0)
        piv = bpy.data.objects.new(rname, None)
        piv.location = (side * 0.77, 0.0, 0.04)
        bpy.context.collection.objects.link(piv)
        blades = []
        for k in range(2):
            b = add_box(f'{rname}_B{k}', (0, 0, 0), (0.62, 0.08, 0.014), rot=(0.12, 0, k * math.pi / 2), mat=m_dark)
            blades.append(b)
        hub = lathe(f'{rname}_Hub', [(0.06, -0.02), (0.06, 0.025), (0.0, 0.04)], segs=8, mat=m_shell)
        blades.append(hub)
        r_mesh = join_objs(blades, f'{rname}Mesh')
        r_mesh.parent = piv
        rotors.extend([piv, r_mesh])

    # Join body keeping multi-material slots intact
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    body = bpy.context.object
    body.name = 'DroneBody'
    smooth(body)

    export_glb(OUT_DIR / 'drone.glb', [body, *rotors])
    print('EXPORTED drone.glb', flush=True)
    return [body, *rotors]


# ---------------------------------------------------------------------------
# 7. H-9 Ghost Machine Pistol (Muzzle at Blender (0, 0.176, 0.082))
# ---------------------------------------------------------------------------
def build_weapon():
    clear_scene()
    m_body = make_mat('WeaponBody', (0.18, 0.24, 0.28), roughness=0.42, metallic=0.72)
    m_grip = make_mat('WeaponGrip', (0.05, 0.07, 0.10), roughness=0.84)
    m_trim = make_mat('WeaponTrim', (0.52, 0.65, 0.62), roughness=0.28, metallic=0.88)
    m_glow = make_mat('WeaponGlow', (0.36, 0.88, 0.78), roughness=0.2, emission=(0.24, 0.85, 0.74), emission_strength=1.4)

    parts = [
        add_box('LowerFrame', (0.0, 0.048, 0.052), (0.044, 0.205, 0.068), mat=m_body, bevel=0.006),
        add_box('UpperSlide', (0.0, 0.048, 0.096), (0.042, 0.228, 0.038), mat=m_body, bevel=0.007),
        add_box('Compensator', (0.0, 0.165, 0.082), (0.036, 0.022, 0.048), mat=m_trim, bevel=0.004),
        add_box('Grip', (0.0, -0.032, -0.041), (0.038, 0.050, 0.122), rot=(0.22, 0, 0), mat=m_grip, bevel=0.006),
        add_box('MagPlate', (0.0, -0.018, -0.104), (0.042, 0.056, 0.016), mat=m_body, bevel=0.004),
        add_box('TriggerGuard', (0.0, 0.050, -0.004), (0.042, 0.062, 0.020), mat=m_grip, bevel=0.004),
        add_box('ReflexHousing', (0.0, -0.014, 0.124), (0.028, 0.036, 0.024), mat=m_trim, bevel=0.004),
        add_box('TelemetryStrip', (0.023, 0.032, 0.080), (0.005, 0.065, 0.010), mat=m_glow),
        add_box('TelemetryStripL', (-0.023, 0.032, 0.080), (0.005, 0.065, 0.010), mat=m_glow),
    ]
    for side in (-1, 1):
        parts.append(add_box(f'Rail{side}', (side * 0.023, 0.052, 0.014), (0.005, 0.062, 0.040), mat=m_trim, bevel=0.002))
    for i in range(5):
        parts.append(add_box(f'Serration{i}', (0.022, -0.008 - i * 0.012, 0.094), (0.004, 0.005, 0.022), mat=m_trim))

    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    gun = bpy.context.object
    gun.name = 'GhostMachinePistol'
    smooth(gun)

    export_glb(OUT_DIR / 'ghost-pistol.glb', [gun])
    print('EXPORTED ghost-pistol.glb', flush=True)
    return [gun]


# ---------------------------------------------------------------------------
# 8. Vex Sculpted Spine Carapace & Shoulder Harness (Chest-bone local space)
# ---------------------------------------------------------------------------
def build_vex_pack():
    clear_scene()
    m_shell = make_mat('PackShell', (0.04, 0.055, 0.075), roughness=0.52, metallic=0.35)
    m_alloy = make_mat('PackAlloy', (0.34, 0.42, 0.48), roughness=0.28, metallic=0.84)
    m_glow = make_mat('PackGlow', (0.28, 0.88, 0.80), roughness=0.2, emission=(0.18, 0.84, 0.76), emission_strength=1.8)

    # In Chest-bone Three.js space, back is -Z, up is +Y -> Blender +Y, +Z.
    # Centered around y = +0.165 (back offset), z = +0.165 (mid-chest height above Chest head)
    parts = [
        # Contoured armored spine carapace
        add_box('PackCore', (0.0, 0.168, 0.155), (0.27, 0.055, 0.30), rot=(-0.06, 0, 0), mat=m_shell, bevel=0.016),
        add_box('PackUpper', (0.0, 0.182, 0.255), (0.21, 0.045, 0.11), rot=(-0.12, 0, 0), mat=m_shell, bevel=0.014),
        add_box('PackLower', (0.0, 0.160, 0.035), (0.19, 0.040, 0.09), rot=(0.08, 0, 0), mat=m_alloy, bevel=0.010),
        add_box('PackTopLight', (0.0, 0.205, 0.258), (0.095, 0.012, 0.012), mat=m_glow),
    ]
    for side in (-1, 1):
        # Twin metallic vertical spine rails + angled shoulder yoke straps
        parts.append(add_box(f'Rail{side}', (side * 0.095, 0.198, 0.155), (0.018, 0.018, 0.24), rot=(-0.06, 0, 0), mat=m_alloy, bevel=0.005))
        parts.append(add_box(f'Vent{side}', (side * 0.045, 0.197, 0.140), (0.022, 0.014, 0.14), rot=(-0.06, 0, 0), mat=m_alloy, bevel=0.004))
        parts.append(add_box(f'ShoulderBolster{side}', (side * 0.145, 0.115, 0.295), (0.085, 0.11, 0.036), rot=(0.25, side * 0.22, side * -0.18), mat=m_shell, bevel=0.010))
        parts.append(add_box(f'SideGlow{side}', (side * 0.138, 0.168, 0.175), (0.010, 0.016, 0.095), rot=(-0.06, 0, 0), mat=m_glow))

    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    pack = bpy.context.object
    pack.name = 'VexTacticalPack'
    smooth(pack)

    export_glb(OUT_DIR / 'vex-pack.glb', [pack])
    print('EXPORTED vex-pack.glb', flush=True)
    return [pack]


# ---------------------------------------------------------------------------
# 9. Sculpted Rooftop Mechanical & Comms Cluster (unit [-0.5, 0.5]^3)
# ---------------------------------------------------------------------------
# Allow rebuilding only the kerbside furniture.
build_streetlamp()
build_bollard()
if '--street-only' in sys.argv:
    sys.exit(0)
build_drone()
build_weapon()
build_vex_pack()

print('ALL_CITY_PROPS_BUILT', flush=True)
