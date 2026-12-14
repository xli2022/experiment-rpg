import { footprintVertices, polygonFaces } from './building-footprints.js';
import { facadeGrid, FACADE_STOREY, MIN_WINDOW_STOREY, paneMetres } from './facade-grid.js';

const stone = [0xc2bbb0, 0xb6aea1, 0xa8aeb0, 0xc9beac, 0x9aa4a6, 0xb8a898];
export const stoneTrim = design => stone[(design.archetype + design.variant) % stone.length];

// All positions here are local to the building. Use the same slab datum and
// fitted bays on the long walls, the end walls and the curved perimeter.
function tierFrame(body, design, type, highest, add) {
  const { archetype, trim, accent, crownStyle } = design;
  const base = body.y - body.h / 2, top = base + body.h, shape = body.shape ?? 'box';
  const drum = shape === 'circle', radial = drum || shape === 'hexagon';
  const horizontal = archetype === 1 || archetype === 5;
  const metal = [0, 4, 6].includes(design.surface);
  const material = metal ? 'metal' : 'stone', facing = metal ? trim : stoneTrim(design);
  const belt = (y, height, overhang, mat, color, detail = false) =>
    add(mat, body.x, y, body.z, body.w + 2 * overhang, height, body.d + 2 * overhang, color, detail, shape);
  const industrial = body.mat === 'industrial';
  const cap = horizontal ? .42 : metal ? .18 : .3;

  // Keep cornices within the half-metre roof slab. Recessed shadow lines
  // below the coping make even a slender roof edge legible at a distance.
  belt(top + .32, .26, cap, material, facing);
  belt(top + .08, .15, cap * .6, 'metal', trim, true);
  if (industrial) {
    belt(top - .55, .64, .08, 'metal', trim);
    belt(top - .94, .13, .105, 'metal', accent);
    return;
  }
  const corners = footprintVertices(shape, body.w, body.d);
  const [across, depth] = facadeGrid(body, design);
  const upright = i => {
    if (!drum) return corners[i];
    // A pattern of three or six windows may put a pane across a drum
    // vertex. Snap the rib to the nearest jamb along the actual chord.
    const index = Math.round(i * across / corners.length) * corners.length / across;
    const j = Math.floor(index), a = corners[j % corners.length], b = corners[(j + 1) % corners.length];
    return { x: a.x + (b.x - a.x) * (index - j), z: a.z + (b.z - a.z) * (index - j) };
  };
  if (highest && body.h > 22 && (archetype === 2 || archetype === 4)) {
    const height = Math.min(3.6, 1 + body.h * .024);
    for (let i = 0; i < corners.length; i += drum ? 4 : 1) {
      const { x, z } = upright(i);
      add('metal', body.x + x, top + .5 + height / 2, body.z + z, .39, height, .45, trim,
        false, 'facadeFin', Math.atan2(x, z));
    }
    if (crownStyle % 2 === 0) belt(top + .4, .065, cap + .025, 'glow', accent);
  }

  // Deep horizontal shades on gallery blocks, sparse courses on masonry.
  // No belts across panes or through the lettering above the street doors.
  const first = base < .1 ? 3 : 1, last = Math.floor((body.h - 2) / FACADE_STOREY);
  const step = Math.max([4, 1, 6, 5, 3, 2][archetype], Math.ceil((last - first + 1) / 10));
  for (let floor = first; floor <= last; floor += step) {
    const y = base + floor * FACADE_STOREY;
    belt(y + .09, horizontal ? .2 : .26, horizontal ? .39 : .22, material, facing, floor !== first && !horizontal);
  }

  // A smooth drum gets fewer uprights than a fluted tower. On a prism
  // these sit at the actual corners, including those on offset penthouses.
  const fin = metal || archetype === 2, size = type === 'civic' ? .64 : horizontal ? .24 : .44;
  const stride = drum ? (horizontal ? 8 : 4) : 1;
  for (let i = 0; i < corners.length; i += stride) {
    const { x, z } = upright(i);
    const lower = base < .1 && drum && z > body.d * .32 ? first * FACADE_STOREY : base;
    if (top < lower + 1) continue;
    add(material, body.x + x, (top + lower) / 2, body.z + z, size, top - lower, size,
      facing, false, fin ? 'facadeFin' : 'facadePilaster', radial ? Math.atan2(x, z) : z > 0 ? 0 : Math.PI);
  }

  if (drum || horizontal || archetype === 3 || last < first) return;
  const start = base < .1 ? first * FACADE_STOREY : base;
  // Subdivide broad elevations into structural bays. Place the piers on
  // window boundaries and vary the pier spacing with the structure.
  for (const face of polygonFaces(corners)) {
    const n = !radial && Math.abs(face.nx) > .5 ? depth : across;
    const interval = Math.max(archetype === 0 ? 2 : archetype === 2 ? 4 : 3, Math.ceil(n / 6));
    const width = Math.min(fin ? .24 : .46, face.width / n * .14);
    const yaw = Math.atan2(face.nx, face.nz);
    for (let k = interval; k < n; k += interval) {
      const t = (k / n - .5) * (radial ? -1 : 1);
      const along = t * face.width;
      add(material, body.x + face.x + face.nz * along + face.nx * .12, (start + top) / 2,
        body.z + face.z - face.nx * along + face.nz * .12, width, top - start, fin ? .41 : .34,
        facing, true, fin ? 'facadeFin' : 'facadePilaster', yaw);
    }
  }
}

