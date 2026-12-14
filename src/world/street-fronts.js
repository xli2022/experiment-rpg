import * as THREE from 'three';
import { blocksBalcony, buildingEntrances, hash } from './building-design.js';
import { boxCoordinates } from '../core/physics.js';
import { BUILDING_SIGN_CATALOG } from './building-signs.js';
import { footprintFrontage, footprintVertices, polygonFaces } from './building-footprints.js';
import { infrastructureIntersections } from './infrastructure-clearance.js';
import { facadeGrid, paneMetres } from './facade-grid.js';

// The poster atlas is shared across the city. Server-side geometry audits use the
// same material and instance attributes without requiring an Image element.
function streetAtlas(name, manager) {
  const map = manager ? new THREE.TextureLoader(manager).load(`${import.meta.env?.BASE_URL ?? '/'}textures/${name}.webp`)
    : new THREE.DataTexture(new Uint8Array([12, 18, 23, 255]), 1, 1);
  map.name = name;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Artwork is numbered from the top left. Keep a safety border for filtering.
export function artworkUV(tile, columns = 4, rows = 2) {
  const pad = .005;
  return [tile % columns / columns + pad, 1 - (Math.floor(tile / columns) + 1) / rows + pad,
    1 / columns - 2 * pad, 1 / rows - 2 * pad];
}

// A narrow fascia and a two-sided monogram for each tenant. Their width and
// typography are independent from the larger wayfinding boards on towers.
function entranceAtlas() {
  if (typeof document === 'undefined') return new THREE.DataTexture(new Uint8Array([10,14,18,255]),1,1);
  const canvas = document.createElement('canvas');
  canvas.width = 2048; canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101923'; ctx.fillRect(0, 0, 2048, 1024);
  for (const { tile, color, title, type } of Object.values(BUILDING_SIGN_CATALOG).flat()) {
    ctx.save();
    ctx.translate(tile % 4 * 512, Math.floor(tile / 4) * 144);
    const warm = type === 'apartment' || type === 'terrace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = warm ? '#ffe0ac' : color;
    ctx.font = warm ? 'bold 63px serif' : 'bold 64px sans-serif';
    ctx.letterSpacing = '6px';
    ctx.fillText(title, 322, 74, 354);
    ctx.letterSpacing = '0px';
    ctx.translate(64,72);
    ctx.strokeStyle = warm ? '#ffd792' : color; ctx.lineWidth = 3;
    if (tile % 2) {
      ctx.beginPath(); ctx.arc(0,0,48,0,Math.PI*2); ctx.stroke();
    } else {
      ctx.save(); ctx.rotate(Math.PI*.25); ctx.strokeRect(-36,-36,72,72); ctx.restore();
    }
    ctx.fillText(title[0],0,2);
    ctx.restore();
  }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.name = 'Entrance lettering';
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = 4;
  return atlas;
}

export function entranceUV(tile, blade = false) {
  const x = tile % 4 * 512, y = Math.floor(tile / 4) * 144;
  return blade ? [(x+5)/2048, 1-(y+131)/1024, 118/2048, 118/1024] :
    [(x+135)/2048, 1-(y+117)/1024, 370/2048, 90/1024];
}

// Continue the stripe pattern around the front
// hem in model space so the fabric lines up across all the bevels.
export function canvasMaterial() {
  const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .92 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float vPleat;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPleat = position.x * 11.0;');
    shader.fragmentShader = 'varying float vPleat;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float band = abs(fract(vPleat * .5 + .5) - .5);
        float seam = smoothstep(.23, .26, band);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.89,.76,.55), seam * .86);`);
  };
  return material;
}

export function streetMaterials() {
  const manager = typeof document === 'undefined' ? null : new THREE.LoadingManager();
  const ready = manager ? new Promise(resolve => { manager.onLoad = resolve; }) : Promise.resolve();
  const advert = new THREE.MeshBasicMaterial({ map: streetAtlas('eastpoint-ads', manager) });
  const lightboxShader = (isAdvert) => shader => {
    shader.vertexShader = 'attribute vec4 instanceUvRect;\nvarying vec2 vPanelUv;\nvarying vec3 vSignViewPos;\n' + shader.vertexShader
      .replace('#include <uv_vertex>', `
        #include <uv_vertex>
        vPanelUv = uv;
        vMapUv = instanceUvRect.xy + uv * instanceUvRect.zw;`)
      .replace('#include <project_vertex>', `
        #include <project_vertex>
        vSignViewPos = mvPosition.xyz;`);
    shader.fragmentShader = 'varying vec2 vPanelUv;\nvarying vec3 vSignViewPos;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        // Recessed architectural lightbox bezel shadow + subtle protective glass Fresnel sheen
        vec2 edgeD = min(vPanelUv, 1.0 - vPanelUv);
        float bezel = smoothstep(0.0, 0.032, edgeD.x) * smoothstep(0.0, 0.025, edgeD.y);
        vec2 pxFoot = fwidth(vPanelUv);
        float ledFade = 1.0 - smoothstep(0.002, 0.012, max(pxFoot.x, pxFoot.y));
        float scan = ${isAdvert ? '0.94 + 0.06 * sin(vPanelUv.y * 520.0)' : '0.96 + 0.04 * sin(vPanelUv.y * 180.0)'};
        diffuseColor.rgb *= mix(1.0, scan, ledFade * 0.65) * (0.76 + 0.24 * bezel);
        vec3 sNorm = normalize(cross(dFdx(vSignViewPos), dFdy(vSignViewPos)) + vec3(0.0, 0.0, 1e-5));
        float ndotv = clamp(abs(dot(sNorm, normalize(-vSignViewPos))), 0.0, 1.0);
        float glassRim = pow(1.0 - ndotv, 4.0);
        diffuseColor.rgb += vec3(0.16, 0.20, 0.24) * glassRim;`);
  };
  advert.onBeforeCompile = lightboxShader(true);
  advert.customProgramCacheKey = () => 'street-advert-lightbox-v2';
  const lettering = new THREE.MeshBasicMaterial({ map: entranceAtlas() });
  lettering.onBeforeCompile = lightboxShader(false);
  lettering.customProgramCacheKey = () => 'street-lettering-lightbox-v2';
  return { advert, lettering, ready };
}

