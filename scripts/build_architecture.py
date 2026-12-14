"""Sculpt a modular high-detail 3D cyberpunk architectural kit in Blender 5.0+.

Generates unit-normalized [-0.5..0.5] pure-Python GLBs in public/models/arch/
with chamfered stone/metal reliefs, recessed shadow reveals, glass balustrades,
projecting blade signs, and 6 distinct rooftop crowns. Run with `--preview`
to render a Cycles architectural contact sheet.
"""
import argparse
import math
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_glb import export_glb

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / 'public' / 'models' / 'arch'
OUT_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_PATH = ROOT / 'test-results' / 'arch-blender-preview.png'
PREVIEW_PATH.parent.mkdir(parents=True, exist_ok=True)


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for block in list(bpy.data.meshes) + list(bpy.data.materials):
        if block.users == 0:
            bpy.data.meshes.remove(block) if isinstance(block, bpy.types.Mesh) else bpy.data.materials.remove(block)


def make_mat(name, color, roughness=0.45, metallic=0.35, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emission is not None and 'Emission Color' in bsdf.inputs:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    return mat


def add_beveled_box(bm, center, size, bevel=0.0, ao_bottom=0.82, ao_top=1.0, rot_euler=None):
    """Add a cleanly box-UV-mapped rectangular solid (with optional bevel) to bmesh."""
    sx, sy, sz = size
    cx, cy, cz = center
    b_tmp = bmesh.new()
    bmesh.ops.create_cube(b_tmp, size=1.0)
    for v in b_tmp.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    if bevel > 0.0:
        limit = min(sx, sy, sz) * 0.28
        b_amt = min(bevel, limit)
        if b_amt > 1e-4:
            bmesh.ops.bevel(b_tmp, geom=list(b_tmp.edges), offset=b_amt, segments=1, affect='EDGES', clamp_overlap=True)
    if rot_euler is not None:
        bmesh.ops.rotate(b_tmp, cent=(0, 0, 0), matrix=rot_euler.to_matrix(), verts=b_tmp.verts)
    for v in b_tmp.verts:
        v.co += Vector((cx, cy, cz))

    uv_dst = bm.loops.layers.uv.active or bm.loops.layers.uv.new('UVMap')
    col_dst = bm.loops.layers.color.active or bm.loops.layers.color.new('Color')
    vert_map = {}
    for v in b_tmp.verts:
        vert_map[v] = bm.verts.new(v.co)
    for f in b_tmp.faces:
        f.normal_update()
        n = f.normal
        nf = bm.faces.new([vert_map[v] for v in f.verts])
        nf.smooth = False
        for loop in nf.loops:
            p = loop.vert.co
            if abs(n.z) > 0.7:
                loop[uv_dst].uv = (p.x + 0.5, p.y + 0.5)
            elif abs(n.x) > abs(n.y):
                loop[uv_dst].uv = (p.y + 0.5, p.z + 0.5)
            else:
                loop[uv_dst].uv = (p.x + 0.5, p.z + 0.5)
            tz = max(0.0, min(1.0, (p.z + 0.5)))
            ao = ao_bottom + (ao_top - ao_bottom) * tz
            loop[col_dst] = (ao, ao, ao, 1.0)
    b_tmp.free()


def add_cylinder_part(bm, center, r1, r2, height, segs=12, ao_bottom=0.80, ao_top=1.0, rot_euler=None):
    b_tmp = bmesh.new()
    bmesh.ops.create_cone(b_tmp, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=height)
    if rot_euler is not None:
        bmesh.ops.rotate(b_tmp, cent=(0, 0, 0), matrix=rot_euler.to_matrix(), verts=b_tmp.verts)
    cx, cy, cz = center
    for v in b_tmp.verts:
        v.co += Vector((cx, cy, cz))

    uv_dst = bm.loops.layers.uv.active or bm.loops.layers.uv.new('UVMap')
    col_dst = bm.loops.layers.color.active or bm.loops.layers.color.new('Color')
    vert_map = {v: bm.verts.new(v.co) for v in b_tmp.verts}
    for f in b_tmp.faces:
        f.normal_update()
        nf = bm.faces.new([vert_map[v] for v in f.verts])
        nf.smooth = abs(f.normal.z) < 0.7
        for loop in nf.loops:
            p = loop.vert.co
            loop[uv_dst].uv = (math.atan2(p.y - cy, p.x - cx) / (2 * math.pi) + 0.5, p.z + 0.5)
            tz = max(0.0, min(1.0, p.z + 0.5))
            ao = ao_bottom + (ao_top - ao_bottom) * tz
            loop[col_dst] = (ao, ao, ao, 1.0)
    b_tmp.free()


def finish_bm(name, bm, mat, normalize=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if normalize and mesh.vertices:
        for v in mesh.vertices:
            v.co.x = max(-0.5, min(0.5, v.co.x))
            v.co.y = max(-0.5, min(0.5, v.co.y))
            v.co.z = max(-0.5, min(0.5, v.co.z))
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def build_storefront_portal(metal_mat, glass_mat, glow_mat):
    """Normalized [-0.5..0.5] commercial storefront colonnade with recessed glazing."""
    # Note: Blender +Y = -glTF Z, Blender -Y = +glTF Z (street front).
    bm_f = bmesh.new()
    bm_g = bmesh.new()
    bm_l = bmesh.new()

    # Flanking structural piers & inner mullions (protruding to -0.5 Y = street front)
    for sx in (-0.45, 0.45):
        add_beveled_box(bm_f, (sx, 0.0, 0.0), (0.10, 0.86, 0.84), bevel=0.015, ao_bottom=0.72, ao_top=0.96)
    for mx in (-0.18, 0.18):
        add_beveled_box(bm_f, (mx, -0.06, -0.06), (0.04, 0.50, 0.72), bevel=0.008, ao_bottom=0.78, ao_top=0.95)
    # Granite threshold sill & upper beveled entablature cornice
    add_beveled_box(bm_f, (0.0, -0.05, -0.46), (1.0, 0.88, 0.08), bevel=0.015, ao_bottom=0.68, ao_top=0.88)
    add_beveled_box(bm_f, (0.0, -0.08, 0.44), (1.0, 0.84, 0.12), bevel=0.018, ao_bottom=0.85, ao_top=1.0)
    # Transom header beam above doorway
    add_beveled_box(bm_f, (0.0, -0.14, 0.24), (0.86, 0.58, 0.055), bevel=0.01, ao_bottom=0.82, ao_top=0.96)

    # Recessed glass storefront display & doorway panels (deep shadow recess at y = +0.16)
    add_beveled_box(bm_g, (0.0, 0.18, -0.02), (0.82, 0.12, 0.84), ao_bottom=0.9, ao_top=1.0)
    # Subtle exterior illuminated soffit header under entablature
    add_beveled_box(bm_l, (0.0, -0.18, 0.36), (0.80, 0.24, 0.04), ao_bottom=1.0, ao_top=1.0)

    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Glass', bm_g, glass_mat, normalize=True),
        finish_bm('Glow', bm_l, glow_mat, normalize=True),
    ]


def build_canopy_modern(metal_mat, glass_mat):
    """Cantilevered steel-and-glass architectural entrance canopy with tie rods."""
    from mathutils import Euler
    bm_f = bmesh.new()
    bm_g = bmesh.new()

    # Outer beveled perimeter fascia rim
    add_beveled_box(bm_f, (-0.46, 0.0, -0.25), (0.08, 0.98, 0.26), bevel=0.012, ao_bottom=0.80, ao_top=0.98)
    add_beveled_box(bm_f, (0.46, 0.0, -0.25), (0.08, 0.98, 0.26), bevel=0.012, ao_bottom=0.80, ao_top=0.98)
    add_beveled_box(bm_f, (0.0, -0.45, -0.25), (1.0, 0.10, 0.28), bevel=0.014, ao_bottom=0.84, ao_top=1.0)
    add_beveled_box(bm_f, (0.0, 0.45, -0.25), (1.0, 0.10, 0.28), bevel=0.012, ao_bottom=0.78, ao_top=0.95)
    # Cross ribs
    for rx in (-0.22, 0.0, 0.22):
        add_beveled_box(bm_f, (rx, 0.0, -0.27), (0.035, 0.88, 0.16), ao_bottom=0.82, ao_top=0.95)
    # Diagonal tension tie-rods anchoring back to wall (+0.48 Y -> -0.35 Y front)
    for sx in (-0.38, 0.38):
        add_cylinder_part(bm_f, (sx, 0.05, 0.14), 0.018, 0.018, 0.88, segs=6, rot_euler=Euler((math.radians(52), 0, 0)))

    # Inset tinted glazing panels
    add_beveled_box(bm_g, (0.0, 0.0, -0.19), (0.86, 0.82, 0.06), ao_bottom=0.95, ao_top=1.0)

    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Glass', bm_g, glass_mat, normalize=True),
    ]


