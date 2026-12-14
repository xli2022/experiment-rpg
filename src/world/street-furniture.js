import { orientedBox } from '../core/physics.js';
import { hash } from './building-design.js';

// Furniture follows the road. The local X axis runs along the seat, +Z
// faces the pedestrian route. Keep the back separate so the seat is solid
// at its actual height, even when its visual detail has streamed out.
export function furnitureSolids(p) {
  const { x, y, z, yaw, w, d, h, id, kind } = p;
  const parts = [orientedBox(x, z, w, d, yaw, y + h, y, { id, kind })];
  if (kind === 'bench') {
    parts.push(orientedBox(x - Math.sin(yaw) * .26, z - Math.cos(yaw) * .26, w, .12, yaw,
      y + .91, y + h, { id: id + ':back', kind }));
  }
  return parts;
}

// Keep each group inside its own segment. Try the back of the footway
// first. On a narrow street only a bin or a planter fits by the kerb.
export function furnishSegment(segment, frame, order, freight, clear, place) {
  const { x, z, yaw, flatLength, nx, nz } = frame;
  const id = 'street:' + segment.road.id + ':' + order, seed = hash(id);
  if (flatLength < 12 || seed % 5 === 0) return;
  for (const side of [-1, 1]) {
    const variant = hash(id + ':' + side);
    if (variant % 3 === 0) continue;
    const shift = (variant % 2 ? 1 : -1) * Math.min(4.2, flatLength * .25);
    const site = (offset, along, kind, w, d, h) => {
      const across = side * (segment.width * .5 + offset);
      const p = { x: x + nx * across - nz * along, z: z + nz * across + nx * along,
        yaw: yaw + (offset > 2 ? -side : side) * Math.PI / 2,
        id: id + ':' + side + ':' + kind, kind, w, d, h, variant };
      if (!clear(p)) return false;
      place(p);
      return true;
    };
    const inset = !freight && [5.6, 4.65].find(offset => site(offset, shift, 'bench', 2.22, .68, .48));
    if (inset) {
      site(inset, shift - Math.sign(shift) * 2.21, 'trough', 1.66, .84, .68);
    } else if (variant % 4 === 1 || freight) {
      site(.75, shift, 'bin', .54, .54, 1.02);
    } else if (!freight) site(.78, shift, 'trough', 1.85, .68, .57);
  }
}

export function drawFurniture(p, mats, add, lights) {
  const { x, y, z, yaw, w, d, h, variant } = p;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const part = (mat, u, lift, out, width, height, depth, color, shape = 'box', pitch = 0) =>
    add(mat, x + c * u + s * out, y + lift, z - s * u + c * out, width, height, depth,
      yaw, color, true, shape, pitch);
  const iron = 0x343f42, trim = 0x8f9a93;
  if (p.kind === 'bench') {
    const wood = [0xb2784e, 0xc48b58, 0x9b5d3b, 0xbf926d];
    for (const u of [-.85, .85]) {
      part(mats.metal, u, .17, 0, .102, .48, .46, iron);
      part(mats.metal, u, .38, 0, .15, .081, .64, iron);
      part(mats.metal, u, .64, -.26, .07, .54, .062, iron, 'box', -.1);
      part(mats.metal, u, .55, .17, .054, .24, .054, iron);
      part(mats.metal, u, .666, 0, .067, .04, .41, trim);
    }
    for (let j = 0; j < 5; j++) {
      part(mats.stone, 0, h - .031, -.168 + j * .11, w, .062, .10, wood[(variant + j) % 4]);
    }
    for (let j = 0; j < 3; j++) {
      part(mats.stone, 0, .62 + j * .116, -.211 - j * .012, w, .106, .05, wood[(variant + j) % 4], 'box', -.1);
    }
  } else if (p.kind === 'trough') {
    const color = [0x995c42, 0x7a8a84, 0xaa9e89, 0x485051][variant % 4];
    part(mats.stone, 0, h * .5 - .04, 0, w, h + .08, d, color);
    part(mats.metal, 0, h - .052, 0, w + .035, .066, d + .035, iron);
    part(mats.stone, 0, h, 0, w - .12, .016, d - .13, 0x483729);
    for (let j = -1; j <= 1; j++) {
      const height = .65 + ((variant + j) % 7) * .1;
      part(mats.foliage, j * w * .29, h, j * .095, w * .46, height, d, j ? 0x84b178 : 0xb1ce70, 'terraceGarden');
    }
    part(mats.glow, 0, .115, d / 2, w - .22, .023, .018, 0xffc985);
    lights.push({ x: x + s * .5, y, z: z + c * .5, radius: 1.75, power: .33, tint: 0xffbd71 });
  } else {
    part(mats.metal, 0, .34, 0, w, .84, d, iron, 'circle');
    part(mats.metal, 0, .8, 0, w * .74, .34, d * .74, 0x121819, 'circle');
    for (const u of [-.22, .22]) part(mats.metal, u, .82, 0, .06, .32, .24, trim);
    part(mats.metal, 0, h - .046, 0, w, .092, d, trim, 'circle');
    part(mats.metal, 0, .713, 0, w + .02, .06, d + .02, variant % 2 ? 0x44a88b : 0xdda442, 'circle');
  }
}
