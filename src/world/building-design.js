import { addElevations, stoneTrim as trimFor } from './building-elevations.js';
import { boxCoordinates, orientedPrism } from '../core/physics.js';
import { footprintShape, footprintFrontage, footprintVertices, polygonFaces } from './building-footprints.js';

export const hash = text => {
  let n = 2166136261;
  for (const c of text) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  // Avalanche before selecting four choices: FNV's low bits alone correlate
  // different suffixes and would give every roof variant the same paint color.
  n = Math.imul(n ^ n >>> 16, 0x85ebca6b); n = Math.imul(n ^ n >>> 13, 0xc2b2ae35);
  return (n ^ n >>> 16) >>> 0;
};

// All 8 facade styles (curtain-wall=0, limestone=1, brick=2, ribbon=3, metal=4, stucco=5, cyber-ribbed=6, neo-tiled=7)
// Authentic architectural palettes per use (4 distinct finishes per type; shader adds further per-building tonal character).
const schemes = {
  office: { surfaces: [0, 6, 3, 4], colors: [0xdad2c3, 0x8ea6b6, 0x56616c, 0xc8b294] },
  apartment: { surfaces: [2, 7, 1, 5], colors: [0xb87a64, 0xd4cab7, 0x8d9ea8, 0xc9aa86] },
  terrace: { surfaces: [2, 5, 1, 7], colors: [0xc17458, 0xe0d2b6, 0x94a892, 0xd0a67c] },
  civic: { surfaces: [1, 6, 4, 3], colors: [0xdfd6c1, 0xa2b2ac, 0xc6c3bc, 0xc0aa8e] },
  market: { surfaces: [7, 2, 5, 6], colors: [0xc28068, 0x7d8f9e, 0x92aa8e, 0xd4bc94] },
  warehouse: { surfaces: [0, 0, 0, 0], colors: [0x7c929c, 0xb58d6c, 0x8d9b8a, 0x7e8795] },
  factory: { surfaces: [0, 0, 0, 0], colors: [0xa87c62, 0x728a88, 0x96958e, 0x847e8a] },
};

// 8 architectural trim finishes: obsidian, bronze, champagne, warm limestone, gunmetal, weathered steel, espresso, precast ivory
const trims = [0x2f3b44, 0x6b5644, 0x9c9689, 0xbeb5a4, 0x4a555e, 0x5c6862, 0x453b35, 0xc8c2b4];
const accents = [0x46e6d8, 0xf29f52, 0x6ba8ff, 0xe86ca8, 0x8ce86b, 0xff5a6e];

// Independent seeded choices keep a roof shape from dictating paint or accents.
// A streamed-out building always comes back with the same identity.
export function buildingDesign(p) {
  const scheme = schemes[p.type] ?? schemes.apartment;
  const variant = hash(`${p.id}:massing`) % 4;
  const finish = hash(`${p.id}:finish`) % 4;
  const surfacePick = hash(`${p.id}:surface`) % 4;
  const archetype = hash(`${p.id}:archetype`) % 6;
  // Light cladding and larger openings on residential towers. Low-rise
  // streets retain brick, limestone, terracotta and plaster.
  const tower = p.type === 'apartment' && p.h >= 54;
  const surface = tower ? [7, 4, 3, 1, 6, 5][archetype] : scheme.surfaces[(variant + surfacePick) % 4];
  const masonry = [1, 2, 5, 7].includes(surface);
  const serviceBays = (tower && (archetype === 1 || archetype === 5)) ||
    (p.h >= 45 && (p.type === 'office' || p.type === 'civic') && archetype % 2 === 0);
  const pattern = serviceBays ? (tower ? 6 : 5) : masonry ? [1, 4, 2, 0, 3, 2][archetype] : 0;
  const pitches = p.type === 'office' ? [1.65, 1.95, 2.35, 2.7]
    : masonry ? [2.35, 2.7, 3.05, 3.55] : [2.1, 2.55, 3.2, 3.8];
  return {
    variant, surface, archetype, pattern,
    bay: pitches[hash(`${p.id}:bay`) % pitches.length],
    color: scheme.colors[finish],
    windowLighting: hash(`${p.id}:window-lighting`) % 5 < 2 ? 'lit' : 'dark',
    windowSeed: hash(`${p.id}:window-pattern`) & 0xffffff,
    trim: trims[hash(`${p.id}:trim`) % trims.length],
    accent: accents[hash(`${p.id}:accent`) % accents.length],
    mirror: hash(`${p.id}:hand`) % 2 ? 1 : -1,
    roofKind: hash(`${p.id}:roof`) % 6,
    podiumStyle: hash(`${p.id}:podium`) % 4,
    crownStyle: hash(`${p.id}:crown`) % 4,
  };
}