def build_canopy_awning(metal_mat):
    """Ribbed sloped commercial shop awning."""
    from mathutils import Euler
    bm = bmesh.new()
    # Sloped segmented pleats
    n_pleats = 5
    for i in range(n_pleats):
        px = -0.40 + i * 0.20
        add_beveled_box(bm, (px, -0.02, 0.05), (0.18, 0.94, 0.22), bevel=0.02,
                        ao_bottom=0.78, ao_top=1.0, rot_euler=Euler((math.radians(-28), 0, 0)))
    # Front scalloped valance & wall cleat
    add_beveled_box(bm, (0.0, -0.44, -0.26), (0.98, 0.08, 0.26), bevel=0.012, ao_bottom=0.84, ao_top=0.98)
    add_beveled_box(bm, (0.0, 0.44, 0.32), (0.98, 0.10, 0.26), bevel=0.01, ao_bottom=0.76, ao_top=0.94)
    return [finish_bm('Body', bm, metal_mat, normalize=True)]


def build_balcony_bay(stone_mat, glass_mat):
    """Sleek 3D cantilevered residential balcony with slim concrete deck & wrap-around glass rail."""
    bm_s = bmesh.new()
    bm_g = bmesh.new()
    # Slim chamfered concrete deck with deep underside AO
    add_beveled_box(bm_s, (0.0, 0.0, -0.40), (1.0, 0.98, 0.16), bevel=0.018, ao_bottom=0.52, ao_top=0.92)
    # Slim corner & mid dark metal stanchion posts (replacing heavy opaque side walls)
    for sx in (-0.47, 0.47):
        add_beveled_box(bm_s, (sx, 0.40, 0.04), (0.04, 0.08, 0.82), bevel=0.008, ao_bottom=0.72, ao_top=0.96)
        add_beveled_box(bm_s, (sx, -0.44, 0.04), (0.04, 0.05, 0.82), bevel=0.008, ao_bottom=0.76, ao_top=0.98)
        add_beveled_box(bm_s, (sx, -0.02, 0.45), (0.045, 0.90, 0.06), bevel=0.01, ao_bottom=0.84, ao_top=1.0)
        add_beveled_box(bm_g, (sx, -0.02, 0.05), (0.025, 0.80, 0.68), ao_bottom=0.92, ao_top=1.0)
    # Continuous front metal handrail & middle stanchion posts
    add_beveled_box(bm_s, (0.0, -0.44, 0.45), (0.98, 0.065, 0.065), bevel=0.012, ao_bottom=0.86, ao_top=1.0)
    for px in (-0.23, 0.0, 0.23):
        add_beveled_box(bm_s, (px, -0.44, 0.05), (0.03, 0.045, 0.72), ao_bottom=0.80, ao_top=0.96)
    # Front wrap-around glass balustrade panel
    add_beveled_box(bm_g, (0.0, -0.44, 0.05), (0.90, 0.03, 0.68), ao_bottom=0.92, ao_top=1.0)
    return [
        finish_bm('Slab', bm_s, stone_mat, normalize=True),
        finish_bm('Glass', bm_g, glass_mat, normalize=True),
    ]


