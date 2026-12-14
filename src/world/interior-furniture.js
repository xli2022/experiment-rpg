import * as THREE from 'three';
import { hash } from './building-design.js';
import { INTERIOR, monitorMount } from './interior-plan.js';
import { FINISH } from './interior-materials.js';

const { wood, cloth, metal, marble, ceramic, slats } = FINISH;
const ink = 0x252b31, brass = 0xd6a66a, sand = 0xe7dac4, ivory = 0xfff9e8, chrome = 0xa9bac1;
const timber = [0x936040, 0xad7752, 0x73442c, 0x875638];
const fabric = [0x337271, 0x9a5039, 0x4c6285, 0x888158, 0xb78a58, 0x665277];
const books = [0xa34f3b, 0x21464b, 0xb4845a, 0xe3d9c1, 0x57677b, 0x363637];
const col = new THREE.Color();
const rgb = hex => { col.setHex(hex); return [col.r, col.g, col.b]; };

// All pieces are authored in the footprint and orientation used by the
// planner. Round furniture uses a short bevel around an octagonal profile.
// Faces go straight into the floor batch, never into individual scene nodes.
function workshop(surfaces, fixtures, f, y, shadeFor) {
  const { yaw, zone } = f, c = Math.cos(yaw), s = Math.sin(yaw);
  const pos = (u, v, t) => ({ x: f.x + c * u + s * t, y: y + v, z: f.z + c * t - s * u });
  const shade = (hex, type) => shadeFor(zone, rgb(hex), type);
  function block(x, y, z, w, h, d, tint, type, turn = 0) {
    const p = pos(x, y, z);
    surfaces.box(p.x, p.y, p.z, w, h, d, yaw + turn, shade(tint, type));
  }
  function glow(x, y, z, w, h, d, light = [1.8, 1.14, .54]) {
    const p = pos(x, y, z);
    fixtures.box(p.x, p.y, p.z, w, h, d, yaw, () => light);
  }
  function soft(x, cy, z, w, h, d, bevel, hex, type = cloth) {
    const a = w / 2, b = d / 2, r = Math.min(a * .96, b * .96, bevel);
    const points = [[-a+r,b],[a-r,b],[a,b-r],[a,-b+r],[a-r,-b],[-a+r,-b],[-a,-b+r],[-a,b-r]];
    const lift = Math.min(r * .52, h * .26);
    const ring = (height, gap) => points.map(([u, v]) => pos(x + u * (1 - gap / a), cy + height, z + v * (1 - gap / b)));
    const base = ring(-h/2, 0), belt = ring(h/2 - lift, 0), top = ring(h/2, lift), paint = shade(hex, type);
    for (let i = 0; i < 8; i++) {
      const k = (i + 1) % 8;
      const dx = belt[k].x - belt[i].x, dz = belt[k].z - belt[i].z, len = Math.hypot(dx, dz);
      const side = [-dz / len, 0, dx / len], edge = [side[0] * .7, .71, side[2] * .7];
      surfaces.quad(base[i], base[k], belt[k], belt[i], p => paint(p, side), side);
      surfaces.quad(belt[i], belt[k], top[k], top[i], p => paint(p, edge), edge);
    }
    for (const ring of [top, base]) {
      const n = [0, ring === top ? 1 : -1, 0];
      for (let i = 1; i < 7; i += 2) surfaces.quad(ring[0], ring[i], ring[i+1], ring[i+2], p => paint(p, n), n);
    }
  }
  // Ring profiles keep the round tabletop pieces and pots light enough to
  // repeat across a whole office. A final radius of zero closes the top.
  function vessel(x, base, z, profile, n = 12) {
    const ring = (i,j) => {
      const [height,r] = profile[j], a = i*2*Math.PI/n;
      return pos(x+Math.sin(a)*r,base+height,z+Math.cos(a)*r);
    };
    for (let j=1; j<profile.length; j++) {
      const [height,,tint,type] = profile[j], paint = shade(tint,type);
      const lid = Math.abs(height-profile[j-1][0]) < .003;
      for (let i=0; i<n; i++) {
        const a = (i+.5)*2*Math.PI/n+yaw;
        const normal = lid ? [0,1,0] : [Math.sin(a),0,Math.cos(a)];
        surfaces.quad(ring(i,j-1),ring(i+1,j-1),ring(i+1,j),ring(i,j),p=>paint(p,normal),normal);
      }
    }
  }
  function plant(x, v, z, radius, h, pot = sand) {
    const big = radius > .17, r = radius * .69, base = v+h*.248;
    const variety = hash(f.id + ':' + x) % 3;
    vessel(x,v,z,[[0,r*.72],[h*.21,r*.95,pot,ceramic],[h*.256,r,pot,ceramic],
      [h*.256,r*.86,brass,metal],[h*.247,r*.86,0x33221a],[h*.247,0,0x33221a]],big ? 14 : 9);
    // A raised midrib, folded edges and an arcing centreline give every
    // leaf a different silhouette in profile and from the floor above.
    const count = (big ? 21 : 11) + variety*2, rows = big ? 4 : 3;
    for (let i=0; i<count; i++) {
      const t = i/count, angle = i*2.39996 + x*4.7 + z, u = Math.sin(angle), w = Math.cos(angle);
      const reach = (.23 + .74*t) * radius, half = radius * (.28 - .067*variety + .073*Math.sin(i*.7));
      const lift = h * (.737-.25*t-.075*Math.abs(Math.sin(angle*7)));
      const drop = h * t*t*(.49-.12*variety);
      const leaf = (k, side) => {
        const width = half * Math.pow(Math.max(0,Math.sin(Math.PI*k)),.67);
        const fold = (1-Math.abs(side)) * width * .46;
        const bend = (side + .32*Math.sin(angle*3)*k) * width;
        return pos(x+u*k*reach+w*bend,base+lift*k*(1.77-.77*k)-drop*k*k*k+fold,z+w*k*reach-u*bend);
      };
      const pigment = (variety === 0 ? [0x427c65,0x204a42,0x67863b,0x375233,0x677f47]
        : [0x376759,0x779448,0x214e40,0x9cbf58,0x4e8661])[i%5];
      const paint = shade(pigment,FINISH.leaf);
      for (let j=0; j<rows; j++) for (const side of [-1,1]) {
        const a = j/rows, b = (j+1)/rows;
        const normal = [Math.sin(angle+yaw+side*.61),side === 1 ? .85 : .32,Math.cos(angle+yaw+side*.61)];
        surfaces.quad(leaf(a,0),leaf(b,0),leaf(b,side),leaf(a,side),p=>paint(p,normal),normal,[a,.5,b,.5+side*.5]);
      }
    }
  }
  function monitor(y, on) {
    const { x, z } = monitorMount(f);
    block(x, y + .012, z, .24, .024, .18, ink, metal);
    block(x, y + .12, z, .05, .24, .036, chrome, metal);
    block(x, y + .275, z, .61, .36, .044, ink);
    if (!on) return;
    glow(x, y + .28, z + .023, .574, .305, .003, [.026,.095,.14]);
    for (let k = 0; k < 5; k++) {
      const width = .09 + (k * 7 % 5) * .034;
      glow(x - .25 + width / 2, y + .39 - k * .047, z + .026, width, .012, .002, [.33,.85,.98]);
    }
    glow(x + .14, y + .295, z + .026, .205, .18, .002, [.13,.33,.39]);
    glow(x + .12, y + .176, z + .026, .165, .012, .002, [1,.64,.32]);
  }
  return { pos, shade, block, glow, soft, vessel, plant, monitor };
}