// Give the flats private outdoor space in vertical stacks. Long slabs can
// carry a pair, narrow wings get a single stack, and a round wall uses four
// tangent decks. The model's walkable surface is at -0.32 in local Y.
function apartmentBalconies(body, design, add, budget) {
  const bottom = body.y - body.h / 2, first = bottom < .1 ? (body.h < 17 ? 2 : 3) : 1;
  const last = Math.floor((body.h - MIN_WINDOW_STOREY) / FACADE_STOREY);
  if (last < first || budget < 2) return;
  const { archetype, variant, mirror, windowSeed } = design;
  const drum = body.shape === 'circle', hex = body.shape === 'hexagon';
  const corners = footprintVertices(body.shape, body.w, body.d);
  const [across, depth, pattern] = facadeGrid(body, design);
  const sites = [];
  for (const [index, f] of polygonFaces(corners).entries()) {
    if (drum && index % 8 !== (variant * 2 + 1)) continue;
    if (hex && index % 2 !== variant % 2) continue;
    // A centred penthouse in a row of houses shares both party walls.
    const side = Math.sign(body.x) || (bottom < .1 ? mirror : 0);
    if (!drum && !hex && f.nz < .5 && (!side || f.nx !== side)) continue;
    const n = !hex && Math.abs(f.nx) > .5 ? depth : across;
    const pitch = f.width / n, pair = !drum && f.width >= 23 && f.nz > .5;
    const wide = archetype === 1 || archetype === 5;
    const w = drum ? Math.min(4.6, f.width + .68) : Math.min(f.width * .67, pitch * (wide ? 3 : 2) - .18, wide ? 8 : 5.6);
    if (w < 1.65) continue;
    for (const sign of pair ? [-1, 1] : [0]) {
      let along = sign * Math.min(pitch * Math.round(n * .28), (f.width - w) / 2 - .5);
      if (!drum && pattern) {
        const dir = hex ? -1 : 1, col = Math.floor(n / 2 + dir * along / pitch);
        const [left, right] = paneMetres(design.surface, pitch, pattern, col);
        if (left === right) {
          // Centre the deck on the nearest window beside the service bay.
          const neighbours = [col - 1, col + 1].map(k => dir * (k + .5 - n / 2) * pitch)
            .filter(u => Math.abs(u) + w / 2 < f.width / 2 - .15 && (!pair || u * sign > w / 2 + .15));
          if (!neighbours.length) continue;
          along = neighbours.sort((a, b) => Math.abs(a - along) - Math.abs(b - along))[0];
        }
      }
      const yaw = Math.atan2(f.nx, f.nz);
      const d = wide ? 1.65 : 1.38, out = d / 2 - (drum ? .14 : .08);
      sites.push({ x: body.x + f.x + f.nz * along + f.nx * out, z: body.z + f.z - f.nx * along + f.nz * out,
        yaw, w, d, nx: f.nx, nz: f.nz });
    }
  }
  if (!sites.length || budget < sites.length) return;
  const floors = Math.floor(budget / sites.length);
  const run = floors >= 4 && archetype !== 3 ? 2 : 1;
  const stride = Math.max(archetype === 3 ? 3 : run, Math.ceil((last - first + 1) / Math.floor(floors / run)));
  const rail = [0x82a8ac, 0xb2d0dc, 0x8296a8, 0xc8b8a4][design.podiumStyle];
  for (let floor = first; floor <= last; floor++) {
    if ((floor - first) % stride >= run) continue;
    const y = bottom + floor * FACADE_STOREY + .44;
    for (const [i, site] of sites.entries()) {
      const { x, z, w, d, yaw, nx, nz } = site;
      add('stone', x, y, z, w, 1, d, stoneTrim(design), true, 'balconySlab', yaw);
      add('glass', x, y, z, w, 1, d, rail, true, 'balconyGlass', yaw);
      // A few planted rails, to one side so the deck stays usable.
      const seed = (windowSeed + floor * 23 + i * 43) % 17;
      if (seed >= (archetype === 5 ? 12 : 6)) continue;
      const u = w * (seed % 2 ? .22 : -.22), out = d * .44;
      const px = x + nx * out + nz * u, pz = z + nz * out - nx * u;
      add('metal', px, y + .27, pz, w * .43, .23, .25, design.trim, true, 'box', yaw);
      add('foliage', px, y + .37, pz, w * .46, .62 + seed * .035, .56, 0xb5d484, true, 'terraceGarden', yaw);
    }
  }
}