def build_facade_pilaster(stone_mat):
    """Fluted vertical column/pilaster with stepped plinth, base collar, and capital."""
    bm = bmesh.new()
    # Stepped plinth & base molding
    add_beveled_box(bm, (0.0, 0.0, -0.46), (0.98, 0.98, 0.08), bevel=0.015, ao_bottom=0.68, ao_top=0.90)
    add_beveled_box(bm, (0.0, 0.0, -0.40), (0.86, 0.86, 0.05), bevel=0.01, ao_bottom=0.76, ao_top=0.92)
    # Core shaft + flanking fluted ribs on all 4 vertical sides
    add_beveled_box(bm, (0.0, 0.0, 0.0), (0.64, 0.64, 0.78), ao_bottom=0.78, ao_top=0.96)
    for rx in (-0.28, 0.0, 0.28):
        for ry in (-0.34, 0.34):
            add_beveled_box(bm, (rx, ry, 0.0), (0.14, 0.18, 0.76), bevel=0.012, ao_bottom=0.82, ao_top=1.0)
            add_beveled_box(bm, (ry, rx, 0.0), (0.18, 0.14, 0.76), bevel=0.012, ao_bottom=0.82, ao_top=1.0)
    # Stepped capital crown
    add_beveled_box(bm, (0.0, 0.0, 0.41), (0.88, 0.88, 0.05), bevel=0.01, ao_bottom=0.84, ao_top=0.96)
    add_beveled_box(bm, (0.0, 0.0, 0.46), (1.0, 1.0, 0.08), bevel=0.016, ao_bottom=0.88, ao_top=1.0)
    return [finish_bm('Body', bm, stone_mat, normalize=True)]