// Each main volume includes a flush, half-metre roof slab. Rendered walls, stepped
// terraces, climbing targets and landing support all use this same recipe.
export function buildingVolumes(p, design = buildingDesign(p)) {
  if (p.footprint && p.footprint !== 'rectangle') return radialBuildingVolumes(p, design);
  const { w, d, h, type } = p, { variant: v, mirror: m = 1, archetype = 0 } = design, sub = archetype % 2, volumes = [];
  const volume = (x, z, sw, sd, bottom, top, mat = 'facade', tint) => {
    volumes.push({ x: x * w, z: z * d, w: w * sw, d: d * sd, y: (bottom + top) / 2, h: top - bottom, mat, tint, cap: true });
  };
  // A tower split on a short building can cut through a door, its canopy
  // or the tenant sign. Keep one continuous facade on those low-rise lots.
  const tier = (x, z, sw, sd, bottom, top) => {
    if (bottom && volumes[0].h === h) return;
    const minPodium = type === 'market' ? 8.8 : type === 'terrace' || type === 'apartment' ? 6.55 : 7.8;
    volume(x, z, sw, sd, bottom * h, !bottom && top * h < minPodium ? h : top * h);
  };
  const roof = (x, z, sw, sd, height, mat = 'stone', tint = design.trim, bottom) => {
    bottom ??= Math.max(...volumes.filter(part => part.cap && Math.abs(part.x - x * w) <= part.w / 2 && Math.abs(part.z - z * d) <= part.d / 2)
      .map(part => part.y + part.h / 2 + .5));
    volumes.push({ x: x * w, z: z * d, w: w * sw, d: d * sd, y: bottom + height / 2, h: height, mat, tint, cap: false });
  };
  if (type === 'office') {
    if (v === 0) {
      if (sub === 0) {
        tier(0, 0, 1, 1, 0, .52); tier(.07 * m, -.07, .8, .8, .52, .83); tier(.07 * m, -.07, .55, .58, .83, 1);
      } else {
        tier(0, 0, 1, 1, 0, .28); tier(-.12 * m, -.08, .72, .78, .28, .86); tier(-.12 * m, -.08, .48, .54, .86, 1);
      }
    } else if (v === 1) {
      if (sub === 0) {
        tier(0, 0, 1, 1, 0, .24); tier(-.25 * m, 0, .5, 1, .24, 1); tier(.27 * m, -.09, .46, .82, .24, .78);
      } else {
        tier(0, 0, 1, 1, 0, .36); tier(-.18 * m, -.06, .62, .84, .36, .74); tier(-.21 * m, -.10, .42, .62, .74, 1);
      }
    } else if (v === 2) {
      if (h >= 72 && archetype === 2) {
        // A stepped lantern over a square shaft. Leave a walkable ledge
        // on each side of the two upper floors.
        tier(0, 0, 1, 1, 0, .76); tier(0, 0, .74, .74, .76, .91); tier(0, 0, .48, .48, .91, 1);
      } else if (sub === 0) {
        tier(0, 0, 1, 1, 0, .9); tier(0, -.12, .72, .7, .9, 1);
      } else {
        tier(0, 0, 1, 1, 0, .72); tier(0, -.06, .82, .82, .72, .90); tier(0, -.08, .58, .60, .90, 1);
      }
    } else {
      if (sub === 0) {
        tier(0, 0, 1, 1, 0, .4); tier(.13 * m, -.1, .74, .8, .4, 1);
      } else {
        tier(0, 0, 1, 1, 0, .56); tier(.10 * m, -.09, .76, .76, .56, .88); tier(.16 * m, -.12, .52, .54, .88, 1);
      }
    }
    const topCap = volumes.filter(part => part.cap).sort((a, b) => (b.y + b.h / 2) - (a.y + a.h / 2))[0];
    const cx = topCap.x / w, cz = topCap.z / d;
    roof(cx, cz - .04, Math.min(.22, topCap.w / w * .38), Math.min(.26, topCap.d / d * .38), 3.2, 'glass', 0xaac8ca);
    if (v === 0 || v === 3) roof(cx, cz - .04, .025, .025, h * .07 + 4, 'stone', 0x91a7ac, h + 3.7);
  } else if (type === 'apartment') {
    if (v === 0) {
      if (sub === 0) {
        tier(0, 0, 1, 1, 0, .62); tier(.07 * m, -.12, .84, .76, .62, 1);
      } else {
        tier(0, 0, 1, 1, 0, .46); tier(-.08 * m, -.10, .80, .76, .46, .82); tier(-.08 * m, -.14, .60, .58, .82, 1);
      }
    } else if (v === 1) {
      tier(0, 0, 1, 1, 0, .3);
      if (h >= 68 && sub) {
        tier(-.24 * m, -.065, .52, .87, .3, .86);
        tier(-.29 * m, -.15, .4, .68, .86, 1);
        tier(.29 * m, .12, .42, .76, .3, .67);
      } else {
        tier(-.27 * m, 0, .46, 1, .3, 1);
        tier(.27 * m, -.06, .46, .88, .3, .82);
      }
    } else if (v === 2) {
      if (h >= 68 && archetype === 4) {
        // A slim end tower leaves a broad roof garden on the podium.
        tier(0, 0, 1, 1, 0, .36); tier(.19 * m, -.09, .58, .78, .36, 1);
      } else if (sub === 0 || h < 22) tier(0, 0, 1, 1, 0, 1);
      else { tier(0, 0, 1, 1, 0, .84); tier(.07 * m, -.08, .72, .72, .84, 1); }
    } else {
      tier(0, 0, 1, 1, 0, .48); tier(0, -.14, .94, .72, .48, .77); tier(0, -.275, .84, .45, .77, 1);
    }
    const topCap = volumes.filter(part => part.cap).sort((a, b) => (b.y + b.h / 2) - (a.y + a.h / 2))[0];
    roof(topCap.x / w, topCap.z / d - .05 * (topCap.d / d), Math.min(.22, topCap.w / w * .34), Math.min(.20, topCap.d / d * .34), 3.0, 'stone', 0x82948c);
  } else if (type === 'civic') {
    if (v === 0) { tier(0, 0, 1, 1, 0, .65); tier(0, 0, .58, .76, .65, 1); }
    else if (v === 1) { tier(0, 0, 1, 1, 0, .8); tier(0, -.04, .36, .86, .8, 1); }
    else if (v === 2) {
      if (sub === 0 || h < 22) tier(0, 0, 1, 1, 0, 1);
      else { tier(0, 0, 1, 1, 0, .74); tier(0, 0, .76, .76, .74, 1); }
    } else { tier(0, 0, 1, 1, 0, .62); tier(-.28, 0, .44, .82, .62, 1); tier(.28, 0, .44, .82, .62, .88); }
    roof(v === 3 ? -.28 : 0, 0, .2, .24, 2.8, 'glass', 0xc0cabc);
  } else if (type === 'terrace') {
    tier(0, 0, 1, 1, 0, .82);
    for (let i = -1; i <= 1; i++) tier(i / 3, 0, 1 / 3, 1, .82, 1 - ((i + v + 4) % 3) * .055);
    for (const side of [-1, 1]) roof(side * .32, -.29, .055, .08, 2 + v * .3, 'stone', 0x977966);
  } else if (type === 'market') {
    tier(0, 0, 1, 1, 0, v % 2 ? 1 : .74);
    if (v === 0) tier(0, -.1, .72, .55, .74, 1);
    if (v === 2) { tier(-.23, -.1, .38, .6, .74, 1); tier(.23, -.1, .38, .6, .74, .92); }
    roof(-.29, -.25, .16, .2, 1.3, 'stone', 0x78888b);
    if (v === 3) roof(.28, -.26, .15, .2, 2.8, 'stone', 0xaaa184);
  } else {
    volume(0, 0, 1, 1, 0, h, 'industrial');
    if (v === 0) {
      for (const side of [-1, 0, 1]) roof(side * .27, -.06, .17, .7, 1.5 + (side + 1) * .45, 'glass', 0x8caeb2);
    } else if (v === 2) {
      for (const side of [-1, 0, 1]) roof(0, side * .27, .7, .17, 1.5 + (side + 1) * .45, 'glass', 0x8caeb2);
    } else roof(0, -.1, .72, .28, 2.7, 'industrial', design.color);
    if (type === 'factory') {
      const flues = [1, 2, 2, 3][design.roofKind % 4] ?? 2;
      for (let i = 0; i < flues; i++) {
        const side = i % 2 ? -m : m, height = (flues === 1 ? 15 : 8) + v * 1.9 - i * 1.1;
        roof(side * .42, i === 2 ? -.16 : -.32, .065, .065, height, 'metal', design.trim);
        Object.assign(volumes.at(-1), { shape: 'circle', stack: true });
      }
    } else if (v === 3) roof(.31, -.31, .16, .19, 4, 'stone', 0xb5a58b);
  }
  if (['apartment', 'terrace', 'market'].includes(type)) {
    const body = volumes.filter(part => part.cap).sort((a, b) => b.y + b.h / 2 - a.y - a.h / 2)[0];
    const top = body.y + body.h / 2 + .5;
    for (const side of [-1, 1]) volumes.push({ x: body.x + side * body.w * .32, z: body.z + body.d * .14,
      y: top + .35, w: body.w * .15, h: .7, d: body.d * .22, mat: 'stone', tint: v % 2 ? 0x66846b : 0x858e7e, cap: false, planter: true });
    if (v % 2 === 0) volumes.push({ x: body.x, z: body.z + body.d * .2, y: top + .16,
      w: body.w * .35, h: .32, d: body.d * .29, mat: 'glass', tint: 0x567f96, cap: false });
  }
  // Intermediate setback sky-terrace planters on stepped towers (where lower podium projects >= 1.8m ahead of upper shaft)
  if (['office', 'apartment', 'civic'].includes(type) && volumes.length >= 2) {
    const baseVol = volumes[0], upper = volumes.filter((part, idx) => idx > 0 && part.cap);
    if (upper.length > 0) {
      const baseTop = baseVol.y + baseVol.h / 2 + .5;
      const upperFront = Math.max(...upper.map(u => u.z + u.d / 2));
      const shelfDepth = (baseVol.z + baseVol.d / 2) - upperFront;
      if (shelfDepth >= 2.0 && baseVol.w >= 10) {
        const pz = upperFront + shelfDepth * .52, pd = Math.min(1.3, shelfDepth * .48);
        for (const side of [-1, 1]) {
          const px = baseVol.x + side * baseVol.w * .30, pw = Math.min(3.2, baseVol.w * .24);
          volumes.push({ x: px, z: pz, y: baseTop + .32, w: pw, h: .64, d: pd,
            mat: 'stone', tint: 0x7b8579, cap: false, planter: true });
        }
      }
    }
  }
  return volumes;
}

