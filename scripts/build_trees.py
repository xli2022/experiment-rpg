"""Sculpt 7 high-detail multi-species urban trees & shrubs in Blender 5.0+.

Generates pure-Python GLBs in public/models/props/ with articulated trunks,
primary/secondary branches, curved 3D foliage sprig cards mapped into a 2x2
botanical atlas, outward-blended spherical canopy normals, and baked cavity AO
vertex colors. Run with `--preview` to render a daylight Cycles lineup sheet.
"""
import argparse
import json
import math
import random
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_glb import export_glb

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / 'public' / 'models' / 'props'
OUT_DIR.mkdir(parents=True, exist_ok=True)
PREVIEW_PATH = ROOT / 'test-results' / 'trees-blender-preview.png'
PREVIEW_PATH.parent.mkdir(parents=True, exist_ok=True)

# Blender UV rectangles corresponding to Three.js DataTexture quadrants (flipY=False,
# export_glb flips V via 1.0 - uv.y):
#   Q0 Oak/Broadleaf: Three (0..0.5, 0..0.5)   -> Blender u in [0.02,0.48], v in [0.52,0.98]
#   Q1 Maple:         Three (0.5..1, 0..0.5)   -> Blender u in [0.52,0.98], v in [0.52,0.98]
#   Q2 Palm Frond:    Three (0..0.5, 0.5..1)   -> Blender u in [0.02,0.48], v in [0.02,0.48]
#   Q3 Conifer:       Three (0.5..1, 0.5..1)   -> Blender u in [0.52,0.98], v in [0.02,0.48]
UV_QUADRANTS = {
    0: (0.02, 0.48, 0.52, 0.98),
    1: (0.52, 0.98, 0.52, 0.98),
    2: (0.02, 0.48, 0.02, 0.48),
    3: (0.52, 0.98, 0.02, 0.48),
}


def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for block in list(bpy.data.meshes) + list(bpy.data.materials):
        if block.users == 0:
            bpy.data.meshes.remove(block) if isinstance(block, bpy.types.Mesh) else bpy.data.materials.remove(block)