const casing = 0x303137, brass = 0xb48858;
const posterLight = [0xff497c, 0xff9948, 0x42d4fa, 0x59ffda, 0xa07cff, 0xff773a, 0x60d6ff, 0xff507a];

// Follow the curved trunk centreline from build_trees.py, including the
// individual scale and lean of the two palms carrying a string of lights.
function collar(trunk) {
  const height = Math.min(5.26, 6.02 * trunk.h);
  const t = (height / trunk.h + .15) / 6.3, bend = t * t * (1.25 - .25 * t);
  return new THREE.Vector3(.45 * bend * trunk.w, height, -.18 * bend * trunk.d)
    .applyEuler(new THREE.Euler(trunk.pitch, trunk.yaw, trunk.roll, 'YXZ')).add(trunk);
}

export function festoon(a, b, { metal, glow }, add, lights) {
  const left = collar(a), right = collar(b), tint = 0xffca84;
  const steps = 12;
  let prior = left;
  for (const p of [left, right]) add(metal, p.x, p.y, p.z, .32, .14, .32, 0, brass, true, 'circle');
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, p = left.clone().lerp(right, t);
    p.y -= 1.84 * t * (1 - t);
    const dx = p.x - prior.x, dz = p.z - prior.z, dy = p.y - prior.y;
    add(metal, p.x - dx/2, p.y - dy/2, p.z - dz/2, .032, .032, Math.hypot(dx, dy, dz) + .01,
      Math.atan2(dx, dz), casing, true, 'box', -Math.atan2(dy, Math.hypot(dx, dz)));
    prior = p;
    if (i === steps) continue;
    const size = i % 3 ? .097 : .167;
    add(metal, p.x, p.y - .051, p.z, .056, .11, .056, 0, brass, true);
    add(glow, p.x, p.y - .10 - size/2, p.z, size, size, size, 0, tint, true, 'circle');
    if (i % 3 === 0) lights.push({ x: p.x, y: a.y, z: p.z, tint, radius: 4.8, power: .15 });
  }
}