function radialBuildingVolumes(p, design) {
  const { w, d, h, type } = p, { variant: v, trim = 0x444444, archetype = 0 } = design, sub = archetype % 2, volumes = [], shape = footprintShape(p.footprint);
  const industrial = type === 'factory' || type === 'warehouse';
  const minPodium = type === 'market' ? 8.8 : type === 'terrace' || type === 'apartment' ? 6.55 : 7.8;
  const tier = (scale, bottom, top) => {
    if (bottom && volumes[0].h === h) return;
    const y0 = bottom * h;
    const y1 = !bottom && top * h < minPodium ? h : top * h;
    if (y1 - y0 < 1.5) return;
    // Shift successive floors towards the same side. The offset stays
    // inside the inradius of the supporting hexagon or circular ledge.
    const shift = [0, .32, .18, .35, .28, 0][archetype] * (1 - scale);
    const x = w * shift * (design.mirror ?? 1) * .8, z = -d * shift * .6;
    volumes.push({ x, z, w: w * scale, d: d * scale,
      y: (y0 + y1) / 2, h: y1 - y0, mat: industrial ? 'industrial' : 'facade', shape, cap: true });
  };
  if (h < 15 || industrial) tier(1, 0, 1);
  else if (h < 22) {
    // Mid-rise radial blocks (e.g. Ember Heights, Shadowmarket) get varied recessed top penthouses instead of flat identical drums
    if (v === 0 || v === 3) { tier(1, 0, .74); tier(.74, .74, 1); }
    else if (v === 1 && sub === 1) { tier(1, 0, .80); tier(.64, .80, 1); }
    else tier(1, 0, 1);
  } else if (v === 0) {
    if (sub === 0) { tier(1, 0, .58); tier(.78, .58, .86); tier(.58, .86, 1); }
    else { const pTop = Math.max(.34, (minPodium + .2) / h); tier(1, 0, pTop); tier(.84, pTop, .78); tier(.62, .78, 1); }
  } else if (v === 1) {
    if (sub === 0) { tier(1, 0, .9); tier(.72, .9, 1); }
    else { tier(1, 0, .78); tier(.80, .78, .92); tier(.56, .92, 1); }
  } else if (v === 2) {
    if (h >= 72 && archetype === 2) { tier(1, 0, .76); tier(.74, .76, .91); tier(.48, .91, 1); }
    else if (h >= 68 && archetype === 4) { tier(1, 0, .36); tier(.65, .36, 1); }
    else if (sub === 1 && h >= 46) { tier(1, 0, .86); tier(.64, .86, 1); }
    else tier(1, 0, 1);
  } else {
    if (sub === 0) { tier(1, 0, .42); tier(.86, .42, .76); tier(.64, .76, 1); }
    else { tier(1, 0, .52); tier(.76, .52, 1); }
  }
  const top = volumes.at(-1), roofY = h + .5;
  const roof = (x, z, sw, sd, height, mat = 'stone', tint = trim, form = 'box', bottom = roofY) =>
    volumes.push({ x: top.x + x * top.w, z: top.z + z * top.d, w: sw * top.w, d: sd * top.d,
      y: bottom + height / 2, h: height, mat, tint, shape: form, cap: false });
  if (industrial) {
    roof(0, 0, .45, .45, 2, 'glass', 0x8caeb2, shape);
    if (type === 'factory') for (const side of [-1, 1]) {
      roof(side * .27, -.18, .085, .085, 7 + v * 2 + side, 'metal', trim, 'circle');
      volumes.at(-1).stack = true;
    }
    else roof(.25, -.2, .15, .15, 2 + v * .5, 'stone', trim, shape);
  } else {
    const lantern = type === 'office' || type === 'civic', height = type === 'market' ? 1.5 : 3.2;
    roof(0, -.1, .24 + v * .025, .24 + v * .025, height, lantern ? 'glass' : 'stone', lantern ? 0xaac8ca : trim, shape);
    if (type === 'office' && (v === 0 || v === 3)) roof(0, -.1, .028, .028, h * .05 + 3, 'stone', 0x91a7ac, shape, roofY + height);
    if (['apartment', 'terrace', 'market'].includes(type)) {
      for (const side of [-1, 1]) { roof(side * .26, .1, .15, .17, .7, 'stone', 0x66846b); volumes.at(-1).planter = true; }
      if (v % 2 === 0) roof(0, .24, .3, .17, .32, 'glass', 0x567f96);
    }
  }
  return volumes;
}

