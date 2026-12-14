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
const schemes = {
  office: { surfaces: [0, 6, 3, 4], colors: [0x6f9399, 0x8fa2b2, 0x5c7785, 0xa8a496] },
  apartment: { surfaces: [2, 7, 1, 5], colors: [0xb48c78, 0xb8c0b4, 0x9aaeb8, 0xc8b496] },
  terrace: { surfaces: [2, 5, 1, 7], colors: [0xbe856f, 0xd9c6a3, 0x8aa89a, 0xc49c7a] },
  civic: { surfaces: [1, 6, 4, 3], colors: [0xd5ccb2, 0x93a8a4, 0xb4beb8, 0xb6a895] },
  market: { surfaces: [7, 2, 5, 6], colors: [0xb89380, 0x8b9aa8, 0x94ab96, 0xc2b18e] },
  warehouse: { surfaces: [0, 0, 0, 0], colors: [0x829ba2, 0xac927a, 0x99a993, 0x8895a8] },
  factory: { surfaces: [0, 0, 0, 0], colors: [0xa08874, 0x7c9691, 0x9ea098, 0x928a9c] },
};

const accents = [0x46e6d8, 0xf29f52, 0x6ba8ff, 0xe86ca8, 0x8ce86b, 0xff5a6e];

// Independent seeded choices keep a roof shape from dictating paint or accents.
// A streamed-out building always comes back with the same identity.
export function buildingDesign(p) {
  const scheme = schemes[p.type] ?? schemes.apartment;
  const variant = hash(`${p.id}:massing`) % 4;
  const finish = hash(`${p.id}:finish`) % 4;
  const surfacePick = hash(`${p.id}:surface`) % 4;
  return {
    variant,
    surface: scheme.surfaces[(variant + surfacePick) % 4],
    color: scheme.colors[finish],
    windowLighting: hash(`${p.id}:window-lighting`) % 5 < 2 ? 'lit' : 'dark',
    windowSeed: hash(`${p.id}:window-pattern`) & 0xffffff,
    trim: [0x3b505b, 0x626764, 0x4b5b6b, 0x415a54][finish],
    accent: accents[hash(`${p.id}:accent`) % accents.length],
    mirror: hash(`${p.id}:hand`) % 2 ? 1 : -1,
    archetype: hash(`${p.id}:archetype`) % 6,
    roofKind: hash(`${p.id}:roof`) % 6,
    podiumStyle: hash(`${p.id}:podium`) % 4,
  };
}