def build_facade_fin(metal_mat):
    """Aerodynamic cyberpunk brise-soleil blade fin with horizontal standoff brackets."""
    bm = bmesh.new()
    # Tapered vertical blade protruding forward (-Y)
    add_beveled_box(bm, (0.0, -0.08, 0.0), (0.58, 0.72, 0.98), bevel=0.03, ao_bottom=0.78, ao_top=0.98)
    add_beveled_box(bm, (0.0, -0.36, 0.0), (0.34, 0.24, 0.96), bevel=0.02, ao_bottom=0.86, ao_top=1.0)
    # 3 mounting standoff collars reaching back to wall (+0.48 Y)
    for sz in (-0.38, 0.0, 0.38):
        add_beveled_box(bm, (0.0, 0.28, sz), (0.44, 0.42, 0.08), bevel=0.01, ao_bottom=0.70, ao_top=0.88)
    return [finish_bm('Body', bm, metal_mat, normalize=True)]


def build_louver_band(metal_mat, shape='box'):
    """Mechanical sky-floor wrap-around collar with upper/lower cornices & vertical louvers."""
    bm = bmesh.new()
    if shape == 'box':
        add_beveled_box(bm, (0.0, 0.0, 0.0), (0.90, 0.90, 0.76), ao_bottom=0.70, ao_top=0.86)
        add_beveled_box(bm, (0.0, 0.0, -0.43), (1.0, 1.0, 0.14), bevel=0.02, ao_bottom=0.74, ao_top=0.94)
        add_beveled_box(bm, (0.0, 0.0, 0.43), (1.0, 1.0, 0.14), bevel=0.02, ao_bottom=0.86, ao_top=1.0)
        # Vertical vent louver mullions around all 4 faces
        for i in range(-4, 5):
            t = i * 0.105
            add_beveled_box(bm, (t, 0.0, 0.0), (0.028, 0.96, 0.72), ao_bottom=0.78, ao_top=0.96)
            add_beveled_box(bm, (0.0, t, 0.0), (0.96, 0.028, 0.72), ao_bottom=0.78, ao_top=0.96)
    else:
        segs = 18
        add_cylinder_part(bm, (0.0, 0.0, 0.0), 0.45, 0.45, 0.76, segs=segs, ao_bottom=0.70, ao_top=0.86)
        add_cylinder_part(bm, (0.0, 0.0, -0.43), 0.50, 0.49, 0.14, segs=segs, ao_bottom=0.76, ao_top=0.94)
        add_cylinder_part(bm, (0.0, 0.0, 0.43), 0.49, 0.50, 0.14, segs=segs, ao_bottom=0.86, ao_top=1.0)
        for k in range(12):
            ang = k * math.pi / 6.0
            from mathutils import Euler
            add_beveled_box(bm, (math.cos(ang) * 0.46, math.sin(ang) * 0.46, 0.0),
                            (0.04, 0.04, 0.74), ao_bottom=0.80, ao_top=0.96, rot_euler=Euler((0, 0, ang)))
    return [finish_bm('Body', bm, metal_mat, normalize=True)]


def build_blade_sign(metal_mat, glow_mat):
    """Projecting vertical cyberpunk neon blade sign on steel truss brackets."""
    bm_b = bmesh.new()
    bm_g = bmesh.new()
    # Mounting truss brackets at wall (+Y)
    for bz in (-0.36, 0.0, 0.36):
        add_beveled_box(bm_b, (0.0, 0.32, bz), (0.42, 0.34, 0.05), bevel=0.008, ao_bottom=0.74, ao_top=0.92)
    # Outer vertical structural steel spine frame & divider ribs
    add_beveled_box(bm_b, (0.0, 0.14, 0.0), (0.58, 0.12, 0.98), bevel=0.015, ao_bottom=0.78, ao_top=0.96)
    for sz in (-0.46, -0.15, 0.15, 0.46):
        add_beveled_box(bm_b, (0.0, -0.15, sz), (0.64, 0.68, 0.04), bevel=0.008, ao_bottom=0.82, ao_top=0.98)
    add_beveled_box(bm_b, (0.0, -0.46, 0.0), (0.56, 0.08, 0.96), bevel=0.012, ao_bottom=0.84, ao_top=1.0)
    # Glowing vertical neon panel core
    add_beveled_box(bm_g, (0.0, -0.16, 0.0), (0.46, 0.54, 0.88), ao_bottom=1.0, ao_top=1.0)
    return [
        finish_bm('Bracket', bm_b, metal_mat, normalize=True),
        finish_bm('Glow', bm_g, glow_mat, normalize=True),
    ]