export function buildingVolumeColliders(p, volumes = buildingVolumes(p)) {
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), base = p.y ?? 0;
  return volumes.map((part, i) => orientedPrism(p.x + part.x * c + part.z * s, p.z - part.x * s + part.z * c,
    part.w, part.d, p.yaw, base + part.y + part.h / 2 + (part.cap ? .5 : 0),
    i === 0 ? p.ground ?? base : base + part.y - part.h / 2,
    part.shape === 'circle' || part.shape === 'hexagon' ? part.shape : 'rectangle',
    { id: `building:${p.id}${i ? `:volume:${i}` : ''}`, climbable: part.h > 2, ...(i ? {} : { buildingId: p.id }) }));
}

export function buildingEntrances(p, design = buildingDesign(p)) {
  const { w, d, type } = p, { variant: v } = design, freight = type === 'warehouse' || type === 'factory';
  const opening = (kind, glass) => kind === 'roller'
    ? { width: Math.min(4, glass * .9), height: 4.2 } : { width: Math.min(2, Math.max(1.2, glass * .6)), height: 2.5 };
  if (p.footprint && p.footprint !== 'rectangle') {
    const front = footprintFrontage(p), kind = freight ? 'roller' : 'door', glass = front.width * .66;
    const face = polygonFaces(footprintVertices(p.footprint, w, d)).reduce((best, f) => f.nz > best.nz ? f : best);
    const size = opening(kind, glass);
    return [{ id: 'main', kind, x: face.x, z: face.z, nx: face.nx, nz: face.nz, glass, ...size, width: Math.min(size.width, face.width - .1) }];
  }
  const front = d / 2, at = (id, kind, x, glass) => ({ id, kind, x, z: front, nx: 0, nz: 1, glass, ...opening(kind, glass) });
  if (type === 'market') {
    const count = v % 2 ? 4 : 3, bay = w / count;
    return Array.from({ length: count }, (_, i) => at(`bay-${i}`, 'door', -w / 2 + bay * (i + .5), bay * .83));
  }
  if (freight) {
    const count = v % 2 ? 2 : 3, bay = w * .8 / count;
    return Array.from({ length: count }, (_, i) => at(`bay-${i}`, 'roller', (i - (count - 1) / 2) * bay, bay * .76));
  }
  const entrances = [at('main', 'door', type === 'office' ? design.mirror * w * .18 : 0, w * (type === 'civic' ? .45 : .27))];
  if (type === 'terrace') for (const side of [-1, 1]) entrances.push(at(side < 0 ? 'west' : 'east', 'door', side * w / 3, w * .14));
  return entrances;
}