// Each main volume includes a flush, half-metre roof slab. Rendered walls, stepped
// terraces, climbing targets and landing support all use this same recipe.
export function buildingVolumes(p, design = buildingDesign(p)) {
  if (p.footprint && p.footprint !== 'rectangle') return radialBuildingVolumes(p, design);
  const { w, d, h, type } = p, { variant: v, mirror: m } = design, volumes = [];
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
      tier(0, 0, 1, 1, 0, .52); tier(.07 * m, -.07, .8, .8, .52, .83); tier(.07 * m, -.07, .55, .58, .83, 1);
    } else if (v === 1) {
      tier(0, 0, 1, 1, 0, .24); tier(-.25 * m, 0, .5, 1, .24, 1); tier(.27 * m, -.09, .46, .82, .24, .78);
    } else if (v === 2) {
      tier(0, 0, 1, 1, 0, .9); tier(0, -.12, .72, .7, .9, 1);
    } else {
      tier(0, 0, 1, 1, 0, .4); tier(.13 * m, -.1, .74, .8, .4, 1);
    }
    roof(v === 1 ? -.25 * m : .05 * m, -.08, .2, .26, 3.2, 'glass', 0xaac8ca);
    if (v === 0 || v === 3) roof(.05 * m, -.08, .025, .025, h * .07 + 4, 'stone', 0x91a7ac, h + 3.7);
  } else if (type === 'apartment') {
    if (v === 0) {
      tier(0, 0, 1, 1, 0, .62); tier(.07 * m, -.12, .84, .76, .62, 1);
    } else if (v === 1) {
      tier(0, 0, 1, 1, 0, .3); tier(-.27 * m, 0, .46, 1, .3, 1); tier(.27 * m, -.06, .46, .88, .3, .82);
    } else if (v === 2) tier(0, 0, 1, 1, 0, 1);
    else {
      tier(0, 0, 1, 1, 0, .48); tier(0, -.14, .94, .72, .48, .77); tier(0, -.275, .84, .45, .77, 1);
    }
    roof(v === 1 ? -.27 * m : 0, v === 3 ? -.28 : -.18, .22, .2, 3.2, 'stone', 0x82948c);
  } else if (type === 'civic') {
    if (v === 0) { tier(0, 0, 1, 1, 0, .65); tier(0, 0, .58, .76, .65, 1); }
    else if (v === 1) { tier(0, 0, 1, 1, 0, .8); tier(0, -.04, .36, .86, .8, 1); }
    else if (v === 2) tier(0, 0, 1, 1, 0, 1);
    else { tier(0, 0, 1, 1, 0, .62); tier(-.28, 0, .44, .82, .62, 1); tier(.28, 0, .44, .82, .62, .88); }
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
    if (type === 'factory') for (const side of [-1, 1]) {
      roof(side * .42, -.32, .075, .085, 7 + v * 2, 'stone', 0x9e8371);
    }
    else if (v === 3) roof(.31, -.31, .16, .19, 4, 'stone', 0xb5a58b);
  }
  if (['apartment', 'terrace', 'market'].includes(type)) {
    const body = volumes.filter(part => part.cap).sort((a, b) => b.y + b.h / 2 - a.y - a.h / 2)[0];
    const top = body.y + body.h / 2 + .5;
    for (const side of [-1, 1]) volumes.push({ x: body.x + side * body.w * .32, z: body.z + body.d * .14,
      y: top + .35, w: body.w * .15, h: .7, d: body.d * .22, mat: 'stone', tint: v % 2 ? 0x66846b : 0x858e7e, cap: false, planter: true });
    if (v % 2 === 0) volumes.push({ x: body.x, z: body.z + body.d * .2, y: top + .16,
      w: body.w * .35, h: .32, d: body.d * .29, mat: 'glass', tint: 0x567f96, cap: false });
  }
  return volumes;
}