def build_roof_billboard(metal_mat, glow_mat):
    """Framed cyberpunk rooftop billboard with A-frame truss, top lights & accent neon strips."""
    from mathutils import Euler
    bm_f = bmesh.new()
    bm_g = bmesh.new()
    # A-frame rear braces & base skids
    for sx in (-0.36, 0.0, 0.36):
        add_beveled_box(bm_f, (sx, 0.08, -0.45), (0.08, 0.80, 0.10), ao_bottom=0.70, ao_top=0.88)
        add_beveled_box(bm_f, (sx, -0.14, 0.02), (0.07, 0.08, 0.92), ao_bottom=0.76, ao_top=0.96)
        add_beveled_box(bm_f, (sx, 0.16, -0.02), (0.06, 0.07, 0.96), ao_bottom=0.76, ao_top=0.94,
                        rot_euler=Euler((math.radians(-30), 0, 0)))
    # Top spotlight brackets overhanging sign front
    for lx in (-0.32, 0.0, 0.32):
        add_beveled_box(bm_f, (lx, -0.34, 0.45), (0.04, 0.24, 0.04), ao_bottom=0.82, ao_top=0.96)
        add_beveled_box(bm_g, (lx, -0.43, 0.42), (0.08, 0.06, 0.04), ao_bottom=1.0, ao_top=1.0)
    # Dark chamfered outer housing + horizontal panel louver slats behind screen
    add_beveled_box(bm_f, (0.0, -0.22, 0.02), (1.0, 0.12, 0.82), bevel=0.018, ao_bottom=0.68, ao_top=0.94)
    for sz in (-0.28, -0.10, 0.10, 0.28):
        add_beveled_box(bm_f, (0.0, -0.29, sz), (0.92, 0.04, 0.06), ao_bottom=0.74, ao_top=0.92)
    # Crisp glowing neon perimeter accent strips + segmented graphic display bars (not a flat solid block)
    add_beveled_box(bm_g, (0.0, -0.31, 0.37), (0.92, 0.04, 0.06), ao_bottom=1.0, ao_top=1.0)
    add_beveled_box(bm_g, (0.0, -0.31, -0.33), (0.92, 0.04, 0.06), ao_bottom=1.0, ao_top=1.0)
    add_beveled_box(bm_g, (-0.14, -0.31, 0.14), (0.52, 0.04, 0.11), ao_bottom=1.0, ao_top=1.0)
    add_beveled_box(bm_g, (0.18, -0.31, -0.06), (0.44, 0.04, 0.09), ao_bottom=1.0, ao_top=1.0)
    for sx in (-0.45, 0.45):
        add_beveled_box(bm_g, (sx, -0.31, 0.02), (0.045, 0.04, 0.72), ao_bottom=1.0, ao_top=1.0)
    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Glow', bm_g, glow_mat, normalize=True),
    ]


# ---- 6 Sculpted Rooftop Crowns (normalized [-0.5..0.5]) ----

def build_roof_hvac(metal_mat, accent_mat):
    """Twin-fan rooftop HVAC chiller array with duct manifold & walkway rail."""
    bm_b = bmesh.new()
    bm_a = bmesh.new()
    add_beveled_box(bm_b, (0.0, 0.0, -0.44), (0.96, 0.92, 0.10), bevel=0.015, ao_bottom=0.68, ao_top=0.86)
    # Main condenser chassis
    add_beveled_box(bm_b, (-0.12, 0.05, -0.06), (0.64, 0.62, 0.64), bevel=0.02, ao_bottom=0.74, ao_top=0.96)
    # Twin fan drums & blades on top
    for fy in (-0.14, 0.22):
        add_cylinder_part(bm_b, (-0.12, fy, 0.34), 0.16, 0.15, 0.16, segs=12, ao_bottom=0.84, ao_top=1.0)
        add_cylinder_part(bm_a, (-0.12, fy, 0.42), 0.12, 0.12, 0.04, segs=10, ao_bottom=0.9, ao_top=1.0)
    # Side duct piping & auxiliary transformer box
    add_beveled_box(bm_a, (0.32, -0.06, -0.14), (0.20, 0.52, 0.46), bevel=0.015, ao_bottom=0.76, ao_top=0.96)
    add_cylinder_part(bm_a, (0.32, 0.28, -0.06), 0.07, 0.07, 0.66, segs=8)
    return [
        finish_bm('Body', bm_b, metal_mat, normalize=True),
        finish_bm('Accent', bm_a, accent_mat, normalize=True),
    ]