// Fit the entire assembly (including glass and lights) once. The original
// layout can put a lift shaft through a helipad or a skylight in a pergola.
// Try the nearest free space alongside existing fixtures before reducing size.
function fitRoofFixture(cap, faces, occupied, x, z, w, d, yaw) {
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  for (const scale of [1, .85, .7, .55, .4]) {
    const rx = (c * w + s * d) * scale / 2, rz = (s * w + c * d) * scale / 2;
    const xs = [x, cap.x], zs = [z, cap.z];
    for (const v of occupied) {
      xs.push(v.x - v.w / 2 - rx - .08, v.x + v.w / 2 + rx + .08);
      zs.push(v.z - v.d / 2 - rz - .08, v.z + v.d / 2 + rz + .08);
    }
    let best, distance = Infinity;
    for (const px of xs) for (const pz of zs) {
      const cost = (px - x) ** 2 + (pz - z) ** 2;
      if (cost >= distance || Math.abs(px - cap.x) + rx > cap.w / 2 - .04 ||
          Math.abs(pz - cap.z) + rz > cap.d / 2 - .04) continue;
      if (occupied.some(v => Math.abs(px - v.x) < v.w / 2 + rx + .04 && Math.abs(pz - v.z) < v.d / 2 + rz + .04)) continue;
      if (faces.some(f => (px - cap.x - f.x) * f.nx + (pz - cap.z - f.z) * f.nz +
          rx * Math.abs(f.nx) + rz * Math.abs(f.nz) > -.04)) continue;
      best = { x: px, z: pz, w: rx * 2, d: rz * 2, scale };
      distance = cost;
    }
    if (best) return best;
  }
}