function radialBuildingVolumes(p, design) {
  const { w, d, h, type } = p, { variant: v, trim = 0x444444 } = design, volumes = [], shape = footprintShape(p.footprint);
  const industrial = type === 'factory' || type === 'warehouse';
  const tier = (scale, bottom, top) => volumes.push({ x: 0, z: 0, w: w * scale, d: d * scale,
    y: h * (bottom + top) / 2, h: h * (top - bottom), mat: industrial ? 'industrial' : 'facade', shape, cap: true });
  if (h < 22 || industrial || v === 2) tier(1, 0, 1);
  else if (v === 0) { tier(1, 0, .58); tier(.78, .58, .86); tier(.58, .86, 1); }
  else if (v === 1) { tier(1, 0, .9); tier(.72, .9, 1); }
  else { tier(1, 0, .42); tier(.86, .42, .76); tier(.64, .76, 1); }
  const top = volumes.at(-1), roofY = h + .5;
  const roof = (x, z, sw, sd, height, mat = 'stone', tint = trim, form = 'box', bottom = roofY) =>
    volumes.push({ x: x * top.w, z: z * top.d, w: sw * top.w, d: sd * top.d,
      y: bottom + height / 2, h: height, mat, tint, shape: form, cap: false });
  if (industrial) {
    roof(0, 0, .45, .45, 2, 'glass', 0x8caeb2, shape);
    if (type === 'factory') for (const side of [-1, 1]) roof(side * .27, -.18, .085, .085, 7 + v * 2, 'stone', 0x9e8371, 'circle');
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
// survive distant LOD; fine storefronts, balconies & fins enrich streetscape cleanly
// while staying strictly outside sign corridors (y 4.0..9.2) and probe offsets (-0.19, +0.11).
export function buildingDetails(p, design = buildingDesign(p), volumes = buildingVolumes(p, design)) {
  if (p.footprint && p.footprint !== 'rectangle') return radialBuildingDetails(p, design, volumes);
  const parts = [], { w, d, h, type } = p, { variant: v, trim, accent, archetype, podiumStyle } = design;
  const add = (mat, x, y, z, sw, sh, sd, tint, detail = true, shape = 'box', yaw = 0) =>
    parts.push({ mat, x, y, z, w: sw, h: sh, d: sd, tint, detail, shape, yaw });

  const front = d / 2, freight = type === 'warehouse' || type === 'factory';
  const entryX = type === 'office' ? design.mirror * w * .18 : 0;

  // 1. Rich ground-floor streetscape (strictly y <= 3.75m so tenant signs at y in [4.3, 8.8] stay 100% clear)
  if (!freight && type !== 'market') {
    const gw = w * (type === 'civic' ? .46 : .30);
    addStorefrontPortal(add, entryX, 1.70, front + .18, gw, 3.40, .44, 0, trim, accent, podiumStyle % 3);
    // Flanking sculpted architectural stone pilasters along street front + podium belt
    for (const sx of [-1, 1]) {
      add('stone', sx * (w * .46), 1.82, front + .10, .58, 3.64, .34, 0x9aa3a0, false, 'facadePilaster', 0);
    }
    add('metal', 0, 3.68, front + .10, w + .16, .22, .32, trim, false, 'box', 0);
  }

  // 2. Main structural facade volumes: corner columns, fluted pilasters, fins, balconies & sky-bands
  for (const body of volumes.filter(part => part.cap)) {
    const bottom = body.y - body.h / 2, top = body.y + body.h / 2;
    const isBase = bottom < 1.0;

    // Corner sculpted columns/pilasters on every architectural tier (leaving front wall center clean!)
    const colShape = (archetype === 0 || type === 'office') ? 'facadeFin' : 'facadePilaster';
    const colSize = type === 'civic' ? .68 : .42;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(colShape === 'facadeFin' ? 'metal' : 'stone',
        body.x + sx * (body.w / 2 - .08), body.y, body.z + sz * (body.d / 2 - .08),
        colSize, body.h, colSize, colShape === 'facadeFin' ? trim : 0xb8b8ad, false, colShape,
        sz > 0 ? 0 : Math.PI);
    }

    // Intermediate sculpted vertical facade ribs (starting at y >= 9.6 on base volume, at x=0 or x=±0.34*w)
    if (body.h >= 16 && !freight && archetype !== 5) {
      const ribBottom = isBase ? Math.max(bottom + 9.6, 9.6) : bottom;
      const ribH = top - ribBottom;
      if (ribH >= 4.0) {
        const ribOffsets = archetype === 2 ? [-.35, .35] : [0];
        const ribShape = (archetype === 0 || archetype === 3) ? 'facadeFin' : 'facadePilaster';
        for (const ox of ribOffsets) {
          add(ribShape === 'facadeFin' ? 'metal' : 'stone',
            body.x + ox * body.w, ribBottom + ribH / 2, body.z + body.d / 2 + .18,
            .56, ribH, .46, ribShape === 'facadeFin' ? trim : 0xadb1aa, true, ribShape, 0);
        }
      }
    }

    // Sculpted wrap-around mechanical sky-floor louver bands (kept strictly below 0.56*body.h probe height!)
    if (body.h >= 24 && !freight) {
      const bandY = Math.max(bottom + 11.5, bottom + body.h * .44);
      if (bandY > bottom + 10 && bandY < body.y - .8) {
        add('metal', body.x, bandY, body.z, body.w + .38, 1.9, body.d + .38, 0x6a7e88, false, 'louverBandBox', 0);
      }
      add('metal', body.x, top + .14, body.z, body.w + .28, .38, body.d + .28, trim, false, 'box', 0);
    }

    // Sculpted 3D cantilevered residential balconies with glass balustrades (avoiding probe slice body.y + body.h * 0.13)
    if ((type === 'apartment' || type === 'terrace') && body.h >= 12) {
      const probeY = body.y + body.h * .13;
      const step = 6.8;
      const startY = Math.max(bottom + (isBase ? 10.2 : 3.6), 10.2);
      const count = Math.min(7, Math.floor((top - 2.0 - startY) / step) + 1);
      for (let i = 0; i < count; i++) {
        const by = startY + i * step;
        if (Math.abs(by - probeY) < 1.35 || by > top - 1.6) continue;
        // Stagger laterally away from probe offsets [-0.19, +0.11] when close or vary per archetype
        const bays = (v % 2 === 0 && i % 2 === 1) ? [0] : [-.34, .34];
        for (const bay of bays) {
          const bx = body.x + bay * body.w, bz = body.z + body.d / 2 + .55;
          const bw = Math.min(5.6, body.w * (bays.length === 1 ? .52 : .28));
          add('stone', bx, by, bz, bw, .96, 1.25, 0xb2b8b3, true, 'balconySlab', 0);
          add('glass', bx, by, bz, bw, .96, 1.25, 0x7ca3b3, true, 'balconyGlass', 0);
        }
      }
    }
  }

  // 3. Projecting vertical neon cyberpunk blade sign on corner (y >= 12m, strictly above tenant signs & lamps!)
  if (h >= 16 && !freight && (archetype % 2 === 0 || type === 'market' || type === 'office')) {
    const signH = Math.min(6.4, Math.max(3.6, h * .14));
    const signY = Math.min(h - signH / 2 - 1.5, 11.4 + signH / 2 + v * 1.4);
    const sideX = [.44, .15, 0].map(f => design.mirror * w * f).find(x =>
      !blocksBalcony(parts, { x, y: signY, z: front + .5, w: .42, h: signH, d: 1.25, yaw: 0 }));
    if (sideX !== undefined && signY - signH / 2 > 10.2) {
      add('metal', sideX, signY, front + .50, .42, signH, 1.25, trim, false, 'bladeSignBracket', 0);
      add('glow', sideX, signY, front + .50, .42, signH, 1.25, accent, false, 'bladeSignGlow', 0);
    }
  }

  // 4. Sculpted Blender rooftop crown + optional illuminated skyline billboard
  addRooftopCrown(add, volumes, design, type, h, 0);

  // 5. Specialized low-rise facades (terraces, markets, industrial loading bays)
  if (type === 'terrace') {
    for (let i = -1; i <= 1; i++) {
      const x = i * w / 3;
      add('stone', x + w / 6 - .15, h * .43, front + .08, .34, h * .86, .28, trim, false, 'facadePilaster', 0);
      add('stone', x, 3.55, front + .48, w * .27, .36, 1.1, i === 0 ? accent : trim, true, 'canopyAwning', 0);
      if (i) addStorefrontPortal(add, x, 1.65, front + .12, w * .22, 3.2, .32, 0, trim, accent, 2);
      const top = h * (1 - ((i + v + 4) % 3) * .055) + .5;
      add('stone', x, top + .23, front - .12, w / 3, .46, .28, trim, false, 'box', 0);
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
    if (type === 'factory') for (const side of [-1, 1]) {
      add('stone', side * w * .42, h + 5 + v * 2, -d * .32, w * .079, .6, d * .09, accent, false);
    }
  }
  return parts;
}

function radialBuildingDetails(p, design, volumes) {
  const parts = [], { variant: v, trim, accent, archetype, podiumStyle } = design, { type, h } = p;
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

  for (const body of volumes.filter(part => part.cap)) {
    const top = body.y + body.h / 2, bottom = body.y - body.h / 2;
    const isBase = bottom < 1.0;

    // Sculpted vertical exo-skeleton ribs around radial/hexagonal tower so silhouettes
    // read rich & architectural instead of smooth tubes (placed proud of vertices,
    // staying completely clear of probe offsets -0.19 and +0.11!).
    const corners = footprintVertices(body.shape === 'hexagon' ? 'hexagon' : 'circle', body.w * 1.005, body.d * 1.005);
    const stride = body.shape === 'hexagon' ? 1 : 2; // 6 ribs on hex, 8 exo-fins on circle
    const ribBottom = isBase ? Math.max(bottom + 9.4, 9.4) : bottom;
    const ribH = top - ribBottom;
    if (ribH >= 4.0) {
      const ribShape = (archetype % 2 === 0 || type === 'office') ? 'facadeFin' : 'facadePilaster';
      for (let i = 0; i < corners.length; i += stride) {
        const pt = corners[i];
        const pyaw = Math.atan2(pt.x, pt.z);
        add(ribShape === 'facadeFin' ? 'metal' : 'stone', pt.x, ribBottom + ribH / 2, pt.z,
          .54, ribH, .62, ribShape === 'facadeFin' ? trim : 0xb2b6ad, false, ribShape, pyaw);
      }
    }

    // Wrap-around sculpted mechanical sky-bands matching the exact tower footprint
    // (louverBandRing only on circles; hexagons keep hexagonal collar — never circular crescents!).
    if (body.h >= 22 && !freight) {
      const bandY = Math.max(bottom + 11.2, bottom + body.h * .44);
      if (bandY > bottom + 10 && bandY < body.y - .8) {
        add('metal', 0, bandY, 0, body.w + .38, 1.8, body.d + .38, 0x6c8089, false,
          body.shape === 'circle' ? 'louverBandRing' : body.shape, 0);
      }
      add('metal', 0, top + .14, 0, body.w + .34, .36, body.d + .34, trim, false, body.shape, 0);
    }

    // Staggered radial cantilevered balcony pods on residential / terrace towers
    if ((type === 'apartment' || type === 'terrace') && body.h >= 14) {
      const probeY = body.y + body.h * .13;
      const faces = polygonFaces(footprintVertices(body.shape === 'hexagon' ? 'hexagon' : 'circle', body.w, body.d));
      const podFaces = faces.filter((f, idx) => (body.shape === 'hexagon' || f.width >= 4.2) && idx % (body.shape === 'hexagon' ? 2 : 4) === (v % 2));
      for (let floor = 0; floor < 5; floor++) {
        const by = Math.max(bottom + (isBase ? 10.4 : 4.0), 10.4) + floor * 7.8;
        if (Math.abs(by - probeY) < 1.35 || by > top - 1.6) continue;
        for (const f of podFaces) {
          const fyaw = Math.atan2(f.nx, f.nz);
          const bx = f.x + f.nx * .55, bz = f.z + f.nz * .55;
          const bw = Math.min(4.0, f.width * .46);
          add('stone', bx, by, bz, bw, .94, 1.25, 0xb2b8b3, true, 'balconySlab', fyaw);
          add('glass', bx, by, bz, bw, .94, 1.25, 0x7ca3b3, true, 'balconyGlass', fyaw);
        }
      }
    }
  }

  // Projecting vertical cyberpunk neon blade sign on side face of radial tower
  if (h >= 18 && !freight) {
    const signH = Math.min(5.8, Math.max(3.6, h * .12));
    const signY = Math.min(h - signH / 2 - 1.5, 11.4 + signH / 2);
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

  // Sculpted Blender rooftop crown on radial tower top
  addRooftopCrown(add, volumes, design, type, h, yaw);
  return parts;
}