def build_roof_spire(metal_mat, glow_mat):
    """Stepped cyberpunk telecom spire with microwave drums & glowing beacon tip."""
    bm_b = bmesh.new()
    bm_g = bmesh.new()
    add_cylinder_part(bm_b, (0.0, 0.0, -0.40), 0.44, 0.36, 0.18, segs=8, ao_bottom=0.72, ao_top=0.90)
    add_cylinder_part(bm_b, (0.0, 0.0, -0.18), 0.26, 0.18, 0.28, segs=8, ao_bottom=0.78, ao_top=0.94)
    # Steel lattice shaft & outrigger fins
    add_cylinder_part(bm_b, (0.0, 0.0, 0.16), 0.07, 0.03, 0.56, segs=8, ao_bottom=0.84, ao_top=1.0)
    for ang in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        from mathutils import Euler
        add_beveled_box(bm_b, (math.cos(ang) * 0.16, math.sin(ang) * 0.16, -0.12),
                        (0.20, 0.04, 0.34), ao_bottom=0.80, ao_top=0.98, rot_euler=Euler((0, 0, ang)))
    # Twin comms drum dishes
    from mathutils import Euler
    for sx, sz in ((-0.16, 0.06), (0.14, 0.20)):
        add_cylinder_part(bm_b, (sx, 0.0, sz), 0.10, 0.08, 0.08, segs=10, rot_euler=Euler((0, math.radians(75), 0)))
    # Glowing beacon ring & tip
    add_cylinder_part(bm_g, (0.0, 0.0, 0.44), 0.055, 0.025, 0.10, segs=8, ao_bottom=1.0, ao_top=1.0)
    add_cylinder_part(bm_g, (0.0, 0.0, -0.02), 0.21, 0.21, 0.04, segs=12, ao_bottom=1.0, ao_top=1.0)
    return [
        finish_bm('Body', bm_b, metal_mat, normalize=True),
        finish_bm('Glow', bm_g, glow_mat, normalize=True),
    ]


def build_roof_penthouse(metal_mat, glass_mat, glow_mat):
    """Architectural cantilevered glass-and-steel sky pavilion."""
    bm_f = bmesh.new()
    bm_g = bmesh.new()
    bm_l = bmesh.new()
    # Plinth & recessed service core
    add_beveled_box(bm_f, (0.0, 0.0, -0.44), (0.94, 0.94, 0.10), bevel=0.015, ao_bottom=0.70, ao_top=0.88)
    add_beveled_box(bm_f, (0.0, 0.12, -0.06), (0.52, 0.46, 0.66), ao_bottom=0.74, ao_top=0.92)
    # Corner structural steel columns & cantilevered louvered roof overhang
    for sx in (-0.42, 0.42):
        for sy in (-0.42, 0.42):
            add_beveled_box(bm_f, (sx, sy, -0.04), (0.07, 0.07, 0.72), ao_bottom=0.78, ao_top=0.96)
    add_beveled_box(bm_f, (0.0, -0.04, 0.36), (1.0, 0.98, 0.14), bevel=0.02, ao_bottom=0.84, ao_top=1.0)
    add_beveled_box(bm_f, (0.0, -0.04, 0.45), (0.72, 0.68, 0.08), bevel=0.015, ao_bottom=0.86, ao_top=1.0)
    # Clerestory glazing envelope & soffit light strip
    add_beveled_box(bm_g, (0.0, -0.08, -0.05), (0.82, 0.72, 0.64), ao_bottom=0.92, ao_top=1.0)
    add_beveled_box(bm_l, (0.0, -0.42, 0.28), (0.78, 0.06, 0.05), ao_bottom=1.0, ao_top=1.0)
    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Glass', bm_g, glass_mat, normalize=True),
        finish_bm('Glow', bm_l, glow_mat, normalize=True),
    ]


