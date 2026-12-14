import { orientedBox } from '../core/physics.js';
import { polygonFaces } from '../core/geometry.js';

// Collision profiles use the same normalized, Y-up coordinates as the GLBs
// in scripts/build_architecture.py. One profile per assembly, including its
// glass and accent meshes. Separate the parts a player can walk between.
export const architectureProfiles = {
  roofHvacBody(box) {
    box(0, 0, .96, .92, -.49, -.39);
    box(-.12, -.05, .64, .62, -.38, .26);
    for (const z of [.14, -.22]) {
      box(-.12, z, .32, .32, .26, .42, 12);
      box(-.12, z, .24, .24, .40, .44, 10);
    }
    box(.32, .06, .20, .52, -.37, .09);
    box(.32, -.28, .14, .14, -.39, .27, 8);
  },
  roofCoolingBody(box) {
    box(0, 0, .96, .86, -.49, -.41);
    for (const x of [-.24, .24]) {
      box(x, 0, .42, .42, -.40, .28, 12);
      box(x, 0, .44, .44, .26, .34, 12);
      box(x, 0, .35, .35, .34, .42, 12);
    }
    box(0, .18, .62, .16, .08, .16);
    box(0, -.22, .48, .08, -.02, .06);
  },
  roofSpireBody(box) {
    box(0, 0, .88, .88, -.49, -.31, 8);
    box(0, 0, .52, .52, -.32, -.04, 8);
    box(0, 0, .42, .42, -.04, 0, 12);
    box(0, 0, .14, .14, -.12, .44, 8);
    box(0, 0, .11, .11, .39, .49, 8);
    box(0, 0, .52, .04, -.29, .05);
    box(0, 0, .04, .52, -.29, .05);
    for (const [x, y] of [[-.16, .06], [.14, .20]]) box(x, 0, .13, .20, y - .108, y + .108);
  },
  roofPenthouseFrame(box) {
    box(0, 0, .94, .94, -.49, -.39);
    box(0, -.12, .52, .46, -.39, .27);
    box(0, .08, .82, .72, -.37, .27);
    for (const x of [-.42, .42]) for (const z of [-.42, .42]) box(x, z, .07, .07, -.40, .32);
    box(0, .025, 1, .95, .29, .43);
    box(0, .04, .72, .68, .41, .49);
  },
  roofHelipadFrame(box) {
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      box(Math.cos(a) * .36, Math.sin(a) * .36, .064, .064, -.48, .04);
    }
    box(0, 0, .88, .88, .05, .15, 12);
    box(0, 0, .98, .98, .16, .28, 16);
    box(0, 0, .88, .88, .275, .305, 16);
    box(0, 0, .78, .78, .289, .321, 16);
    for (const x of [-.12, .12]) box(x, 0, .05, .28, .3175, .3425);
    box(0, 0, .24, .05, .3175, .3425);
  },
  roofPergolaFrame(box) {
    for (const z of [-.36, .36]) box(0, z, .92, .18, -.49, -.31);
    for (const x of [-.42, .42]) for (const z of [-.4, .4]) box(x, z, .08, .08, -.46, .42);
    // The shade slats are closer together than a foot. The walking surface
    // is at their tops, while the underside leaves the passage clear.
    box(0, 0, .96, .92, .365, .475);
  },
  roofBillboardFrame(box) {
    box(0, .245, 1, .17, -.39, .43);
    for (const x of [-.32, 0, .32]) box(x, .34, .08, .24, .40, .47);
    for (const x of [-.36, 0, .36]) {
      box(x, -.08, .08, .8, -.5, -.4);
      box(x, .14, .07, .08, -.44, .48);
      // The diagonal rear stay leans towards the foot of the frame.
      for (let i = 0; i < 4; i++) box(x, .02 - .12 * i, .06, .19, -.45 + i * .21, -.22 + i * .21);
    }
  },
  balconySlab(box) {
    box(0, 0, 1, .98, -.48, -.32);
    box(0, .44, .98, .065, -.32, .4825);
    for (const x of [-.47, .47]) box(x, .02, .045, .90, -.37, .48);
  },
  storefrontFrame(box) {
    // Keep the actual doorway open, including its cut-out in the glass.
    for (const x of [-.45, .45]) box(x, 0, .10, .86, -.42, .42);
    box(0, .08, 1, .84, .38, .5);
  },
  bladeSignBracket(box) {
    box(0, .15, .64, .70, -.49, .49);
    for (const y of [-.36, 0, .36]) box(0, -.32, .42, .34, y - .025, y + .025);
  },
  canopyModernFrame(box) {
    box(0, 0, 1, 1, -.39, -.11);
  },
  canopyAwning(box) {
    box(0, 0, .98, .98, -.39, .45);
  },
};

const rings = new Map();
function roundSection(box, sides) {
  if (!rings.has(sides)) rings.set(sides, Array.from({ length: sides }, (_, i) => {
    const a = i * 2 * Math.PI / sides + Math.PI / 2;
    return { x: Math.cos(a) / 2, z: Math.sin(a) / 2 };
  }));
  box.vertices = rings.get(sides).map(v => ({ x: v.x * box.w, z: v.z * box.d }));
  box.faces = polygonFaces(box.vertices);
}

// This runs with the static city data, even if no geometry has streamed in.
// Rotate the off-centre parts about the assembly, then about the building.
export function architecturalColliders(p, details) {
  const angle = p.yaw ?? 0, c = Math.cos(angle), s = Math.sin(angle), solids = [];
  for (const [index, part] of details.entries()) {
    const profile = architectureProfiles[part.shape];
    if (!profile && !part.solid) continue;
    const x = p.x + c * part.x + s * part.z, z = p.z - s * part.x + c * part.z;
    const yaw = angle + (part.yaw ?? 0), ca = Math.cos(yaw), sa = Math.sin(yaw), y = (p.y ?? 0) + part.y;
    const kind = part.solid ?? part.shape, id = `detail:${p.id}:${index}`;
    if (part.solid) {
      solids.push(orientedBox(x, z, part.w, part.d, yaw, y + part.h / 2, y - part.h / 2, { id, kind }));
      continue;
    }
    let n = 0;
    profile((u, v, w, d, bottom, top, sides) => {
      const box = orientedBox(x + ca * u * part.w + sa * v * part.d, z - sa * u * part.w + ca * v * part.d,
        w * part.w, d * part.d, yaw, y + top * part.h, y + bottom * part.h,
        { id: `${id}:${n++}`, kind });
      if (sides) roundSection(box, sides);
      solids.push(box);
    });
  }
  return solids;
}