// Flashing and ribs wrap the actual glass roof monitors. The flues share
// their centres and heights with the climbable cylindrical volumes.
function industrialRoof(volumes, design, add) {
  for (const v of volumes) {
    const { x, y, z, w, h, d, shape = 'box' } = v, top = y + h / 2;
    if (v.stack) {
      add('metal', x, top - .14, z, w + .25, .36, d + .25, 0x353c40, false, shape);
      add('stone', x, top - 1, z, w + .06, .65, d + .06, 0xd9c9ad, false, shape);
      add('metal', x, top - 1.75, z, w + .07, .86, d + .07, 0xba5434, false, shape);
      add('metal', x, top - h + .55, z, w + .42, 1.1, d + .42, 0x555e61, true, shape);
    } else if (v.mat === 'glass') {
      add('metal', x, top - .07, z, w + .32, .22, d + .32, design.trim, false, shape);
      add('metal', x, top - h + .23, z, w + .14, .46, d + .14, 0x58616a, false, shape);
      if (shape !== 'box') continue;
      const alongX = w > d, count = Math.min(8, Math.ceil(Math.max(w, d) / 3));
      for (let i = 0; i <= count; i++) {
        const t = i / count - .5;
        add('metal', x + (alongX ? w * t : 0), y, z + (alongX ? 0 : d * t),
          alongX ? .14 : w + .08, h - .16, alongX ? d + .08 : .14, design.trim, true, shape);
      }
    }
  }
}

// Fit the trim directly to the roof volumes that already provide support.
// The ventilation grille, door panels and skylight bars sit flush against
// those solids, keeping the walkable routes between them open.
function roofFittings(volumes, design, add) {
  for (const v of volumes) {
    if (v.cap || v.planter) continue;
    const { x, y, z, w, d, h, shape = 'box' } = v;
    const top = y + h / 2, bottom = y - h / 2;
    const dark = 0x39434a, frame = design.trim;
    if (h < .5 && v.mat === 'glass') {
      const bays = Math.max(2, Math.min(6, Math.round(w / 1.3)));
      for (let i = 0; i <= bays; i++) {
        add('metal', x + w * (i / bays - .5), top, z, .078, .08, d + .06, frame, false, 'box');
      }
      for (const side of [-1, 1]) add('metal', x, top - .04, z + side * d / 2, w + .1, .16, .09, frame, false, 'box');
    } else if (h > 4 && Math.max(w, d) < 2) {
      add('metal', x, top - h * .81, z, w + .18, .34, d + .18, dark, false, shape);
      add('glow', x, top - .12, z, w + .045, .24, d + .045, 0xff6241, false, shape);
    } else if (h > 1 && Math.min(w, d) > 1.7) {
      add('metal', x, top - .07, z, w + .25, .16, d + .25, frame, false, shape);
      add('metal', x, bottom + .13, z, w + .12, .26, d + .12, dark, false, shape);
      if (v.mat === 'stone' && shape !== 'hexagon') {
        const band = Math.min(.86, h * .36);
        add('metal', x, top - .17 - band / 2, z, w * 1.07, band, d * 1.07, dark, true,
          shape === 'circle' ? 'louverBandRing' : 'louverBandBox');
      }
      if (shape !== 'box' || h < 2.5) continue;
      const door = x + design.mirror * w * .19;
      add('metal', door, bottom + 1.06, z + d / 2, 1.16, 2.12, .092, dark, true, 'box');
      add('metal', door, bottom + 1.02, z + d / 2 + .05, .99, 2.04, .032, 0x728083, true, 'box');
      add('metal', door - .34, bottom + 1.02, z + d / 2 + .097, .18, .046, .075, 0xc4b9a2, true, 'box');
      add('glow', door, bottom + 2.17, z + d / 2 + .07, .48, .062, .15, 0xffda9f, true, 'box');
    }
  }
}

export function addElevations(parts, p, design, volumes) {
  const bodies = volumes.filter(v => v.cap);
  const highest = Math.max(...bodies.map(v => v.y + v.h / 2));
  // Reserve room for the entrances, tenant signs and rooftop assemblies.
  const add = (mat, x, y, z, w, h, d, tint, detail, shape, yaw = 0) => {
    if (parts.length < 108) parts.push({ mat, x, y, z, w, h, d, tint, detail, shape, yaw });
  };
  for (const body of bodies) tierFrame(body, design, p.type, body.y + body.h / 2 > highest - .01, add);
  if (p.type === 'factory' || p.type === 'warehouse') industrialRoof(volumes, design, add);
  else roofFittings(volumes, design, add);
  if (p.type !== 'apartment' && p.type !== 'terrace') return;
  for (const body of bodies) {
    const budget = Math.min(15, Math.floor((108 - parts.length) / 4), Math.ceil(24 * body.h / p.h));
    apartmentBalconies(body, design, add, budget);
  }
}