function addRooftopCrown(add, volumes, design, type, h, frontYaw = 0) {
  const cap = volumes.filter(v => v.cap).sort((a, b) => (b.y + b.h / 2) - (a.y + a.h / 2))[0];
  if (!cap || Math.min(cap.w, cap.d) < 5.5) return;
  const { roofKind, trim, accent, color, mirror } = design;
  const rx = cap.x - cap.w * .18 * mirror, rz = cap.z + cap.d * .08, ry = cap.y + cap.h / 2 + .5;
  const span = Math.min(cap.w, cap.d), size = Math.min(5.2, span * .36);
  const rot = frontYaw + design.variant * Math.PI / 2;
  const faces = cap.shape ? polygonFaces(footprintVertices(cap.shape, cap.w, cap.d)) : [];
  const occupied = volumes.filter(v => v.y + v.h / 2 > ry + .01);
  if (type === 'terrace' && !cap.shape) occupied.push({ x: cap.x, z: cap.z + cap.d / 2 - .12, w: cap.w, d: .28 });
  const place = (w, height, d, layers, x = rx, z = rz, yaw = rot, foot = .49) => {
    const site = fitRoofFixture(cap, faces, occupied, x, z, w, d, yaw);
    if (!site) return;
    occupied.push(site);
    for (const [shape, mat, tint] of layers) {
      add(mat, site.x, ry + foot * height, site.z, w * site.scale, height, d * site.scale, tint, false, shape, yaw);
    }
  };
  const hvac = tint => place(size, 2.3, size, [['roofHvacBody', 'metal', trim], ['roofHvacAccent', 'stone', tint]]);
  if (type === 'factory' || type === 'warehouse') {
    if (roofKind % 2) hvac(color);
    else place(size, 2.8, size * .85, [['roofCoolingBody', 'stone', color], ['roofCoolingAccent', 'metal', trim]]);
    return;
  }
  const pick = (type === 'office' || type === 'civic') ? roofKind % 4
    : (type === 'apartment' || type === 'terrace') ? (roofKind % 3) + 3 : roofKind % 6;
  if (pick === 0) {
    place(size * .8, Math.min(9.5, Math.max(4.5, h * .08 + 3.2)), size * .8,
      [['roofSpireBody', 'metal', trim], ['roofSpireGlow', 'glow', accent]]);
  } else if (pick === 1 && h >= 36 && span >= 9.5) {
    const side = Math.min(7.2, span * .44);
    place(side, 2, side, [['roofHelipadFrame', 'metal', trim], ['roofHelipadGlow', 'glow', accent]], cap.x, cap.z, rot, .48);
  } else if (pick === 1 || pick === 2) {
    hvac(0x9aa4a8);
  } else if (pick === 3 || pick === 5) {
    place(Math.min(6, cap.w * .42), 2.9, Math.min(5.2, cap.d * .38),
      [['roofPenthouseFrame', 'metal', trim], ['roofPenthouseGlass', 'glass', 0x7ba4b5], ['roofPenthouseGlow', 'glow', accent]]);
  } else {
    place(Math.min(5.4, cap.w * .38), 2.8, Math.min(4.8, cap.d * .34),
      [['roofPergolaFrame', 'metal', trim], ['roofPergolaAccent', 'stone', color]]);
  }
  if (h >= 24 && (pick === 2 || pick === 4) && (type === 'office' || type === 'market' || design.archetype === 4)) {
    const bw = Math.min(6.8, cap.w * .4);
    place(bw, Math.min(3.4, bw * .52), 1.3, [['roofBillboardFrame', 'metal', trim], ['roofBillboardGlow', 'glow', accent]],
      cap.x + cap.w * .16 * mirror, cap.z + cap.d * .22, frontYaw, .5);
  }
}