def build_roof_helipad(metal_mat, glow_mat):
    """Elevated steel-truss rooftop helipad deck with glowing landing ring & 'H'."""
    bm_f = bmesh.new()
    bm_g = bmesh.new()
    # 8 structural support legs raising deck above roof
    for k in range(8):
        ang = k * math.pi / 4.0
        add_cylinder_part(bm_f, (math.cos(ang) * 0.36, math.sin(ang) * 0.36, -0.22),
                          0.032, 0.028, 0.52, segs=6, ao_bottom=0.70, ao_top=0.88)
    # Octagonal truss underframe & heavy steel landing pad slab
    add_cylinder_part(bm_f, (0.0, 0.0, 0.10), 0.44, 0.44, 0.10, segs=12, ao_bottom=0.78, ao_top=0.92)
    add_cylinder_part(bm_f, (0.0, 0.0, 0.22), 0.49, 0.48, 0.12, segs=16, ao_bottom=0.84, ao_top=0.98)
    # Illuminated perimeter apron rim + crisp H landing markings
    add_cylinder_part(bm_g, (0.0, 0.0, 0.29), 0.44, 0.44, 0.03, segs=16, ao_bottom=1.0, ao_top=1.0)
    add_cylinder_part(bm_f, (0.0, 0.0, 0.305), 0.39, 0.39, 0.032, segs=16, ao_bottom=0.88, ao_top=0.96)
    for sx in (-0.12, 0.12):
        add_beveled_box(bm_g, (sx, 0.0, 0.33), (0.05, 0.28, 0.025), ao_bottom=1.0, ao_top=1.0)
    add_beveled_box(bm_g, (0.0, 0.0, 0.33), (0.24, 0.05, 0.025), ao_bottom=1.0, ao_top=1.0)
    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Glow', bm_g, glow_mat, normalize=True),
    ]


def build_roof_cooling(metal_mat, accent_mat):
    """Twin fluted industrial cooling silos with steel catwalk bridge & manifolds."""
    bm_b = bmesh.new()
    bm_a = bmesh.new()
    add_beveled_box(bm_b, (0.0, 0.0, -0.45), (0.96, 0.86, 0.08), bevel=0.015, ao_bottom=0.70, ao_top=0.86)
    for sx in (-0.24, 0.24):
        add_cylinder_part(bm_b, (sx, 0.0, -0.06), 0.21, 0.19, 0.68, segs=12, ao_bottom=0.74, ao_top=0.94)
        add_cylinder_part(bm_a, (sx, 0.0, 0.34), 0.22, 0.13, 0.16, segs=12, ao_bottom=0.86, ao_top=1.0)
    # Connecting catwalk bridge & exhaust pipe
    add_beveled_box(bm_a, (0.0, -0.18, 0.12), (0.62, 0.16, 0.08), bevel=0.01, ao_bottom=0.82, ao_top=0.98)
    add_beveled_box(bm_a, (0.0, 0.22, 0.02), (0.48, 0.08, 0.08), bevel=0.01, ao_bottom=0.80, ao_top=0.95)
    return [
        finish_bm('Body', bm_b, metal_mat, normalize=True),
        finish_bm('Accent', bm_a, accent_mat, normalize=True),
    ]


def build_roof_pergola(metal_mat, accent_mat):
    """Architectural rooftop terrace pergola with slatted shade louvers & planter troughs."""
    bm_f = bmesh.new()
    bm_a = bmesh.new()
    # Base planter troughs & 4 columns
    for sy in (-0.36, 0.36):
        add_beveled_box(bm_a, (0.0, sy, -0.40), (0.92, 0.18, 0.18), bevel=0.015, ao_bottom=0.72, ao_top=0.92)
    for sx in (-0.42, 0.42):
        for sy in (-0.40, 0.40):
            add_beveled_box(bm_f, (sx, sy, -0.02), (0.08, 0.08, 0.88), ao_bottom=0.76, ao_top=0.96)
    # Perimeter headers & 7 shade louver slats
    for sy in (-0.40, 0.40):
        add_beveled_box(bm_f, (0.0, sy, 0.42), (0.96, 0.09, 0.11), bevel=0.012, ao_bottom=0.86, ao_top=1.0)
    for sx in (-0.42, 0.42):
        add_beveled_box(bm_f, (sx, 0.0, 0.42), (0.09, 0.92, 0.11), bevel=0.012, ao_bottom=0.86, ao_top=1.0)
    for i in range(-3, 4):
        add_beveled_box(bm_a, (i * 0.12, 0.0, 0.44), (0.035, 0.82, 0.06), ao_bottom=0.88, ao_top=1.0)
    return [
        finish_bm('Frame', bm_f, metal_mat, normalize=True),
        finish_bm('Accent', bm_a, accent_mat, normalize=True),
    ]