// Trim follows the actual footprint (including the faceted curved walls).
// Only the lower storeys get a continuous canopy and shopfront lighting.
// Both passes run the same layout. Only the load-bearing pieces, planter
// troughs and sign housings participate in collision. Lights, paint, and
// thin strips of trim stay attached to those surfaces.
export function dressFrontage(p, design, base, details, infrastructure, { materials = {}, add, lights, solid }) {
  if (p.type === 'factory' || p.type === 'warehouse') return;
  const { metal, glow, advert, stone, lettering, foliage, canvas } = materials;
  const faces = polygonFaces(footprintVertices(p.footprint, p.w, p.d));
  const front = footprintFrontage(p);
  const seed = hash(p.id + ':display');
  const residential = p.type === 'apartment' || p.type === 'terrace';
  const light = residential ? 0xffc67e : Number.parseInt(p.sign.color.slice(1), 16);
  const entrances = buildingEntrances(p, design);
  const sill = paneMetres(design.surface)[2], [across, depthBays] = facadeGrid(base, design);
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw);

  // 5 distinct ground-floor architectural frontage themes so neighboring streetscapes never look stamped from one template
  const frontTheme = ((design.podiumStyle ?? 0) + (seed % 3)) % 5;
  const themeConfigs = [
    // 0: Classical warm limestone cornice & antique brass gallery
    { mat: stone, fascia: 0xc4baa8, pier: 0xb8afa0, accent: 0xb88f5a, h: .36, streetDepth: 1.25, sideDepth: .44, strip: false, sideBelt: true, planter: 0x7e766b, soffitA: 0x9c6e4b, soffitB: 0x80573a },
    // 1: Modern brushed silver-steel corporate canopy
    { mat: metal, fascia: 0x808e96, pier: 0x45525a, accent: 0x3b4850, h: .28, streetDepth: 1.40, sideDepth: .40, strip: false, sideBelt: false, planter: 0x4a5458, soffitA: 0x5c6970, soffitB: 0x4b565c },
    // 2: Warm bronze & terracotta boutique / café frontage
    { mat: metal, fascia: 0x544034, pier: 0x4a3a30, accent: 0xc2935e, h: .38, streetDepth: 1.45, sideDepth: .52, strip: true, sideBelt: true, planter: 0x7a5c4c, soffitA: 0xa26946, soffitB: 0x7f5138 },
    // 3: Afterlight dark-slate neo-urban marquee (signature accent on ~20% of buildings)
    { mat: metal, fascia: seed % 2 ? 0x283440 : 0x32373e, pier: 0x2e343c, accent: design.archetype % 2 ? brass : 0x71858a, h: .42, streetDepth: 1.45, sideDepth: .56, strip: true, sideBelt: true, planter: 0x343838, soffitA: 0x9e6549, soffitB: 0x79503d },
    // 4: Minimalist sculpted precast concrete lintel & open stone piers
    { mat: stone, fascia: 0xa8aaa4, pier: 0x8e928e, accent: 0x434c52, h: .30, streetDepth: 1.15, sideDepth: .34, strip: false, sideBelt: false, planter: 0x626664, soffitA: 0x88847c, soffitB: 0x706d66 },
  ];
  const theme = themeConfigs[frontTheme];
  const accent = theme.accent;
  const frameCasing = frontTheme === 0 || frontTheme === 4 ? 0x3e444a : theme.pier;

  for (const [index, face] of faces.entries()) {
    if (face.nz < -.5) continue;
    const yaw = p.yaw + Math.atan2(face.nx, face.nz), nx = Math.sin(yaw), nz = Math.cos(yaw);
    const x = p.x + c * face.x + s * face.z, z = p.z - s * face.x + c * face.z;
    const at = (along, out) => ({ x: x + nz * along + nx * out, z: z - nx * along + nz * out });
    const part = (material, along, out, y, w, h, d, tint, kind) => {
      if (!add && !kind) return;
      const point = at(along, out);
      add?.(material, point.x, p.y + y, point.z, w, h, d, yaw, tint, true);
      if (kind) solid?.(kind, point.x, p.y + y, point.z, w, h, d, yaw);
    };
    const span = face.width, street = face.nz > .7;
    const width = span + (p.footprint === 'circle' ? .38 : .12);
    const depth = street ? theme.streetDepth : theme.sideDepth;
    part(theme.mat, 0, depth * .45, 3.92, width, theme.h, depth, theme.fascia, 'marquee');
    part(metal, 0, depth * .96, 3.92 + theme.h * .38, width, .08, .08, accent);
    if (theme.strip && (street || frontTheme === 3)) {
      part(glow, 0, depth * .92, 3.92 - theme.h * .42, span * .94, .035, .09, light);
    }
    // Recessed downlights along the covered walk, including side streets.
    const count = Math.floor(span / 3.6);
    for (let i=0; i<count; i++) {
      const u = span * ((i + .5) / count - .5);
      part(glow, u, depth * .61, 3.92 - theme.h * .58, .215, .023, .145, 0xffdcac);
      lights?.push({ ...at(u,depth * .8), y:p.y, radius:3.45, power:.48, tint:light });
    }
    if (street && span > 6) {
      for (let j = 0; j < 6; j++) {
        part(metal, 0, .18 + j * (depth * .125), 3.92 - theme.h * .50, span - .12, .06, .135, j % 2 ? theme.soffitA : theme.soffitB);
      }
    }
    if (base.h > 8 && (street || theme.sideBelt)) {
      part(frontTheme === 0 || frontTheme === 4 ? stone : metal, 0, .05, 7.22, width, .28, .36,
        frontTheme === 0 || frontTheme === 4 ? theme.fascia : design.trim);
      part(metal, 0, .22, 7.07, span, .055, .08, accent);
    }
    // Fine vertical reveals at ground level, aligned with the fitted
    // facade grid. Leave the entire door and shop portal unobstructed.
    if (p.footprint === 'rectangle') {
      // Low planting along the side plinths. Stay inside the built stone
      // lip, beneath the window sills and away from the entrance paths.
      if (!street && residential && sill >= .7 && span > 5) {
        const beds = Math.floor(span/4.4);
        for (let i=0;i<beds;i++) {
          const u = span*((i+.5)/beds-.5), width = span/beds-.77;
          part(stone,u,.205,.152,width,.304,.39,theme.planter, 'flower-box');
          part(metal,u,.216,.30,width+.025,.058,.414,accent);
          const pos = at(u,.28);
          const variation = (i + seed) % 3;
          const height = Math.min(.87, sill - .28) * (.81 + .15 * variation);
          add?.(foliage,pos.x,p.y+.343,pos.z,width-.07,height,.406,yaw,[0x8fa890,0xc5b584,0x8cbca9][variation],true,'terraceGarden');
          if (theme.strip) part(glow,u,.405,.078,width-.11,.02,.02,light);
        }
      }
      const columns = street ? across : depthBays;
      // Group shop bays beneath short canvas shades. The door canopy,
      // projecting lantern, wall lamps and corner posts have their own space.
      if (p.type !== 'civic' && (p.type === 'market' || seed % 5 < 3)) {
        const bay = span / columns, group = bay < 3.5 ? 2 : 1;
        // An office portal can sit well to either side of the centreline.
        const canopy = street && details.find(part => part.shape.startsWith('canopy'));
        const dye = [0x155f55, 0xb14731, 0x334666, 0x963741, 0x49735e, 0xce8228][seed % 6];
        for (let i = 0; i < columns; i += group) {
          const run = Math.min(group, columns - i), w = run * bay - .56;
          const u = (i + run * .5) * bay - span * .5;
          if (w < 1.9 || (street && (Math.abs(u) - w / 2 < Math.max(3, span * .23)
              || p.type === 'terrace' || p.type === 'market' || entrances.length > 1))) continue;
          if (canopy && Math.abs(u - canopy.x) < (w + canopy.w) / 2 + .08) continue;
          const pos = at(u,.71), y = p.y + 3.18;
          if (infrastructureIntersections({ ...pos, y, w, h: 1, d: 1.48, yaw }, infrastructure, .12).length) continue;
          add?.(canvas,pos.x,y,pos.z,w,1,1.48,yaw,dye,true,'canopyCanvas');
          solid?.('awning',pos.x,y,pos.z,w,.90,1.48,yaw);
          part(metal, u, 1.41, 3.00, w + .03, .055, .055, brass);
        }
      }
      for (let column = 1; column < columns; column++) {
        const u = span * (column / columns - .5);
        if (street && Math.abs(u) < span * .35) continue;
        part(frontTheme === 0 || frontTheme === 4 ? stone : metal, u, .07, 1.84, .16, 3.68, .22, theme.pier);
        part(metal, u, .19, 1.84, .06, 3.62, .045, accent);
        if (!street && column % 2 === 1) {
          part(metal,u,.237,2.12,.23,1.39,.16,frameCasing);
          part(glow,u,.323,2.12,.087,1.24,.022,light);
          for (const end of [-1,1]) part(metal,u,.24,2.12+end*.653,.235,.054,.21,brass);
          lights?.push({ ...at(u,.46),y:p.y,tint:light,power:.54,radius:2.5 });
        }
        if (street && base.h > 11 && design.archetype % 2 === 0) {
          for (const side of [-1, 1]) part(metal, u + side * .11, .14, 7.43, .072, 6.57, .42, accent);
        }
      }
    }
    if (p.footprint !== 'circle' || index % 2 === 0) {
      const end = span * .5 - .22;
      part(stone, end, .1, 1.84, .43, 3.68, .48, theme.pier, 'column');
      part(metal, end, .35, 1.84, .14, 3.64, .07, accent);
      part(frontTheme === 0 || frontTheme === 4 ? stone : metal, end, .14, .26, .58, .52, .57, design.trim);
    }
    // Front and oblique corner faces get different silhouettes. A double
    // sided projecting sign reads along the pavement in both directions.
    const main = Math.abs(face.nx - front.nx) < .001 && Math.abs(face.nz - front.nz) < .001;
    if (main) {
      for (const door of entrances) {
        const u = (door.x - face.x) * face.nz - (door.z - face.z) * face.nx;
        const w = Math.min(door.width + 1.16, span / entrances.length - .14);
        if (w < 1.6) continue;
        const pos = at(u, 1.48);
        part(metal,u,1.405,3.86,w,.65,.225,frameCasing, 'entrance-sign');
        for (const sign of [-1,1]) {
          part(metal,u,1.522,3.86+sign*.29,w,.046,.06,accent);
          part(metal,u+sign*(door.width/2+.11),.26,1.69,.18,3.38,.5,frameCasing, 'door-frame');
          part(glow,u+sign*(door.width/2+.11),.522,1.66,.038,3.12,.032,light);
        }
        add?.(lettering,pos.x+nx*.044,p.y+3.86,pos.z+nz*.044,Math.min(w-.12,2.2),.518,1,yaw,undefined,true,'plane',0,0,entranceUV(p.sign.tile));
        lights?.push({ ...at(u,1.8), y:p.y, radius:5.4, power:.82, tint:light });
        // One suspended, two-sided wayfinding lantern beside the main entrance.
        if (span > 6 && entrances.length === 1) {
          const offset = u + (u > 0 ? -1 : 1) * 1.99, ctr = at(offset,.91);
          part(metal,offset,.91,3.53,.067,.32,.063,brass);
          part(metal,offset,.91,3.03,.15,.82,.82,frameCasing, 'lantern');
          for (const sign of [-1,1]) {
            part(glow,offset,.91+sign*.403,3.03,.16,.74,.023,light);
            add?.(lettering,ctr.x+sign*nz*.079,p.y+3.03,ctr.z-sign*nx*.079,.75,.75,1,
              yaw+sign*Math.PI/2,undefined,true,'plane',0,0,entranceUV(p.sign.tile,true));
          }
        }
      }
    }
    if (street && span > 10 && (residential || seed % 3 !== 0)) {
      // Plant the outer ends of the canopy. The central section stays clear
      // of the tenant sign and the plants sit below the next row of windows.
      const bed = Math.min(4.6, span * .18);
      for (const sign of [-1,1]) {
        const along = sign * (span*.5 - bed*.5 - .35);
        part(frontTheme === 0 || frontTheme === 4 ? stone : metal,along,.995,4.195,bed,.22,.56,theme.planter, 'marquee-bed');
        part(metal,along,1.273,4.26,bed,.038,.034,brass);
        const pos = at(along,1.11);
        add?.(foliage,pos.x,p.y+4.29,pos.z,bed,.83,.95,yaw,0xc6e8a3,true,'terraceGarden');
      }
    }
    const flank = p.footprint === 'rectangle' ? Math.abs(face.nx) > .9 && (face.nx === design.mirror || seed % 3 === 2) :
      face.nx * design.mirror > .58 && face.nz > .22 && face.nz < .63;
    if (!main && !flank) continue;
    const blade = main && span > 9;
    if ((blade && seed % 5 === 0) || (!blade && seed % 4 === 1)) continue;
    const usableWidth = span * (p.footprint === 'rectangle' ? .19 : .61);
    const w = blade ? 2.45 : Math.min(usableWidth, 5.5 + seed % 4, (base.h - 5) * .5);
    const h = w * 2, bottom = blade ? 4.55 : 4.34;
    if (base.h < bottom + h + .4 || w < 2.4) continue;
    const corner = face.nx * (seed % 2 ? 1 : -1);
    const along = blade ? -design.mirror * span * .36 : (p.footprint === 'rectangle' ? corner * (span * .5 - w * .5 - 1.12) : 0);
    const center = at(along, blade ? w * .5 + .39 : .48);
    const y = p.y + bottom + h / 2, turn = yaw + (blade ? Math.PI / 2 : 0);
    const frame = { ...center, y, yaw: turn, w: w + .25, h: h + .27, d: .38 };
    const local = boxCoordinates(center.x, center.z, p);
    if (blocksBalcony(details, { ...frame, x: local.x, z: local.z, y: y - p.y, yaw: turn - p.yaw })) continue;
    if (infrastructureIntersections(frame, infrastructure, .15).length) continue;
    if (blade) {
      for (const dy of [.52, h - .52]) part(metal, along, .45, bottom + dy, .18, .16, 1.02, brass);
    } else {
      for (const dx of [-.4, .4]) part(metal, along + w * dx, .17, bottom + h * .5, .19, h - .25, .39, casing);
    }
    add?.(metal, center.x, y, center.z, frame.w, frame.h, .34, turn, casing, false);
    solid?.('advert', center.x, y, center.z, frame.w, frame.h, frame.d, turn);
    for (const side of blade ? [1, -1] : [1]) {
      const tile = (seed + (main ? 0 : face.nx > 0 ? 1 : 4) + (side < 0 ? 5 : 0)) % 8;
      lights?.push({ ...at(along,2.2), y:p.y, radius:7.3, power:blade ? .47 : .94, tint:posterLight[tile] });
      add?.(advert, center.x + Math.sin(turn) * .18 * side, y, center.z + Math.cos(turn) * .18 * side,
        w, h, 1, turn + (side < 0 ? Math.PI : 0), undefined, false, 'plane', 0, 0, artworkUV(tile));
    }
  }
}