// A sign must clear the standing space above the balcony as well as its
// floor and railing. Both the sign and the balconies are in building space.
export function blocksBalcony(parts, sign) {
  return parts.some(b => {
    if (b.shape !== 'balconySlab' || sign.y - sign.h / 2 > b.y + 1.5 || sign.y + sign.h / 2 < b.y - b.h / 2) return false;
    const { x, z } = boxCoordinates(sign.x, sign.z, b);
    const c = Math.abs(Math.cos(sign.yaw - b.yaw)), s = Math.abs(Math.sin(sign.yaw - b.yaw));
    return Math.abs(x) * 2 < b.w + c * sign.w + s * sign.d && Math.abs(z) * 2 < b.d + s * sign.w + c * sign.d;
  });
}

function addStorefrontPortal(add, x, y, z, width, height, depth, yaw, trim, accent, canopyKind) {
  add('metal', x, y, z, width, height, depth, trim, false, 'storefrontFrame', yaw);
  add('glass', x, y, z, width, height, depth, 0xadc9d0, false, 'storefrontGlass', yaw);
  add('glow', x, y, z, width, height, depth, accent, false, 'storefrontGlow', yaw);
  const nx = Math.sin(yaw), nz = Math.cos(yaw);
  if (canopyKind === 0 || canopyKind === 1) {
    add('metal', x + nx * .62, y + height * .5 + .22, z + nz * .62, width * 1.15, .58, 1.35, trim, true, 'canopyModernFrame', yaw);
    add('glass', x + nx * .62, y + height * .5 + .22, z + nz * .62, width * 1.15, .58, 1.35, 0x6ea0b2, true, 'canopyModernGlass', yaw);
  } else {
    add('stone', x + nx * .56, y + height * .5 + .14, z + nz * .56, width * 1.08, .52, 1.15, accent, true, 'canopyAwning', yaw);
  }
}

// All decoration is batched with the existing city materials. Larger features
// survive distant LOD. Fine storefronts, balconies and fins stream in nearby.
export function buildingDetails(p, design = buildingDesign(p), volumes = buildingVolumes(p, design)) {
  if (p.footprint && p.footprint !== 'rectangle') return radialBuildingDetails(p, design, volumes);
  const parts = [], { w, d, h, type } = p;
  const { variant: v, trim, accent, archetype = 0, podiumStyle = 0 } = design;
  const add = (mat, x, y, z, sw, sh, sd, tint, detail = true, shape = 'box', yaw = 0) =>
    parts.push({ mat, x, y, z, w: sw, h: sh, d: sd, tint, detail, shape, yaw });

  const front = d / 2, freight = type === 'warehouse' || type === 'factory';
  const entryX = type === 'office' ? design.mirror * w * .18 : 0;
  const stoneTrim = trimFor(design);
  const metalFacade = design.surface === 0 || design.surface === 4 || design.surface === 6;

  // Keep the street portal below the tenant sign.
  if (!freight && type !== 'market') {
    const gw = w * (type === 'civic' ? .46 : .30);
    addStorefrontPortal(add, entryX, 1.70, front + .18, gw, 3.40, .44, 0, trim, accent, podiumStyle % 3);
    for (const sx of [-1, 1]) {
      add(metalFacade ? 'metal' : 'stone', sx * (w * .46), 1.82, front + .10, .58, 3.64, .34,
        metalFacade ? trim : stoneTrim, false, 'facadePilaster', 0);
    }
    add(metalFacade ? 'metal' : 'stone', 0, 3.68, front + .10, w + .20, .24, .34,
      metalFacade ? trim : stoneTrim, false, 'box', 0);
  }

  addElevations(parts, p, design, volumes);

  // Fit the bracket to the street wall, below any setback.
  if (h >= 16 && !freight && (archetype % 2 === 0 || type === 'market' || type === 'office')) {
    const signH = Math.min(6.4, Math.max(3.6, h * .14));
    const signY = Math.min(volumes[0].h - signH / 2 - .55, 11.4 + signH / 2 + v * 1.4);
    const sideX = [.44, .15, 0].map(f => design.mirror * w * f).find(x =>
      !blocksBalcony(parts, { x, y: signY, z: front + .5, w: .42, h: signH, d: 1.25, yaw: 0 }));
    if (sideX !== undefined && signY - signH / 2 > 10.2) {
      add('metal', sideX, signY, front + .50, .42, signH, 1.25, trim, false, 'bladeSignBracket', 0);
      add('glow', sideX, signY, front + .50, .42, signH, 1.25, accent, false, 'bladeSignGlow', 0);
    }
  }

  addRooftopCrown(add, volumes, design, type, h, 0);

  if (type === 'terrace') {
    for (let i = -1; i <= 1; i++) {
      const x = i * w / 3;
      add('stone', x + w / 6 - .15, h * .43, front + .08, .34, h * .86, .28, stoneTrim, false, 'facadePilaster', 0);
      add('stone', x, 3.55, front + .48, w * .27, .36, 1.1, i === 0 ? accent : trim, true, 'canopyAwning', 0);
      if (i) addStorefrontPortal(add, x, 1.65, front + .12, w * .22, 3.2, .32, 0, trim, accent, 2);
      const top = h * (1 - ((i + v + 4) % 3) * .055) + .5;
      add('stone', x, top + .23, front - .12, w / 3, .46, .28, stoneTrim, false, 'box', 0);
      parts.at(-1).solid = 'parapet';
    }
  } else if (type === 'market') {
    const count = v % 2 ? 4 : 3, bay = w / count;
    for (let i = 0; i < count; i++) {
      const x = -w / 2 + bay * (i + .5);
      addStorefrontPortal(add, x, 1.68, front + .14, bay * .82, 3.35, .36, 0, trim, accent, (i + v) % 3);
    }
  } else if (freight) {
    const count = v % 2 ? 2 : 3, bay = w * .8 / count;
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * bay;
      add('stone', x, 2.55, front + .08, bay * .76, 4.9, .14, trim);
      for (let y = .7; y < 5; y += .7) add('stone', x, y, front + .17, bay * .73, .06, .07, 0x93a19f);
      add('stone', x, 5.04, front + .18, bay * .82, .16, .26, accent);
    }
  }
  return parts;
}