export function furniturePiece(surfaces, fixtures, f, floor, zone, shadeFor, seed, occupied) {
  const { w, d, h } = f;
  const { pos, shade, block, soft, vessel, plant, glow, monitor } = workshop(surfaces, fixtures, f, floor.y, shadeFor);
  const lit = floor.rooms.find(r => r.local === zone.room)?.lit;
  const id = hash(seed + zone.room), oak = timber[id % 4], accent = fabric[id % fabric.length], walnut = 0x4c3329;
  const legs = (tint, material, length, gauge, inset) => {
    for (const i of [-1,1]) for (const j of [-1,1]) block(i * (w/2-inset), length/2, j * (d/2-inset), gauge, length, gauge, tint, material);
  };
  function mug(x, v, z) {
    vessel(x,v,z,[[0,.038],[.106,.046,ivory,ceramic],[.106,.04,ivory,ceramic],[.098,.04,ivory],[.098,0,walnut]],10);
    for (const k of [-1,1]) block(x+.055,v+.059+k*.026,z,.035,.011,.014,ivory);
    block(x+.071,v+.059,z,.011,.06,.014,ivory);
  }
  function faucet(x, y, z) {
    block(x, y + .105, z, .037, .21, .036, chrome, metal);
    block(x, y + .21, z + .064, .037, .032, .164, chrome, metal);
    block(x, y + .19, z + .14, .036, .036, .036, chrome, metal);
  }
  function rug(wide, deep) {
    // Clip to the room on all sides. This is a flush floor finish.
    const corner = (u, v) => pos(u * wide, .009, v * deep);
    const points = [corner(-.5,-.5),corner(.5,-.5),corner(.5,.5),corner(-.5,.5)];
    if (!points.every(p => zone.polygon.every((a, i) => {
      const b = zone.polygon[(i+1) % zone.polygon.length];
      return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) > .1;
    }))) return;
    const paint = shade(accent, FINISH.rug);
    for (const i of [0,1,2,0,2,3]) {
      const p = points[i];
      surfaces.vertex(p.x, p.y, p.z, paint(p), +(i === 1 || i === 2), +(i > 1));
    }
  }
  function parcel(x, v, z, width, height, depth, tint) {
    block(x, v + height/2, z, width, height, depth, tint, FINISH.paint);
    block(x, v + height/2, z, width * .12, height + .006, depth + .005, sand);
    block(x + width*.22, v + height*.64, z + depth/2, width*.2, height*.22, .008, ivory);
  }
  switch (f.item) {
    case 'sofa':
      legs(walnut, wood, .18, .065, .105);
      soft(0, .206, 0, w, .19, d, .06, accent);
      for (const k of [-1,1]) {
        soft(k * (w/2 - .105), .43, 0, .21, .5, d, .06, accent);
        soft(k * (w-.42)/4, .37, .085, (w-.44)/2, .16, d-.18, .062, accent);
        soft(k * (w-.35)/4, .586, -d/2+.114, (w-.36)/2, .55, .224, .073, accent);
        soft(k * (w/2 - .36), .61, -d/2+.305, .294, .35, .15, .07, k === 1 ? sand : 0xd59858);
        block(k*(w/2-.36),.61,-d/2+.382,.047,.336,.008,k === 1 ? accent : walnut,cloth);
        for (const u of [.1,.255]) block(k*u,.674,-d/2+.228,.027,.027,.012,walnut,cloth);
      }
      break;
    case 'bed':
      legs(walnut, wood, .22, .082, .12);
      block(0, .206, 0, w, .19, d, walnut, wood);
      soft(0, .37, .045, w-.058, .20, d-.11, .075, ivory);
      soft(0, .5, -d/2 + .052, w, 1., .102, .045, accent);
      for (let i=0; i<8; i++) soft((i-3.5)*w/8,.802,-d/2+.114,w/8-.008,.39,.048,.017,accent);
      for (const k of [-1,1]) {
        soft(k * w * .225, .537, -d/2+.34, w * .42, .16, .407, .08, ivory);
        soft(k * w * .176, .655, -d/2+.355, w * .287, .21, .184, .068, k === 1 ? sand : accent);
        block(k*w*.176,.652,-d/2+.447,w*.262,.027,.006,k === 1 ? accent : ivory,cloth);
      }
      soft(0, .50, .285, w-.018, .116, d-.58, .054, sand);
      soft(0, .568, -.27, w-.028, .074, .265, .035, ivory);
      soft(0, .567, d/2-.32, w-.006, .052, .55, .024, accent);
      for (const k of [-.09,-.048]) block(0, .594, d/2-.32+k, w-.076, .002, .016, brass, cloth);
      break;
    case 'counter': {
      const top = h - .055, shop = zone.kind === 'shop';
      const unit = Math.round(w/.6), face = w / unit;
      block(0, .052, 0, w-.08, .104, d-.12, ink);
      block(0, (top+.1)/2, -.026, w-.02, top-.1, d-.055, walnut, wood);
      block(0, h-.033, 0, w, .066, d, ivory, marble);
      for (let k = 0; k < unit; k++) {
        const x = -w/2 + (k+.5) * face;
        if (!shop && k === unit - 2) {
          // Recess an oven into the run below the hob.
          block(x,.46,d/2-.035,face-.015,.697,.062,0x525d65,metal);
          block(x,.422,d/2-.003,face-.054,.446,.007,ink,metal);
          block(x,.396,d/2+.001,face-.133,.26,.003,0x32414a,metal);
          block(x,.615,d/2+.003,face-.103,.029,.023,chrome,metal);
          for (const side of [-1,1]) block(x+side*face*.339,.734,d/2+.002,.051,.051,.024,ink,metal);
          if (lit) glow(x,.735,d/2+.002,.087,.024,.009,[.24,1.3,1.2]);
          continue;
        }
        block(x, (top+.105)/2, d/2-.032, face-.014, top-.127, .041, oak, shop ? slats : wood);
        if (!shop) block(x, top-.105, d/2-.008, .26, .018, .016, brass, metal);
      }
      if (shop) {
        monitor(h,lit);
        plant(w*.33,h,0,.18,.46);
        glow(0,h-.075,d/2-.014,w-.05,.016,.02);
        break;
      }
      const upper = INTERIOR.cupboard;
      for (let k = 0; k < unit; k++) {
        const x = -w/2 + (k+.5) * face;
        block(x, upper.y, -d/2+upper.d/2, face-.012, upper.h, upper.d, k === 0 ? oak : sand, k === 0 ? slats : FINISH.paint);
        block(x, upper.y-.29, -d/2+upper.d, .19, .014, .024, ink, metal);
      }
      const clearance = upper.y-upper.h/2-h;
      block(0,h+clearance/2,-d/2+.009,w-.018,clearance,.018,lit ? 0xb6c8bd : 0x9aa8a4,FINISH.backsplash);
      if (lit) {
        glow(0, upper.y-upper.h/2-.008, -d/2+.21, w-.08, .015, .08);
        // Fade the task light down the tile over the worktop.
        const n = [Math.sin(f.yaw),0,Math.cos(f.yaw)], height = h+clearance;
        const face = (x,dy) => pos(x,height-dy,-d/2+.021);
        surfaces.quad(face(-w*.495,.17),face(w*.495,.17),face(w*.495,0),face(-w*.495,0),
          p => p.y-floor.y > height-.01 ? [1.8,1.16,.48,FINISH.backsplash] : shade(0xb6c8bd,FINISH.backsplash)(p,n), n);
      }
      const x = -w*.235;
      block(x, h+.004, .016, .54, .008, .36, chrome, metal);
      block(x, h+.01, .016, .47, .009, .29, 0x54636a, metal);
      faucet(x,h,-.203);
      const hob = w*.5-1.5*face;
      block(hob, h+.008, 0, .57, .016, .44, ink, metal);
      for (const k of [-1,1]) for (const j of [-1,1]) {
        vessel(hob+.138*k,h+.017,.104*j,[[0,.09],[0,.08,chrome,metal],[0,0,0x333a41,metal]],10);
      }
      block(hob,upper.y-upper.h/2-.025,-.032,face,.056,.465,0x728084,metal);
      if (lit) glow(hob,upper.y-upper.h/2-.055,.155,face*.69,.014,.029);
      for (const j of [0,1]) {
        const rise = .12 + j*.067;
        vessel(-w*.42,h,.086-j*.165,[[0,.063],[rise,.063,j ? accent : ivory,ceramic],
          [rise+.02,.064,oak,wood],[rise+.02,0,oak,wood]]);
      }
      block(-.15,h+.165,-.258,.208,.327,.034,0xbf8959,wood);
      block(-.15,h+.349,-.258,.069,.058,.034,0xbf8959,wood);
      plant(w*.40,h,-.08,.105,.31,accent);
      break;
    }
    case 'table':
      rug(w+.96,d+1.04);
      legs(walnut, wood, h-.06, .07, .122);
      soft(0, h-.04, 0, w, .08, d, .063, oak, wood);
      plant(-.15,h,-.04,.136,.37);
      block(.205,h+.018,.068,.235,.036,.292,accent,cloth,.19);
      block(.205,h+.024,.068,.225,.018,.295,sand,0,.19);
      // Foil spine and a printed band on the book.
      block(.103,h+.037,.088,.014,.004,.292,brass,metal,.19);
      for (const n of [0,1,2]) {
        const dz = -.087+n*.018;
        block(.219+dz*.189,h+.037,.066+dz*.982,.126-.024*n,.003,.009,ivory,0,.19);
      }
      if (zone.kind === 'living') {
        vessel(-.412,h,.169,[[0,.064],[.084,.066,ink,ceramic],[.09,.065,brass,metal],[.09,0,sand]]);
        if (lit) glow(-.412,h+.1,.169,.011,.032,.011,[3.1,1.3,.27]);
      }
      mug(.392,h,-.16);
      break;
    case 'desk':
      block(0, h-.029, 0, w, .058, d, oak, wood);
      for (const k of [-1,1]) {
        block(k*(w/2-.10), .025, 0, .075, .05, d-.04, ink, metal);
        block(k*(w/2-.10), h*.5, -.035, .06, h-.08, .085, ink, metal);
      }
      block(0,h-.23,-d/2+.067,w-.16,.27,.025,ink,metal);
      // When nobody is seated, tuck the chair into the desk footprint.
      if (!occupied) {
        const { seat, back } = INTERIOR.chair;
        soft(0,seat-.043,d/2-.25,.46,.086,.43,.055,ink);
        block(0,seat/2-.03,d/2-.25,.061,seat-.06,.061,chrome,metal);
        for (const k of [-1,1]) block(0,.034,d/2-.25,.51,.056,.047,ink,metal,k*.7854);
        soft(0,(back+seat)/2,d/2-.022,.455,back-seat,.054,.021,0x334047);
      }
      monitor(h,lit && (occupied || hash(f.id)%3 !== 0));
      block(0,h+.01,d/2-.137,.42,.02,.14,ink,metal);
      for (let i=0;i<4;i++) block(-.024,h+.023,d/2-.18+i*.029,.325,.007,.018,0x5f6469);
      mug(.38,h,.095);
      if (hash(seed + f.id) % 3 === 0) plant(-.44,h,-.13,.105,.286);
      else {
        for (let i=0;i<3;i++) block(-.446,h+.018+i*.038,-.075,.203,.036,.285,books[(id+i)%6],cloth,.09*i);
      }
      // Cable tray and padded privacy screen behind the display.
      block(0,h+.117,-d/2+.021,w-.09,.352,.038,accent,cloth);
      block(0,h-.141,-d/2+.115,w-.18,.054,.096,ink,metal);
      break;
    case 'reception':
      block(0, .065, 0, w-.12, .13, d-.09, ink, metal);
      block(0, h/2+.03, 0, w-.04, h-.18, d-.04, oak, slats);
      block(0, h-.045, 0, w, .09, d, ivory, marble);
      block(0, h*.63, d/2-.015, w-.04, .047, .016, brass, metal);
      if (lit) glow(0, .143, d/2-.014, w-.07, .022, .013);
      monitor(h,lit);
      plant(-.8,h,0,.186,.51,ink);
      block(-.18,h+.072,.15,.37,.144,.06,ink,metal);
      block(-.18,h+.106,.183,.269,.016,.01,brass,metal);
      break;
    case 'plant':
      plant(0,0,0, Math.min(w,d)/2,h,ink);
      break;
    case 'planter':
      block(0,.106,0,w-.14,.21,d-.14,ink,metal);
      soft(0,.305,0,w,.266,d,.08,oak,wood);
      block(0,.515,-.216,w-.12,.17,.463,ink,metal);
      for (const k of [-2,-1,0,1,2]) plant(k*.52,.365,-.212,.24,.94+.13*Math.cos(k*2.3),ink);
      for (const k of [-1,1]) soft(k*.67,.477,.252,1.31,.084,.4,.048,accent);
      if (lit) glow(0,.153,.433,w-.26,.022,.026);
      break;
    case 'shelf': {
      const tiers = Math.floor(h/.37), gap = h / tiers;
      block(0,h/2,-d/2+.021,w,h,.042,walnut,wood);
      for (const k of [-1,1]) block(k * (w/2-.025),h/2,0,.05,h,d,oak,wood);
      for (let i=0; i<=tiers; i++) {
        const base = .055 + i * (gap - .055/tiers);
        block(0,base-.026,0,w-.09,.052,d,oak,wood);
        if (i === tiers) continue;
        if (lit && zone.kind === 'shop') glow(0,base+gap-.082,d*.35,w-.14,.014,.03);
        const count = Math.floor((w-.14)/(zone.kind === 'shop' ? .225 : .114));
        const unit = (w-.14)/count;
        for (let j=0; j<count; j++) {
          const n = hash(seed + f.id + i + '-' + j);
          if (n % 9 === 0) continue;
          const size = gap * (.46 + (n % 10) * .031), x = (j - (count-1)*.5)*unit;
          block(x,base+size/2,0,unit*.92,size,d*.69,books[n%books.length],cloth);
          block(x,base+size*.71,d*.35,unit*.72,size*.106,.008,n%2 ? sand : brass);
        }
      }
      break;
    }
    case 'wardrobe':
      block(0, h/2, -.035, w, h, d-.07, walnut, wood);
      for (const k of [-1,1]) {
        block(k*w*.25,h/2+.03,d/2-.048,w*.49,h-.115,.065,oak,k===1 ? wood : slats);
        block(k*.047,h*.48,d/2-.013,.016,.36,.026,brass,metal);
      }
      break;
    case 'mailboxes':
      block(0,h/2,-.024,w,h,d-.048,ink,metal);
      for (let i=0; i<4; i++) for (let j=0; j<6; j++) {
        const x = (i-1.5)*(w-.06)/4, y = .1 + (j+.5)*(h-.15)/6;
        block(x,y,d/2-.035,.322,.224,.047, j%2===0 ? 0x826955 : 0xa0866a,metal);
        block(x,y+.048,d/2-.009,.228,.023,.009,ink);
        block(x+.076,y-.048,d/2-.007,.078,.039,.01,sand);
      }
      break;
    case 'bench':
      for (const k of [-1,1]) block(k*(w/2-.19),.2,0,.065,.40,d*.84,ink,metal);
      for (let i=0; i<5; i++) block(0,h-.035,(i-2)*d*.2,w,.07,d*.17,oak,wood);
      break;
    case 'display':
      block(0,h*.45,0,w-.12,h*.9,d-.14,oak,slats);
      block(0,h-.04,0,w,.08,d,ivory,marble);
      for (let i=0; i<3; i++) for (const k of [-1,1]) {
        const n = hash(seed + f.id + i + k);
        parcel((i-1)*.41,h,k*.175,.32,.155+.032*(n%4),.26,books[n%books.length]);
      }
      if (lit) for (const k of [-1,1]) glow(0,h-.09,k*(d/2-.07),w-.19,.019,.014);
      break;
    case 'sink':
      block(0,h*.46,-.016,w-.05,h*.90,d-.046,oak,wood);
      block(0,h-.054,0,w,.108,d,ivory,ceramic);
      soft(0,h,.025,w-.11,.009,d-.17,.084,0x9fbbbe,ceramic);
      faucet(0,h,-d/2+.043);
      block(.174,h*.475,d/2-.026,.126,.024,.03,brass,metal);
      vessel(-.208,h,-.147,[[0,.034],[.119,.034,0x35716e,ceramic],[.143,.017,brass,metal],[.15,0,ink]],8);
      block(-.189,h+.157,-.147,.064,.017,.016,brass,metal);
      break;
    case 'tub':
      block(0,h*.45,0,w-.03,.90*h,d-.024,ivory,ceramic);
      soft(0,h*.904,0,w-.14,.012,d-.13,.108,0x659c9d,FINISH.water);
      for (const k of [-1,1]) {
        block(k*(w/2-.04),h-.036,0,.08,.072,d,ivory,ceramic);
        block(0,h-.036,k*(d/2-.037),w-.16,.072,.074,ivory,ceramic);
      }
      faucet(w*.32,h,-d/2+.048);
      for (const k of [-1,1]) {
        const x = -.561+k*.053, height = .127+.024*k;
        vessel(x,h,-d/2+.037,[[0,.032],[height,.032,k===1?0x467b70:0x985a3c,ceramic],
          [height+.016,.02,brass,metal],[height+.046,.019,ink],[height+.046,0,ink]],8);
        block(x,h+.068,-d/2+.071,.044,.04,.006,ivory);
        block(w*.32+k*.118,h+.022,-d/2+.042,.055,.044,.052,brass,metal);
      }
      block(0,.08,d/2-.011,w-.04,.037,.012,brass,metal);
      break;
    case 'toilet':
      soft(0,.19,.092,w*.74,.38,d*.56,.118,ivory,ceramic);
      soft(0,h-.049,.091,w,.098,d*.74,.143,ivory,ceramic);
      block(0,.42,-d/2+.089,w-.03,.706,.178,ivory,ceramic);
      block(.13,.69,-d/2+.182,.061,.024,.023,chrome,metal);
      break;
    case 'crate':
      parcel(0,.015,0,w-.013,h-.03,d-.016,oak);
      break;
    case 'rack':
      legs(0x496173,metal,h,.10,.055);
      for (let i=0; i<3; i++) {
        const y = .16 + i*.96;
        block(0,y,0,w,.095,d,0xc97439,metal);
        for (let k=-1; k<=1; k++) parcel(k*1.12,y+.05,0,.96,.5+.07*((i+k+1)%3),d-.25,i%2 ? oak : 0x998d75);
      }
      break;
  }
}