ARCH_ASSETS = [
    ('storefront-portal.glb', lambda m, _s, g, _a, l: build_storefront_portal(m, g, l)),
    ('canopy-modern.glb', lambda m, _s, g, _a, _l: build_canopy_modern(m, g)),
    ('canopy-awning.glb', lambda m, _s, _g, _a, _l: build_canopy_awning(m)),
    ('balcony-bay.glb', lambda _m, s, g, _a, _l: build_balcony_bay(s, g)),
    ('facade-pilaster.glb', lambda _m, s, _g, _a, _l: build_facade_pilaster(s)),
    ('facade-fin.glb', lambda m, _s, _g, _a, _l: build_facade_fin(m)),
    ('louver-band-box.glb', lambda m, _s, _g, _a, _l: build_louver_band(m, 'box')),
    ('louver-band-ring.glb', lambda m, _s, _g, _a, _l: build_louver_band(m, 'ring')),
    ('blade-sign.glb', lambda m, _s, _g, _a, l: build_blade_sign(m, l)),
    ('roof-billboard.glb', lambda m, _s, _g, _a, l: build_roof_billboard(m, l)),
    ('roof-hvac.glb', lambda m, _s, _g, a, _l: build_roof_hvac(m, a)),
    ('roof-spire.glb', lambda m, _s, _g, _a, l: build_roof_spire(m, l)),
    ('roof-penthouse.glb', lambda m, _s, g, _a, l: build_roof_penthouse(m, g, l)),
    ('roof-helipad.glb', lambda m, _s, _g, _a, l: build_roof_helipad(m, l)),
    ('roof-cooling.glb', lambda m, _s, _g, a, _l: build_roof_cooling(m, a)),
    ('roof-pergola.glb', lambda m, _s, _g, a, _l: build_roof_pergola(m, a)),
]


def export_all():
    for fname, builder in ARCH_ASSETS:
        clear_scene()
        metal = make_mat('ArchMetal', (0.48, 0.54, 0.58), roughness=0.38, metallic=0.72)
        stone = make_mat('ArchStone', (0.72, 0.72, 0.69), roughness=0.82, metallic=0.05)
        glass = make_mat('ArchGlass', (0.20, 0.34, 0.42), roughness=0.09, metallic=0.35)
        accent = make_mat('ArchAccent', (0.58, 0.63, 0.66), roughness=0.48, metallic=0.45)
        glow = make_mat('ArchGlow', (0.72, 0.96, 1.0), roughness=0.2, metallic=0.0, emission=(0.45, 0.92, 1.0), emission_strength=2.2)
        objs = builder(metal, stone, glass, accent, glow)
        export_glb(OUT_DIR / fname, objs)
        tris = sum(len(o.data.polygons) for o in objs)
        print(f'Exported arch/{fname}: {tris} faces')


def render_preview():
    clear_scene()
    metal = make_mat('ArchMetal', (0.34, 0.40, 0.44), roughness=0.36, metallic=0.76)
    stone = make_mat('ArchStone', (0.74, 0.73, 0.69), roughness=0.82, metallic=0.05)
    glass = make_mat('ArchGlass', (0.18, 0.33, 0.42), roughness=0.09, metallic=0.35)
    accent = make_mat('ArchAccent', (0.64, 0.52, 0.44), roughness=0.50, metallic=0.42)
    glow = make_mat('ArchGlow', (0.55, 0.95, 1.0), roughness=0.2, metallic=0.0, emission=(0.35, 0.92, 1.0), emission_strength=3.0)

    cols = 4
    spacing_x = 2.1
    spacing_y = 2.2
    for idx, (_fname, builder) in enumerate(ARCH_ASSETS):
        objs = builder(metal, stone, glass, accent, glow)
        r = idx // cols
        c = idx % cols
        ox = (c - (cols - 1) * 0.5) * spacing_x
        oz = (1.5 - r) * spacing_y
        for o in objs:
            o.scale = (1.3, 1.3, 1.3)
            o.location = (ox, 0.0, oz)

    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 3.0, -4.5))
    backdrop = bpy.context.active_object
    backdrop.rotation_euler = (math.radians(90), 0, 0)
    backdrop.data.materials.append(make_mat('Wall', (0.28, 0.31, 0.34), roughness=0.85))

    bpy.ops.object.light_add(type='SUN', location=(6, -10, 12))
    sun = bpy.context.active_object
    sun.data.energy = 3.8
    sun.rotation_euler = (0.8, 0.25, 0.45)

    world = bpy.context.scene.world or bpy.data.worlds.new('Sky')
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.56, 0.72, 0.90, 1.0)
        bg.inputs['Strength'].default_value = 0.75

    bpy.ops.object.camera_add(location=(0, -14.5, 0.4))
    cam = bpy.context.active_object
    cam.rotation_euler = (math.radians(89.0), 0.0, 0.0)
    bpy.context.scene.camera = cam

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 1024
    scene.render.filepath = str(PREVIEW_PATH)
    bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--preview', action='store_true')
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    args = parser.parse_args(argv)
    export_all()
    if args.preview:
        render_preview()