function radialBuildingDetails(p, design, volumes) {
  const parts = [], { trim, accent, podiumStyle = 0 } = design, { type, h } = p;
  const add = (mat, x, y, z, w, h, d, tint, detail = true, shape = 'box', yaw = 0) =>
    parts.push({ mat, x, y, z, w, h, d, tint, detail, shape, yaw });

  const front = footprintFrontage(p), yaw = Math.atan2(front.nx, front.nz), width = front.width;
  const freight = type === 'warehouse' || type === 'factory';
  // Sculpted ground-floor portal at main street-facing polygon face
  if (!freight) {
    addStorefrontPortal(add, front.x + front.nx * .14, 1.68, front.z + front.nz * .14,
      width * .68, 3.36, .38, yaw, trim, accent, podiumStyle % 3);
  } else {
    add('stone', front.x + front.nx * .1, 2.4, front.z + front.nz * .1, width * .66, 4.7, .18, trim, true, 'box', yaw);
    add('metal', front.x + front.nx * .45, 5.0, front.z + front.nz * .45, width * .84, .22, 1.3, trim, true, 'box', yaw);
    parts.at(-1).solid = 'loading-canopy';
  }

  addElevations(parts, p, design, volumes);

  // Projecting vertical cyberpunk neon blade sign on side face of radial tower
  if (h >= 18 && !freight) {
    const signH = Math.min(5.8, Math.max(3.6, h * .12));
    const signY = Math.min(volumes[0].h - signH / 2 - .55, 11.4 + signH / 2);
    const faces = polygonFaces(footprintVertices(p.footprint, p.w, p.d));
    const sideFace = faces.slice(1).find(f => !blocksBalcony(parts, { x: f.x + f.nx * .48, y: signY,
      z: f.z + f.nz * .48, w: .40, h: signH, d: 1.2, yaw: Math.atan2(f.nx, f.nz) }));
    if (sideFace && signY - signH / 2 > 10.2) {
      const syaw = Math.atan2(sideFace.nx, sideFace.nz);
      add('metal', sideFace.x + sideFace.nx * .48, signY, sideFace.z + sideFace.nz * .48,
        .40, signH, 1.2, trim, false, 'bladeSignBracket', syaw);
      add('glow', sideFace.x + sideFace.nx * .48, signY, sideFace.z + sideFace.nz * .48,
        .40, signH, 1.2, accent, false, 'bladeSignGlow', syaw);
    }
  }

  addRooftopCrown(add, volumes, design, type, h, yaw);
  return parts;
}