def make_mat(name, color, roughness=0.75, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return mat


def _perp_basis(tangent):
    up = Vector((0.0, 0.0, 1.0)) if abs(tangent.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    u = tangent.cross(up).normalized()
    v = tangent.cross(u).normalized()
    return u, v


def add_branch_tube(bm, uv_layer, col_layer, points, radii, radial_segs=7, flare_roots=0,
                    ring_bulge=0.0, base_ao=0.58, tip_ao=0.88, bark_scale=0.6):
    """Extrude an articulated, tapering bark-UV tube along 3D spine points."""
    rings = []
    n_pts = len(points)
    cum_len = 0.0
    for idx, (pt, rad) in enumerate(zip(points, radii)):
        if idx > 0:
            cum_len += (pt - points[idx - 1]).length
        if idx == 0:
            tangent = (points[1] - points[0]).normalized()
        elif idx == n_pts - 1:
            tangent = (points[-1] - points[-2]).normalized()
        else:
            tangent = (points[idx + 1] - points[idx - 1]).normalized()
        if idx == 0:
            u_ax, v_ax = _perp_basis(tangent)
        else:
            # Transport the previous axis through bends. Picking a fresh
            # reference axis here can twist a whole ring across its neighbours.
            u_ax = (u_ax - tangent * u_ax.dot(tangent)).normalized()
            v_ax = tangent.cross(u_ax)
        t = idx / max(1, n_pts - 1)
        bulge = 1.0 + ring_bulge * math.sin(idx * math.pi * 0.9)
        ring = []
        for s in range(radial_segs):
            ang = 2.0 * math.pi * s / radial_segs
            r_local = rad * bulge
            if flare_roots and idx <= 1:
                root_wave = max(0.0, math.cos(ang * flare_roots))
                r_local *= 1.0 + (0.48 if idx == 0 else 0.18) * root_wave
            offset = (u_ax * math.cos(ang) + v_ax * math.sin(ang)) * r_local
            vert = bm.verts.new(pt + offset)
            ring.append((vert, s / radial_segs, cum_len * bark_scale, base_ao + (tip_ao - base_ao) * t))
        rings.append(ring)

    # Close both cuts, with a hard edge between the end grain and the bark.
    for ring in (rings[0][::-1], rings[-1]):
        cap = bm.faces.new([entry[0] for entry in ring])
        for loop, (_, u, _, ao) in zip(cap.loops, ring):
            loop[uv_layer].uv = (.5 + .5 * math.cos(math.tau * u), .5 + .5 * math.sin(math.tau * u))
            loop[col_layer] = (ao, ao * .97, ao * .94, 1.0)

    sections = []
    if flare_roots:
        # Only the main stem is solid. Keep short sections around its bends,
        # in glTF coordinates, so physics also works before the GLB streams in.
        start = 0
        for end in range(1, n_pts):
            if end < n_pts - 1 and points[end + 1].z - points[start].z <= 2.4:
                continue
            verts = [v.co for ring in rings[start:end + 1] for v, *_ in ring]
            axes = zip(*[(v.x, v.z, -v.y) for v in verts])
            sections.append([round(a, 4) for axis in axes for a in (min(axis), max(axis))])
            start = end

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(radial_segs):
            sn = (s + 1) % radial_segs
            v00, u00, y00, c00 = r0[s]
            v01, u01, y01, c01 = r0[sn]
            v11, u11, y11, c11 = r1[sn]
            v10, u10, y10, c10 = r1[s]
            if sn == 0:
                u01 = 1.0
                u11 = 1.0
            face = bm.faces.new((v00, v01, v11, v10))
            face.smooth = True
            uvs = ((u00, y00), (u01, y01), (u11, y11), (u10, y10))
            cols = (c00, c01, c11, c10)
            for loop, uv_val, col_val in zip(face.loops, uvs, cols):
                loop[uv_layer].uv = uv_val
                loop[col_layer] = (col_val, col_val * 0.97, col_val * 0.94, 1.0)
    return sections


def add_curved_sprig_card(bm, uv_layer, col_layer, center, direction, up_hint, width, length,
                          uv_rect, ao_val, camber=0.14, twist=0.0, warmth=0.0):
    """Create a 3x2 curved 3D foliage sprig quad (2 tris -> 4 tris curved bowl) with quadrant UVs."""
    u0, u1, v0, v1 = uv_rect
    fwd = direction.normalized()
    right = fwd.cross(up_hint)
    if right.length < 1e-4:
        right = fwd.cross(Vector((1.0, 0.0, 0.0)))
    right.normalize()
    up = right.cross(fwd).normalized()
    if abs(twist) > 1e-4:
        q = Quaternion(fwd, twist)
        right = q @ right
        up = q @ up

    grid = []
    # 3 across (-1, 0, 1) x 2 along (0, 1) -> 2 sub-quads forming arched leaf cluster
    for iy, fy in enumerate((0.0, 0.5, 1.0)):
        row = []
        arch_y = math.sin(fy * math.pi) * length * camber
        for ix, fx in enumerate((-0.5, 0.0, 0.5)):
            arch_x = (0.25 - fx * fx) * width * camber * 1.4
            pos = (center
                   + fwd * ((fy - 0.35) * length)
                   + right * (fx * width)
                   + up * (arch_y + arch_x))
            vert = bm.verts.new(pos)
            u = u0 + (fx + 0.5) * (u1 - u0)
            v = v0 + fy * (v1 - v0)
            # Darken stem base slightly, brighten sunlit tip
            tip_boost = 0.88 + fy * 0.16
            c_r = min(1.0, ao_val * tip_boost * (1.0 + warmth * 0.08))
            c_g = min(1.0, ao_val * tip_boost)
            c_b = min(1.0, ao_val * tip_boost * (1.0 - warmth * 0.06))
            row.append((vert, (u, v), (c_r, c_g, c_b, 1.0)))
        grid.append(row)

    for iy in range(2):
        for ix in range(2):
            v00, uv00, c00 = grid[iy][ix]
            v01, uv01, c01 = grid[iy][ix + 1]
            v11, uv11, c11 = grid[iy + 1][ix + 1]
            v10, uv10, c10 = grid[iy + 1][ix]
            face = bm.faces.new((v00, v01, v11, v10))
            face.smooth = True
            for loop, uv_val, col_val in zip(face.loops, (uv00, uv01, uv11, uv10), (c00, c01, c11, c10)):
                loop[uv_layer].uv = uv_val
                loop[col_layer] = col_val


def add_crossed_sprig_cluster(bm, uv_layer, col_layer, center, normal, size_w, size_l, uv_rect, ao_val, rng):
    """Build a 3D multi-angled dual-plane leaf cluster so foliage reads lush from every camera angle."""
    fwd = normal.normalized()
    up_hint = Vector((0.0, 0.0, 1.0)) if abs(fwd.z) < 0.88 else Vector((0.0, 1.0, 0.0))
    tilt_a = Quaternion(fwd, rng.uniform(-0.8, 0.8))
    side_dir = (tilt_a @ fwd.cross(up_hint)).normalized()
    dir1 = (fwd * 0.65 + side_dir * 0.55 + Vector((0, 0, rng.uniform(0.1, 0.45)))).normalized()
    dir2 = (fwd * 0.65 - side_dir * 0.55 + Vector((0, 0, rng.uniform(-0.15, 0.35)))).normalized()
    add_curved_sprig_card(bm, uv_layer, col_layer, center, dir1, up_hint, size_w, size_l, uv_rect, ao_val,
                          camber=0.16, twist=rng.uniform(-0.55, 0.55), warmth=rng.uniform(-0.3, 0.5))
    add_curved_sprig_card(bm, uv_layer, col_layer, center, dir2, fwd, size_w * 0.92, size_l * 0.92, uv_rect, ao_val * 0.94,
                          camber=0.16, twist=rng.uniform(0.6, 1.3), warmth=rng.uniform(-0.2, 0.4))


def finalize_canopy_normals(mesh_obj, crown_centers, blend=0.82, max_radius=None, z_range=None):
    """Apply smooth outward-blended spherical canopy normals and clamp envelope if needed."""
    mesh = mesh_obj.data
    if max_radius is not None or z_range is not None:
        for v in mesh.vertices:
            if z_range is not None:
                v.co.z = max(z_range[0], min(z_range[1], v.co.z))
            if max_radius is not None:
                r = math.hypot(v.co.x, v.co.y)
                if r > max_radius:
                    s = max_radius / r
                    v.co.x *= s
                    v.co.y *= s
    mesh.update()
    # Compute blended vertex normals toward nearest lobe center
    norms = []
    for v in mesh.vertices:
        best_c = min(crown_centers, key=lambda c: (v.co - c).length_squared)
        out = v.co - best_c
        if out.length < 1e-4:
            out = Vector((0.0, 0.0, 1.0))
        else:
            out.normalize()
        # Slight upward bias catches directional sun naturally
        sphere_n = (out + Vector((0.0, 0.0, 0.25))).normalized()
        # These are two-sided cards. Let the shader flip the back face once.
        if sphere_n.dot(v.normal) < 0:
            sphere_n.negate()
        blended = (v.normal * (1.0 - blend) + sphere_n * blend).normalized()
        norms.append(blended)
    # Clamping the canopy envelope can bend the corners of a card sharply.
    # Keep each corner on the visible side of both triangles of its quad.
    mesh.calc_loop_triangles()
    corners = [norms[loop.vertex_index] for loop in mesh.loops]
    for tri in mesh.loop_triangles:
        for idx in tri.loops:
            if corners[idx].dot(tri.normal) < .08:
                corners[idx] = mesh.polygons[tri.polygon_index].normal.copy()
    mesh.normals_split_custom_set(corners)


def build_mesh_object(name, bm, mat):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    return obj


def build_broadleaf_tree(seed, variant='oakA', bark_mat=None, foliage_mat=None):
    """Build articulated oak-a (spreading), oak-b (vase elm), or maple (ornamental tiered)."""
    rng = random.Random(seed)
    bm_trunk = bmesh.new()
    uv_t = bm_trunk.loops.layers.uv.new('UVMap')
    col_t = bm_trunk.loops.layers.color.new('Color')

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new('UVMap')
    col_l = bm_leaf.loops.layers.color.new('Color')

    uv_rect = UV_QUADRANTS[1 if variant == 'maple' else 0]

    if variant == 'oakA':
        trunk_h = 3.2
        base_r = 0.28
        fork_angles = [0.1, 1.75, 3.25, 4.9]
        limb_len = 2.05
        spread_z = 1.65
        lobe_centers = [
            Vector((0.0, 0.0, 5.45)),
            Vector((1.05, 0.45, 4.75)),
            Vector((-1.0, 0.55, 4.6)),
            Vector((-0.55, -1.05, 4.55)),
            Vector((0.72, -0.88, 4.9)),
        ]
        lobe_radii = [1.22, 1.05, 1.08, 1.02, 0.98]
        cards_per_lobe = 13
        card_size = (1.12, 1.24)
        max_r = 2.12
    elif variant == 'oakB':
        trunk_h = 3.9
        base_r = 0.25
        fork_angles = [0.4, 2.05, 3.85, 5.4]
        limb_len = 2.3
        spread_z = 2.05
        lobe_centers = [
            Vector((0.0, 0.0, 6.25)),
            Vector((0.88, 0.55, 5.5)),
            Vector((-0.92, 0.48, 5.45)),
            Vector((-0.45, -0.92, 5.3)),
            Vector((0.68, -0.78, 5.65)),
        ]
        lobe_radii = [1.14, 0.98, 0.98, 0.95, 0.92]
        cards_per_lobe = 12
        card_size = (1.06, 1.18)
        max_r = 2.02
    else:  # maple: crooked multi-stem crown with graceful horizontal layered boughs
        trunk_h = 2.45
        base_r = 0.24
        fork_angles = [0.25, 1.85, 3.45, 5.05]
        limb_len = 1.95
        spread_z = 1.35
        lobe_centers = [
            Vector((0.15, 0.05, 4.85)),
            Vector((1.02, 0.35, 3.95)),
            Vector((-0.98, 0.45, 4.05)),
            Vector((-0.48, -0.96, 3.75)),
            Vector((0.76, -0.82, 4.25)),
        ]
        lobe_radii = [1.12, 0.98, 1.02, 0.94, 0.96]
        cards_per_lobe = 12
        card_size = (1.04, 1.16)
        max_r = 2.05

    # Main curving trunk with root flare below z=0
    bend_x = rng.uniform(-0.18, 0.18)
    bend_y = rng.uniform(-0.18, 0.18)
    spine = []
    rads = []
    for i in range(6):
        f = i / 5
        z = -0.16 + f * (trunk_h + 0.16)
        wobble = math.sin(f * math.pi)
        spine.append(Vector((bend_x * wobble, bend_y * wobble, z)))
        rads.append(base_r * (1.0 - f * 0.48))
    bounds = add_branch_tube(bm_trunk, uv_t, col_t, spine, rads, radial_segs=9, flare_roots=4, base_ao=0.52, tip_ao=0.80)

    crotch = spine[-1]
    crotch_r = rads[-1] * 0.78

    for idx, ang in enumerate(fork_angles):
        a = ang + rng.uniform(-0.18, 0.18)
        dir_xy = Vector((math.cos(a), math.sin(a), 0.0))
        p0 = crotch - Vector((0.0, 0.0, 0.18))
        p1 = p0 + dir_xy * (limb_len * 0.44) + Vector((0.0, 0.0, spread_z * 0.48))
        p2 = p0 + dir_xy * limb_len + Vector((0.0, 0.0, spread_z))
        add_branch_tube(bm_trunk, uv_t, col_t, [p0, p1, p2], [crotch_r, crotch_r * 0.62, crotch_r * 0.25],
                        radial_segs=6, base_ao=0.62, tip_ao=0.84)

        # Secondary forked twigs entering the canopy pads
        for sub in (-0.48, 0.48):
            sa = a + sub + rng.uniform(-0.14, 0.14)
            sdir = Vector((math.cos(sa), math.sin(sa), rng.uniform(0.32, 0.75))).normalized()
            sp1 = p1 + sdir * (limb_len * 0.36)
            sp2 = sp1 + sdir * (limb_len * 0.28)
            add_branch_tube(bm_trunk, uv_t, col_t, [p1, sp1, sp2],
                            [crotch_r * 0.45, crotch_r * 0.24, 0.025], radial_segs=5, base_ao=0.68, tip_ao=0.88)
            add_crossed_sprig_cluster(bm_leaf, uv_l, col_l, sp2, sdir, card_size[0] * 0.92, card_size[1] * 0.95, uv_rect, 0.78, rng)
        add_crossed_sprig_cluster(bm_leaf, uv_l, col_l, p2, (p2 - p1).normalized(), card_size[0] * 0.95, card_size[1] * 0.98, uv_rect, 0.76, rng)

    # Central leader branch for height silhouette
    leader_top = lobe_centers[0] + Vector((rng.uniform(-0.1, 0.1), rng.uniform(-0.1, 0.1), -0.35))
    add_branch_tube(bm_trunk, uv_t, col_t, [crotch, (crotch + leader_top) * 0.5, leader_top],
                    [crotch_r * 0.7, crotch_r * 0.38, 0.04], radial_segs=6, base_ao=0.68, tip_ao=0.88)

    # Populate volumetric layered foliage sprig clusters around each organic lobe
    crown_center = sum(lobe_centers, Vector()) / len(lobe_centers)
    for l_idx, (lc, lr) in enumerate(zip(lobe_centers, lobe_radii)):
        for k in range(cards_per_lobe):
            # Golden-angle phyllotaxis over shell + interior volume
            phi = math.acos(1.0 - 2.0 * (k + 0.5) / cards_per_lobe)
            theta = k * 2.399963 + l_idx * 1.1 + rng.uniform(-0.22, 0.22)
            shell = 0.52 + 0.48 * ((k % 3) / 2.0) ** 0.7
            offset = Vector((
                math.sin(phi) * math.cos(theta) * lr * shell,
                math.sin(phi) * math.sin(theta) * lr * shell,
                math.cos(phi) * lr * 0.78 * shell,
            ))
            pos = lc + offset
            dist_norm = min(1.0, (pos - crown_center).length / 2.2)
            height_ao = max(0.0, min(1.0, (pos.z - 2.6) / 3.8))
            ao_val = 0.52 + 0.32 * dist_norm + 0.16 * height_ao
            out_dir = (pos - lc).normalized() if offset.length > 0.05 else Vector((0.0, 0.0, 1.0))
            if variant == 'maple':
                # Maple grows flatter sweeping horizontal foliage layers
                out_dir = (Vector((out_dir.x, out_dir.y, out_dir.z * 0.45))).normalized()
            add_crossed_sprig_cluster(bm_leaf, uv_l, col_l, pos, out_dir,
                                      card_size[0] * rng.uniform(0.86, 1.15),
                                      card_size[1] * rng.uniform(0.86, 1.15),
                                      uv_rect, ao_val, rng)

    trunk_obj = build_mesh_object('Trunk', bm_trunk, bark_mat)
    trunk_obj['bounds'] = json.dumps(bounds)
    canopy_obj = build_mesh_object('Canopy', bm_leaf, foliage_mat)
    finalize_canopy_normals(canopy_obj, lobe_centers, blend=0.82, max_radius=max_r, z_range=(2.2, 7.8))
    return [trunk_obj, canopy_obj]


def build_palm_tree(seed, bark_mat=None, foliage_mat=None):
    """Build coastal urban palm with ringed curved trunk & 16 arched 3D pinnate fronds."""
    rng = random.Random(seed)
    bm_trunk = bmesh.new()
    uv_t = bm_trunk.loops.layers.uv.new('UVMap')
    col_t = bm_trunk.loops.layers.color.new('Color')

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new('UVMap')
    col_l = bm_leaf.loops.layers.color.new('Color')

    uv_rect = UV_QUADRANTS[2]
    u0, u1, v0, v1 = uv_rect

    # Graceful gently-leaning curved palm trunk (14 segments with subtle leaf-scar rings)
    trunk_h = 6.15
    lean_x = 0.45
    lean_y = 0.18
    spine = []
    rads = []
    for i in range(14):
        f = i / 13.0
        ease = f * f * (1.25 - 0.25 * f)
        z = -0.15 + f * (trunk_h + 0.15)
        spine.append(Vector((lean_x * ease, lean_y * ease, z)))
        # Sleek tapering coastal palm silhouette with slight bole flare and crownshaft collar
        r = 0.22 * (1.0 - f * 0.50) + (0.025 if f > 0.90 else 0.0)
        rads.append(r)
    bounds = add_branch_tube(bm_trunk, uv_t, col_t, spine, rads, radial_segs=8, flare_roots=5,
                    ring_bulge=0.06, base_ao=0.58, tip_ao=0.88, bark_scale=0.85)

    crown_pt = spine[-1]
    tiers = [
        (5, 1.05, 1.15, 0.62, 0.88),   # inner upright emerging spear fronds blending crownshaft
        (6, 0.56, 2.08, 0.98, 0.96),   # upper upright arching fronds
        (7, 0.16, 2.30, 1.08, 1.00),   # mid wide sweeping fronds
        (5, -0.18, 2.02, 0.94, 0.86),  # lower drooping older fronds
    ]
    for tier_idx, (count, lift_pitch, frond_len, frond_wid, ao_tier) in enumerate(tiers):
        for i in range(count):
            az = (i + tier_idx * 0.42) * (2.0 * math.pi / count) + rng.uniform(-0.14, 0.14)
            horiz = Vector((math.cos(az), math.sin(az), 0.0))
            side = Vector((-math.sin(az), math.cos(az), 0.0))
            roll_ang = rng.uniform(-0.28, 0.28)
            # 6 lengthwise segments per frond arching naturally outward & drooping
            n_seg = 6
            rows = []
            for s in range(n_seg + 1):
                t = s / n_seg
                reach = frond_len * t
                # Parabolic arch up then graceful gravity droop
                dz = math.sin(t * math.pi * 0.85) * 0.56 + lift_pitch * reach - (t ** 2.1) * 0.72
                center_p = crown_pt + Vector((0.0, 0.0, 0.02)) + horiz * reach + Vector((0.0, 0.0, dz))
                # Wide lush frond taper with deeper V-tent cross section so underside views stay full
                # Leave a narrow tip for the alpha atlas to taper. Collapsing
                # all three vertices here used to emit two zero-area triangles.
                half_w = frond_wid * 0.54 * math.sin(max(0.06, min(0.995, t)) * math.pi) ** 0.65 + (0.07 if t == 0 else 0.0)
                v_droop = -0.30 * half_w
                ao_seg = min(1.0, ao_tier * (0.76 + 0.28 * t))
                row = []
                for ix, fx in enumerate((-1.0, 0.0, 1.0)):
                    p = (center_p
                         + side * (fx * half_w)
                         + Vector((0.0, 0.0, abs(fx) * v_droop + fx * math.sin(roll_ang) * half_w * 0.3)))
                    vert = bm_leaf.verts.new(p)
                    u = u0 + (fx * 0.5 + 0.5) * (u1 - u0)
                    v = v0 + t * (v1 - v0)
                    row.append((vert, (u, v), (ao_seg * 0.96, ao_seg, ao_seg * 0.9, 1.0)))
                rows.append(row)
            for s in range(n_seg):
                for ix in range(2):
                    v00, uv00, c00 = rows[s][ix]
                    v01, uv01, c01 = rows[s][ix + 1]
                    v11, uv11, c11 = rows[s + 1][ix + 1]
                    v10, uv10, c10 = rows[s + 1][ix]
                    face = bm_leaf.faces.new((v00, v10, v11, v01))
                    face.smooth = True
                    for loop, uv_val, col_val in zip(face.loops, (uv00, uv10, uv11, uv01), (c00, c10, c11, c01)):
                        loop[uv_l].uv = uv_val
                        loop[col_l] = col_val

    trunk_obj = build_mesh_object('Trunk', bm_trunk, bark_mat)
    trunk_obj['bounds'] = json.dumps(bounds)
    canopy_obj = build_mesh_object('Canopy', bm_leaf, foliage_mat)
    finalize_canopy_normals(canopy_obj, [crown_pt + Vector((0, 0, 0.3))], blend=0.45, max_radius=2.12, z_range=(4.4, 8.2))
    return [trunk_obj, canopy_obj]


def build_cypress_tree(seed, bark_mat=None, foliage_mat=None):
    """Build full, lush Mediterranean cypress/cedar (NOT a thin toothpick)."""
    rng = random.Random(seed)
    bm_trunk = bmesh.new()
    uv_t = bm_trunk.loops.layers.uv.new('UVMap')
    col_t = bm_trunk.loops.layers.color.new('Color')

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new('UVMap')
    col_l = bm_leaf.loops.layers.color.new('Color')

    uv_rect = UV_QUADRANTS[3]

    # Sturdy trunk reaching up through the conifer spire
    spine = [Vector((0.0, 0.0, -0.15)), Vector((0.03, -0.02, 2.2)),
             Vector((-0.02, 0.03, 4.8)), Vector((0.0, 0.0, 7.3))]
    rads = [0.23, 0.16, 0.09, 0.03]
    bounds = add_branch_tube(bm_trunk, uv_t, col_t, spine, rads, radial_segs=8, flare_roots=4, base_ao=0.48, tip_ao=0.72)

    # Full undulating bough silhouette (generous skirt radius ~1.18m, irregular organic lobes)
    lobe_centers = []
    n_tiers = 8
    for tier in range(n_tiers):
        f = tier / (n_tiers - 1)
        z = 1.65 + f * 6.05
        # Teardrop conifer profile: full low skirt peaking around f=0.22 then soft irregular taper
        tier_r = 1.18 * math.sin(min(1.0, f * 0.85 + 0.18) * math.pi * 0.85) * (1.0 - 0.62 * (f ** 1.35))
        tier_r = max(0.24, tier_r)
        lobe_centers.append(Vector((0.0, 0.0, z)))
        cards = 8 if f < 0.65 else (6 if f < 0.88 else 4)
        for i in range(cards):
            az = (i + tier * 0.37) * (2.0 * math.pi / cards) + rng.uniform(-0.22, 0.22)
            rad = tier_r * rng.uniform(0.55, 0.96)
            pos = Vector((math.cos(az) * rad, math.sin(az) * rad, z + rng.uniform(-0.25, 0.25)))
            out_dir = Vector((math.cos(az), math.sin(az), 0.38 + f * 0.4)).normalized()
            ao_val = 0.50 + 0.28 * (rad / max(0.25, tier_r)) + 0.20 * f
            w = (0.72 + (1.0 - f) * 0.42) * rng.uniform(0.88, 1.12)
            l = (0.95 + (1.0 - f) * 0.45) * rng.uniform(0.88, 1.12)
            add_crossed_sprig_cluster(bm_leaf, uv_l, col_l, pos, out_dir, w, l, uv_rect, min(1.0, ao_val), rng)

        # Short internal woody branches visible under lower skirt
        if tier in (0, 2, 4):
            for bi in range(4):
                az = bi * math.pi * 0.5 + tier * 0.4
                bp0 = Vector((0.0, 0.0, z - 0.2))
                bp1 = Vector((math.cos(az) * tier_r * 0.72, math.sin(az) * tier_r * 0.72, z + 0.18))
                add_branch_tube(bm_trunk, uv_t, col_t, [bp0, bp1], [0.06, 0.025], radial_segs=5, base_ao=0.55, tip_ao=0.72)

    trunk_obj = build_mesh_object('Trunk', bm_trunk, bark_mat)
    trunk_obj['bounds'] = json.dumps(bounds)
    canopy_obj = build_mesh_object('Canopy', bm_leaf, foliage_mat)
    finalize_canopy_normals(canopy_obj, lobe_centers, blend=0.80, max_radius=1.35, z_range=(1.2, 8.2))
    return [trunk_obj, canopy_obj]


def build_pine_tree(seed, bark_mat=None, foliage_mat=None):
    """Build sculpted Japanese black pine with S-curved trunk & cloud-layered needle pads."""
    rng = random.Random(seed)
    bm_trunk = bmesh.new()
    uv_t = bm_trunk.loops.layers.uv.new('UVMap')
    col_t = bm_trunk.loops.layers.color.new('Color')

    bm_leaf = bmesh.new()
    uv_l = bm_leaf.loops.layers.uv.new('UVMap')
    col_l = bm_leaf.loops.layers.color.new('Color')

    uv_rect = UV_QUADRANTS[3]

    # Smooth sinuous S-curved pine trunk (9 segments -> zero sharp knees)
    spine = []
    rads = []
    for i in range(9):
        f = i / 8.0
        z = -0.15 + f * 5.95
        sx = math.sin(f * math.pi * 1.85) * 0.28 - f * 0.05
        sy = math.sin(f * math.pi * 1.4 - 0.5) * 0.14
        spine.append(Vector((sx, sy, z)))
        rads.append(0.26 * (1.0 - f * 0.78))
    bounds = add_branch_tube(bm_trunk, uv_t, col_t, spine, rads, radial_segs=8, flare_roots=4, base_ao=0.52, tip_ao=0.82)

    # Organic asymmetric conifer foliage clusters + cloud-layered boughs
    boughs = [
        (spine[4], Vector((1.22, 0.62, 3.65)), 0.98),
        (spine[4], Vector((-1.18, -0.52, 3.95)), 0.95),
        (spine[6], Vector((-0.65, 1.18, 4.95)), 0.94),
        (spine[6], Vector((0.86, -1.04, 4.85)), 0.92),
        (spine[7], Vector((0.42, 0.52, 5.65)), 0.88),
        (spine[8], Vector((-0.12, -0.10, 6.28)), 1.04),
    ]
    lobe_centers = [tip for _, tip, _ in boughs]
    for base_pt, tip_pt, pad_r in boughs:
        mid = (base_pt + tip_pt) * 0.5 + Vector((0.0, 0.0, -0.15))
        if (tip_pt - base_pt).length > 0.6:
            add_branch_tube(bm_trunk, uv_t, col_t, [base_pt, mid, tip_pt - Vector((0, 0, 0.12))],
                            [0.11, 0.07, 0.03], radial_segs=6, base_ao=0.60, tip_ao=0.85)
        for k in range(11):
            ang = k * 2.399963 + rng.uniform(-0.2, 0.2)
            rad = pad_r * math.sqrt((k + 0.5) / 11.0)
            dz = rng.uniform(-0.18, 0.32) * (1.1 - rad / max(0.3, pad_r) * 0.5)
            pos = tip_pt + Vector((math.cos(ang) * rad, math.sin(ang) * rad, dz))
            out_dir = Vector((math.cos(ang) * 0.8, math.sin(ang) * 0.8, 0.45)).normalized()
            ao_val = 0.56 + 0.34 * (rad / max(0.3, pad_r)) + (0.1 if dz > 0 else 0.0)
            add_crossed_sprig_cluster(bm_leaf, uv_l, col_l, pos, out_dir,
                                      0.92 * rng.uniform(0.88, 1.12), 1.02 * rng.uniform(0.88, 1.12),
                                      uv_rect, min(1.0, ao_val), rng)

    trunk_obj = build_mesh_object('Trunk', bm_trunk, bark_mat)
    trunk_obj['bounds'] = json.dumps(bounds)
    canopy_obj = build_mesh_object('Canopy', bm_leaf, foliage_mat)
    finalize_canopy_normals(canopy_obj, lobe_centers, blend=0.80, max_radius=2.05, z_range=(2.7, 7.3))
    return [trunk_obj, canopy_obj]


def build_ornamental_shrub(seed, foliage_mat=None):
    """Build unit-bounded dense multi-lobed shrub/planter bush strictly in [-0.84..0.84], z [-0.85..0.84]."""
    rng = random.Random(seed)
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new('UVMap')
    col_l = bm.loops.layers.color.new('Color')
    uv_rect = UV_QUADRANTS[0]

    lobes = [
        (Vector((0.0, 0.0, 0.02)), 0.52),
        (Vector((0.26, 0.16, -0.18)), 0.38),
        (Vector((-0.24, 0.18, -0.16)), 0.38),
        (Vector((0.05, -0.26, -0.20)), 0.38),
    ]
    lobe_centers = [c for c, _ in lobes]
    # Wide flat soil-contact base vertices strictly at -0.85 Z
    for idx, (lc, lr) in enumerate(lobes):
        n_cards = 8 if idx == 0 else 5
        for k in range(n_cards):
            phi = math.acos(1.0 - 2.0 * (k + 0.5) / n_cards)
            theta = k * 2.399963 + idx * 1.4
            pos = lc + Vector((
                math.sin(phi) * math.cos(theta) * lr * 0.72,
                math.sin(phi) * math.sin(theta) * lr * 0.72,
                math.cos(phi) * lr * 0.65,
            ))
            out_dir = (pos - lc).normalized() if (pos - lc).length > 0.02 else Vector((0, 0, 1))
            ao_val = 0.58 + 0.38 * ((pos.z + 0.75) / 1.45)
            add_crossed_sprig_cluster(bm, uv_l, col_l, pos, out_dir, 0.44, 0.48, uv_rect, max(0.45, min(1.0, ao_val)), rng)

    obj = build_mesh_object('Canopy', bm, foliage_mat)
    # Clamp strictly within planter/crown bounds and pull lowest vertices to exact -0.85 Z
    mesh = obj.data
    min_z = min((v.co.z for v in mesh.vertices), default=-0.85)
    for v in mesh.vertices:
        if v.co.z <= min_z + 0.08:
            v.co.z = -0.85
        v.co.z = max(-0.85, min(0.84, v.co.z))
        v.co.x = max(-0.84, min(0.84, v.co.x))
        v.co.y = max(-0.84, min(0.84, v.co.y))
    finalize_canopy_normals(obj, lobe_centers, blend=0.84)
    return [obj]


def build_planter_crown():
    clear_scene()
    f_mat = make_mat('TreeFoliage', (0.78, 0.84, 0.72), roughness=0.68)
    objs = build_ornamental_shrub(404, f_mat)
    objs[0].name = 'Crown'
    objs[0].data.name = 'Crown'
    export_glb(OUT_DIR / 'broadleaf-crown.glb', objs)


SPECIES_SPECS = [
    ('tree-oak-a.glb', lambda b, f: build_broadleaf_tree(101, 'oakA', b, f)),
    ('tree-oak-b.glb', lambda b, f: build_broadleaf_tree(202, 'oakB', b, f)),
    ('tree-maple.glb', lambda b, f: build_broadleaf_tree(303, 'maple', b, f)),
    ('tree-palm.glb', lambda b, f: build_palm_tree(404, b, f)),
    ('tree-cypress.glb', lambda b, f: build_cypress_tree(505, b, f)),
    ('tree-pine.glb', lambda b, f: build_pine_tree(606, b, f)),
    ('shrub-ornamental.glb', lambda _b, f: build_ornamental_shrub(707, f)),
]


def create_preview_foliage_material(tint=(0.35, 0.54, 0.30)):
    """Blender preview shader with Voronoi-like procedural alpha leaves so Cycles preview reads cleanly."""
    mat = bpy.data.materials.new('PreviewFoliage')
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.65

    attr = nt.nodes.new('ShaderNodeAttribute')
    attr.attribute_name = 'Color'
    mix_col = nt.nodes.new('ShaderNodeMix')
    mix_col.data_type = 'RGBA'
    mix_col.blend_type = 'MULTIPLY'
    mix_col.inputs['Factor'].default_value = 1.0
    mix_col.inputs[6].default_value = (*tint, 1.0)

    tex_coord = nt.nodes.new('ShaderNodeTexCoord')
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.inputs['Scale'].default_value = 26.0
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.44
    ramp.color_ramp.elements[0].color = (1, 1, 1, 1)
    ramp.color_ramp.elements[1].position = 0.48
    ramp.color_ramp.elements[1].color = (0, 0, 0, 1)

    nt.links.new(tex_coord.outputs['UV'], vor.inputs['Vector'])
    nt.links.new(vor.outputs['Distance'], ramp.inputs['Fac'])
    nt.links.new(attr.outputs['Color'], mix_col.inputs[7])
    nt.links.new(mix_col.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(ramp.outputs['Color'], bsdf.inputs['Alpha'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def render_preview():
    clear_scene()
    bark_mat = make_mat('BarkPreview', (0.34, 0.25, 0.19), roughness=0.9)
    tints = [
        (0.28, 0.48, 0.24),  # oakA
        (0.32, 0.50, 0.26),  # oakB
        (0.68, 0.18, 0.14),  # red maple!
        (0.26, 0.49, 0.23),  # palm
        (0.18, 0.34, 0.24),  # cypress
        (0.20, 0.36, 0.25),  # pine
        (0.30, 0.52, 0.28),  # shrub
    ]
    spacing = 5.6
    for idx, ((fname, builder), tint) in enumerate(zip(SPECIES_SPECS, tints)):
        fmat = create_preview_foliage_material(tint)
        objs = builder(bark_mat, fmat)
        x_off = (idx - (len(SPECIES_SPECS) - 1) * 0.5) * spacing
        for o in objs:
            o.location.x += x_off
            if fname == 'shrub-ornamental.glb':
                o.location.z += 0.85

    # Ground plane
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.data.materials.append(make_mat('Ground', (0.42, 0.44, 0.45), roughness=0.85))

    # Daylight sun + sky
    bpy.ops.object.light_add(type='SUN', location=(12, -16, 22))
    sun = bpy.context.active_object
    sun.data.energy = 4.2
    sun.rotation_euler = (0.72, 0.15, 0.62)

    world = bpy.context.scene.world or bpy.data.worlds.new('Sky')
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs['Color'].default_value = (0.62, 0.78, 0.96, 1.0)
        bg.inputs['Strength'].default_value = 0.7

    bpy.ops.object.camera_add(location=(0, -47, 7.2))
    cam = bpy.context.active_object
    cam.rotation_euler = (math.radians(85.5), 0.0, 0.0)
    bpy.context.scene.camera = cam

    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 16
    scene.cycles.transparent_max_bounces = 8
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 520
    scene.render.filepath = str(PREVIEW_PATH)
    bpy.ops.render.render(write_still=True)


def export_all():
    profiles = []
    for fname, builder in SPECIES_SPECS:
        clear_scene()
        b_mat = make_mat('TreeBark', (0.55, 0.49, 0.42), roughness=0.92)
        f_mat = make_mat('TreeFoliage', (0.78, 0.84, 0.72), roughness=0.68)
        objs = builder(b_mat, f_mat)
        if fname.startswith('tree-'):
            key = 'tree' + ''.join(word.title() for word in Path(fname).stem.split('-')[1:]) + 'Trunk'
            profiles.append(f'  {key}: {objs[0]["bounds"]},')
        export_glb(OUT_DIR / fname, objs)
        tris = sum(len(o.data.polygons) for o in objs)
        print(f'Exported {fname}: {tris} faces/quads')
    (ROOT / 'src/world/trunk-bounds.js').write_text(
        '// Generated by scripts/build_trees.py. Local [minX, maxX, minY, maxY, minZ, maxZ] per trunk section.\n'
        'export const TRUNK_BOUNDS = {\n' + '\n'.join(profiles) + '\n};\n')
    build_planter_crown()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--preview', action='store_true')
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    args = parser.parse_args(argv)
    export_all()
    if args.preview:
        render_preview()
