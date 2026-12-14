import * as THREE from 'three';
import { hash } from './building-design.js';
import { INTERIOR } from './interior-plan.js';
import { FINISH } from './interior-materials.js';

const graphite = 0x272e33, gold = 0xe0aa67, bronze = 0x986443;
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ- ';
// The art sheet and the sign alphabet share one canvas and one floor draw.
// There is a crop on each print to keep neighbouring artwork out of mip edges.
const atlasSize = 1536, letters = 1024;
export function interiorGraphics() {
  if (typeof document === 'undefined') return { map: new THREE.DataTexture(new Uint8Array([255,255,255,255]),1,1) };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = atlasSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { map: new THREE.Texture() };
  ctx.fillStyle = '#152026'; ctx.fillRect(0,0,atlasSize,atlasSize);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold 82px sans-serif';
  ctx.fillStyle = '#fff3d2';
  [...alphabet].forEach((ch,i) => ctx.fillText(ch,(i%10+.5)*102, letters+50+Math.floor(i/10)*102, 84));
  const map = new THREE.CanvasTexture(canvas);
  map.name = 'Interior prints and letters'; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const ready = new THREE.ImageLoader().loadAsync(`${import.meta.env?.BASE_URL ?? '/'}textures/bay-prints.webp`)
    .then(image => { ctx.drawImage(image,0,0,atlasSize,letters); map.needsUpdate = true; })
    .catch(() => { // Retain the lettering and a colour field if the prints are unavailable.
      for (let i=0; i<9; i++) {
        ctx.fillStyle = ['#d6854a','#39546a','#b07868'][i%3];
        ctx.fillRect((i%3)*512,Math.floor(i/3)*letters/3,512,letters/3);
      }
      map.needsUpdate = true;
    });
  return { map, ready };
}

const color = new THREE.Color();
export function interiorDetail(plan, floor, surfaces, fixtures, graphics, shadeFor) {
  const { y, template, ceiling } = floor, height = ceiling - y;
  const lit = new Set(floor.rooms.filter(r => r.lit).map(r => r.local));
  const building = hash(plan.id);
  const wood = [0x9d6741,0x73513c,0x9f653e,0x77483a][building%4];
  const stone = [0x203f3e,0x263844,0x414246,0x433038][(building >> 8) & 3];
  const linen = [0xcb9e78,0x548586,0x8b8289,0xb5a283][(building >> 4) & 3];
  const dado = [0x708577,0x657680,0x9c785c,0x7a7561][(building >> 10) & 3];
  const painted = new Set();
  let picture = hash(plan.id + ':gallery:' + floor.level) % 9;
  const finish = (zone, hex, kind) => {
    color.setHex(hex);
    return shadeFor(zone, [color.r, color.g, color.b], kind);
  };
  // Match the tenant shown on the street. The lettering is batched with
  // the other graphics and uses the same local axes as its support.
  const name = (center, axis, up, maxWidth) => {
    if (!plan.name) return;
    const title = plan.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const size = Math.min(.165,maxWidth/title.length);
    [...title].forEach((ch,i)=>{
      const glyph = alphabet.indexOf(ch);
      if (glyph < 0) return;
      for (const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]) {
        const dx = (i+u-title.length*.5)*size, dy = (v-.5)*size*1.17;
        graphics.vertex(center.x+dx*axis.x+dy*up.x, center.y+dy*up.y, center.z+dx*axis.z+dy*up.z,
          [1.3,1.04,.74], (glyph%10*102+4+u*94)/atlasSize, 1-(letters+Math.floor(glyph/10)*102+4+(1-v)*94)/atlasSize);
      }
    });
  };
  function deskSign(f) {
    const s = Math.sin(f.yaw), c = Math.cos(f.yaw);
    name({x:f.x+s*f.d*.5,y:y+f.h*.63,z:f.z+c*f.d*.5},{x:c,z:-s},{x:0,y:1,z:0},f.w*.71);
  }

  // Face coordinates are metres along the segment, height above this floor,
  // and distance into the room. The same routine fits both sides of a partition.
  function wall(a, b, zone, side, depth, openings) {
    if (!zone || zone.kind === 'shaft' || zone.kind === 'void') return;
    const length = Math.hypot(b.x-a.x,b.z-a.z);
    if (length < .04) return;
    const ux = (b.x-a.x)/length, uz = (b.z-a.z)/length;
    const nx = -uz*side, nz = ux*side, yaw = Math.atan2(nx,nz);
    const point = (at, h, off) => ({ x:a.x+ux*at+nx*(depth+off), y:y+h, z:a.z+uz*at+nz*(depth+off) });
    for (const batch of [surfaces, fixtures, graphics]) {
      batch.offsetX = -nx * .046; batch.offsetZ = -nz * .046;
    }
    const publicRoom = ['lobby','landing','shop','lift'].includes(zone.kind);
    const home = ['bedroom','living','studio'].includes(zone.kind);
    const on = lit.has(zone.room), frame = publicRoom ? graphite : 0x503c31;
    const panel = (at, h, w, size, off, tint, type = FINISH.paint, uv = null) => {
      const left = at - w/2*side, right = at + w/2*side;
      const shade = finish(zone.id,tint,type), n = [nx,0,nz];
      surfaces.quad(point(left,h-size/2,off), point(right,h-size/2,off), point(right,h+size/2,off), point(left,h+size/2,off), p => shade(p,n),n,uv);
    };
    const bar = (at,h,w,size,off,d,tint,type = FINISH.metal) => {
      const p = point(at,h,off);
      surfaces.box(p.x,p.y,p.z,w,size,d,yaw,finish(zone.id,tint,type));
    };
    const line = (at,h,w,size,off) => {
      if (!on) return;
      fixtures.quad(point(at-w/2,h-size/2,off),point(at+w/2,h-size/2,off),point(at+w/2,h+size/2,off),point(at-w/2,h+size/2,off),() => [1.75,1.01,.47]);
    };
    const print = (at,h,w,size,off,px,py,span,light,rows = span) => {
      for (const [u,v] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]) {
        const p = point(at+(u-.5)*w*side,h+(v-.5)*size,off);
        graphics.vertex(p.x,p.y,p.z,light,(px+3+u*(span-6))/atlasSize,1-(py+3+(1-v)*(rows-6))/atlasSize);
      }
    };
    const label = (at,h,text,size) => {
      const chars = [...text], spacing = size*.84;
      bar(at,h,spacing*chars.length+.14,size+.065,.018,.031,graphite);
      chars.forEach((ch,i) => {
        const index = alphabet.indexOf(ch);
        if (index >= 0) print(at+(i-(chars.length-1)/2)*spacing*side,h,spacing+.001,size,.035,index%10*102,letters+Math.floor(index/10)*102,102,[1.55,1.38,1.14]);
      });
    };
    const sconce = mid => {
      bar(mid,1.87,.145,.29,.021,.036,graphite);
      for (const k of [-1,1]) bar(mid,1.87+k*.23,.094,.062,.049,.065,gold);
      if (on) {
        const pos = point(mid,1.87,.052);
        fixtures.box(pos.x,pos.y,pos.z,.077,.409,.057,yaw,()=>[3.6,2.18,.94]);
      } else bar(mid,1.87,.077,.409,.052,.057,0xf4e7cc);
    };
    // Use the actual wall-facing footprint of each fixture. Place fittings
    // only where there is solid wall behind it, leaving the glazing clear.
    const fittings = home || zone.kind === 'bath' ? template.furniture.filter(f =>
      f.zone === zone.id && f.mode === 'wall' && Math.cos(f.yaw-yaw) > .99 &&
      Math.abs((f.x-a.x)*nx+(f.z-a.z)*nz-depth-f.d/2) < .06
    ).map(f => ({ item:f.item, w:f.w, at:(f.x-a.x)*ux+(f.z-a.z)*uz })) : [];
    const lowerWall = (mid, w, h) => {
      panel(mid,h/2,w,h,.004,dado,FINISH.paint);
      panel(mid,h-.043,w,.054,.009,wood,FINISH.wood);
      panel(mid,h-.01,w,.012,.01,bronze,FINISH.metal);
      const bays = Math.max(1, Math.round(w/.64));
      for (let i=0; i<bays; i++) {
        const u = mid + w*((i+.5)/bays-.5);
        panel(u,h/2+.038,w/bays-.064,h-.29,.008,dado,FINISH.cloth);
      }
    };
    const solid = (start, end) => {
      const w = end-start, mid = (start+end)/2;
      if (w < .07) return;
      panel(mid,.077,w,.146,.009,frame,FINISH.wood);
      if (home && w > .18) lowerWall(mid,w,.92);
      for (const fit of fittings) {
        const u = fit.at;
        if (u < start+.2 || u > end-.2) continue;
        if (fit.item === 'sink') {
          const wide = Math.min(fit.w-.03, 2*Math.min(u-start,end-u)-.03);
          bar(u,1.611,wide,.81,.046,.09,wood,FINISH.slats);
          bar(u,1.216,wide+.018,.042,.077,.145,gold);
          line(u,1.193,wide-.03,.017,.139);
          for (const s of [-1,1]) line(u+s*(wide/2-.038),1.63,.024,.699,.093);
        } else if (fit.item === 'tub' && u > start+.51 && u < end-.51) {
          // Over-bath brass rail and a folded cotton towel.
          for (const s of [-1,1]) bar(u+s*.437,1.63,.043,.04,.052,.096,bronze);
          bar(u,1.63,.9,.032,.091,.033,gold);
          bar(u-.103,1.319,.444,.665,.108,.056,0xffeed1,FINISH.cloth);
          for (const h of [1.043,1.09]) panel(u-.103,h,.444,.018,.138,dado,FINISH.cloth);
          bar(u+.239,1.395,.194,.511,.108,.055,dado,FINISH.cloth);
        } else if (fit.item === 'bed' && u > start+.69 && u < end-.69) {
          const wide = Math.min(fit.w, 2*Math.min(u-start,end-u)-.03);
          panel(u,1.89,wide,1.98,.012,wood,on ? FINISH.cove : FINISH.slats);
          line(u,2.88,wide,.029,.019);
          for (const k of [-1,1]) {
            const x = u + k * (wide*.5-.094);
            bar(x,1.145,.104,.136,.044,.064,graphite);
            bar(x,1.145,.063,.057,.097,.105,gold);
            line(x,1.125,.056,.024,.151);
          }
        }
      }
      if (publicRoom) {
        panel(mid,.17,w,.022,.009,gold,FINISH.metal);
        if (w > .5) {
          const narrow = w > .8 && w < 1.72 && zone.kind !== 'lift';
          panel(mid,1.54,w-.02,2.704,.005,wood,narrow && on ? FINISH.sconce : on ? FINISH.cove : FINISH.slats,
            [-w*.5,0,w*.5,2.704]);
          panel(mid,.575,w-.025,.77,.008,stone,FINISH.marble);
          bar(mid,.982,w-.025,.025,.019,.038,gold);
          for (const k of [-1,1]) panel(mid+k*(w/2-.062),1.95,.024,1.85,.009,bronze,FINISH.metal);
          line(mid,2.88,w-.04,.024,.012);
          if (narrow) { sconce(mid); return; }
        }
      }
      if (w < 1.65 || height < 2.5 || !['lobby','landing','living','bedroom','studio','office','meeting','shop'].includes(zone.kind)) return;
      const publicSpace = publicRoom || zone.kind === 'office';
      const seatWall = fittings.some(f => ['bed','sofa'].includes(f.item) && Math.abs(f.at-mid) < w*.44);
      if (!seatWall && painted.has(zone.id) && (!publicSpace || w < 3.8)) return;
      const wide = Math.min(w-(publicRoom ? .63 : .32), publicSpace ? 1.96 : 1.52), tall = wide*.65, cy = publicSpace || seatWall ? 1.87 : 1.68;
      if (template.furniture.some(f => {
        if (f.zone !== zone.id || (f.h < 1.05 && f.item !== 'counter')) return false;
        const along = (f.x-a.x)*ux + (f.z-a.z)*uz;
        return Math.abs(along-mid) < (wide+f.w)/2 && (f.x-a.x)*nx+(f.z-a.z)*nz < f.d+.18;
      })) return;
      painted.add(zone.id);
      bar(mid,cy,wide,tall,.021,.04,publicRoom ? gold : frame,FINISH.wood);
      panel(mid,cy,wide-.046,tall-.046,.042,0xffedcb);
      const variant = picture++ % 9, brightness = on ? 1.18 : .17;
      print(mid,cy,wide-.16,tall-.16,.044,variant%3*512+5, Math.floor(variant/3)*letters/3+5,
        502,[brightness,brightness*.94,brightness*.85],letters/3-10);
      if (publicSpace || seatWall) {
        bar(mid,cy+tall/2+.095,wide*.66,.056,.03,.044,graphite);
        line(mid,cy+tall/2+.072,wide*.62,.016,.054);
      }
    };
    let cursor = 0;
    for (const o of openings) {
      solid(cursor,o.from);
      const mid = (o.from+o.to)/2, w = o.to-o.from;
      if (o.window) {
        const head = o.top, sill = o.bottom;
        if (publicRoom && sill > .21) {
          panel(mid,sill*.5,w,sill,.007,stone,FINISH.marble);
          panel(mid,.17,w,.022,.01,gold,FINISH.metal);
        }
        if (home && sill > .4 && w > .18) lowerWall(mid,w,Math.min(.92,sill-.035));
        const trim = finish(zone.id,graphite,FINISH.metal);
        for (const at of [o.from,o.to]) {
          const p = point(at,(sill+head)/2,-.225);
          surfaces.box(p.x,p.y,p.z,.049,head-sill,.094,yaw,trim);
        }
        if (sill > .2) {
          bar(mid,sill-.019,w+.048,.045,-.107,.266,publicRoom ? bronze : wood,FINISH.wood);
          panel(mid,.077,w,.146,.009,frame,FINISH.wood);
        }
        bar(mid,head-.026,w,.052,-.228,.08,graphite);
        if (head-sill > 2.15 && zone.kind !== 'hall') bar(mid,head-.42,w,.034,-.236,.037,graphite);
        if (w > .83 && head-sill > 1.2 && ['bedroom','living','studio'].includes(zone.kind)) {
          // Gathered linen beside the reveals, leaving the centre clear.
          const rail = Math.min(height-.16,head+.13);
          bar(mid,rail,w+.08,.038,.045,.039,bronze);
          const folds = Math.min(.19,w*.12), foot = sill+.035;
          const tint = finish(zone.id,linen,FINISH.cloth);
          for (const k of [-1,1]) {
            const base = mid + k * (w/2-.016);
            for (let i=0; i<8; i++) {
              const p = (j,h) => point(base-k*folds*j/8,h,j%2 ? .061 : .016);
              const n = [nx,.06,nz];
              surfaces.quad(p(i,foot),p(i+1,foot),p(i+1,rail),p(i,rail), v => {
                const q = tint(v,n), f = i%2 ? 1.25 : .57;
                return [q[0]*f,q[1]*f,q[2]*f,q[3]];
              },n);
            }
          }
        } else if (w > 1.2 && head-sill > 1.8 && ['meeting','office'].includes(zone.kind)) {
          bar(mid,head-.041,w,.082,-.063,.105,graphite);
          const blades = 3 + hash(plan.id + zone.id + mid) % 5;
          for (let i=0;i<blades;i++) bar(mid,head-.12-i*.058,w-.02,.026,-.07,.08,0xb7b7ae);
        }
      } else {
        const lift = template.doors.find(d => d.id === o.door)?.kind === 'lift';
        const tint = lift || o.entrance ? graphite : frame;
        for (const at of [o.from-.038,o.to+.038]) bar(at,o.top/2,.078,o.top,.011,.051,tint);
        bar(mid,o.top+.041,w+.155,.082,.011,.051,tint);
        if (publicRoom && o.top+.35 < height) {
          const door = template.doors.find(d => d.id === o.door);
          const unit = floor.rooms.find(r => r.unit && door?.rooms.includes(r.local))?.unit.split('/').at(-1);
          const text = o.entrance ? 'EXIT' : lift ? 'LIFT ' + floor.label : unit;
          if (text) label(mid,o.top+.224,text,.135);
        }
        if (o.entrance && zone.kind === 'lobby') {
          const width = Math.min(2.6,w+.36);
          const pad = (wide,deep,dy,tint,type) => {
            const p = point(mid,dy,.79);
            surfaces.box(p.x,p.y,p.z,wide,.003,deep,yaw,finish(zone.id,tint,type));
          };
          pad(width,1.21,.006,bronze,FINISH.metal);
          pad(width-.047,1.16,.01,graphite,FINISH.cloth);
          name(point(mid,.013,.79),{x:-ux*side,z:-uz*side},{x:nx,y:0,z:nz},width*.73);
        }
      }
      cursor = o.to;
    }
    solid(cursor,length);
    if (height > 2.57 && zone.kind !== 'stair') {
      const top = Math.min(height,4.7);
      if (!openings.some(o => o.top > top-.142)) {
        panel(length/2,top-.059,length,.113,.009,publicRoom ? graphite : 0x978a79);
        if (publicRoom || zone.kind === 'office') line(length/2,top-.104,length-.024,.023,.011);
        if (publicRoom && length > 1.1) {
          bar(length/2,top-.051,length,.095,.097,.194,wood,FINISH.wood);
          bar(length/2,top-.103,length,.016,.092,.18,graphite);
          line(length/2,top-.083,length-.04,.02,.196);
        }
      }
    }
    for (const batch of [surfaces, fixtures, graphics]) batch.offsetX = batch.offsetZ = 0;
  }

  function lamp(l, zone) {
    const on = lit.has(l.room), half = l.half, yy = l.y-.01;
    const glow = on ? (['office','hall','lift'].includes(zone.kind) ? [2.2,2.2,2.1] : [2.4,1.62,.92]) : [.12,.13,.14];
    const trim = finish(l.zone,graphite,FINISH.metal);
    const panel = (y, w, d) => fixtures.quad({ x:l.x-w,y,z:l.z-d },{ x:l.x+w,y,z:l.z-d },{ x:l.x+w,y,z:l.z+d },{ x:l.x-w,y,z:l.z+d },()=>glow);
    const office = zone.kind === 'office';
    const pendant = ['lobby','shop','living','studio','meeting'].includes(zone.kind) && yy-y > 3;
    const w = pendant ? .10 : half, d = pendant ? .10 : zone.kind === 'office' ? half*.35 : half;
    surfaces.box(l.x,yy+.002,l.z,w*2+.058,.003,d*2+.058,0,trim);
    panel(yy,w,d);
    if (office && yy-y > 3) {
      // Suspended linear task lighting. Keep the housing inside the
      // clear area that the floor plan reserves for this light.
      const width = half*2;
      for (const side of [-1,1]) {
        surfaces.box(l.x+side*width*.39,yy-.156,l.z,.012,.31,.012,0,trim);
      }
      surfaces.box(l.x,yy-.314,l.z,width,.068,.085,0,trim);
      panel(yy-.349,half-.012,.037);
    }
    if (!pendant) return;
    const fall = Math.min(.56, yy-y-2.56), radius = half*.96, segments = 12, length = 2*radius*Math.tan(Math.PI/segments);
    surfaces.box(l.x, yy-fall/2, l.z, .023,fall,.023,0,trim);
    const brass = finish(l.zone,gold,FINISH.metal);
    const ring = zone.kind === 'lobby' || zone.kind === 'meeting';
    for (let i=0; i<segments; i++) {
      const r = i*2*Math.PI/segments;
      const at = (u,v) => ({ x:l.x+radius*Math.sin(r)+u*Math.cos(r), y:yy-fall+v,z:l.z+radius*Math.cos(r)-u*Math.sin(r) });
      const a = at(-length/2,0), b = at(length/2,0);
      surfaces.quad(a,b,at(length/2,.107),at(-length/2,.107),p => brass(p,[Math.sin(r),0,Math.cos(r)]),[0,0,1]);
      if (ring) {
        // Second floating brass hoop, with a luminous inner edge.
        const outer = (u,h) => ({x:l.x+1.48*(u*Math.cos(r)+radius*Math.sin(r)), y:yy-fall+h,
          z:l.z+1.48*(radius*Math.cos(r)-u*Math.sin(r))});
        const hoop = (h,v,batch,tint) => batch.quad(outer(-length/2,h),outer(length/2,h),outer(length/2,v),outer(-length/2,v),tint);
        hoop(.122,.161,surfaces,brass);
        hoop(.103,.122,fixtures,()=>glow);
        if (i%4 === 0) {
          const p = outer(0,.16);
          surfaces.box(p.x,yy-(fall-.16)/2,p.z,.01,fall-.16,.01,0,trim);
        }
      }
      fixtures.quad(a,b,at(length/2,-.028),at(-length/2,-.028),()=>glow);
      const c = { x:l.x, y:yy-fall-.026, z:l.z };
      for (const p of [c,at(length/2,-.026),at(-length/2,-.026)]) fixtures.vertex(p.x,p.y,p.z,glow);
    }
  }
  function stairDetails(s, zone, steps) {
    const middle = (s.divider.x0+s.divider.x1)/2;
    const stone = finish(zone,graphite,FINISH.metal), trim = finish(zone,gold,FINISH.metal);
    const width = s.up.x1 - s.up.x0;
    for (const lane of [s.up, s.down]) {
      const x = (lane.x0+lane.x1)/2, dir = Math.sign(x-middle);
      const rise = INTERIOR.stair.rise, start = lane === s.up ? s.near : s.far;
      const end = lane === s.up ? s.far : s.near, base = y + (lane === s.up ? 0 : rise);
      const at = (i,dx,dy) => ({ x:x+dx, y:base+rise*i+dy, z:start+(end-start)*i });
      // Tread nosings, a marker every third step and a continuous rail on
      // the divider side. Everything stays outside the centre of the lane.
      for (let i=0; i<steps; i++) {
        const p = at(i/steps,0,rise/steps-.018);
        surfaces.box(x,p.y,p.z,width-.06,.04,.045,0,stone);
        if (i%3 === 0) fixtures.box(x,p.y-.02,p.z,width-.36,.012,.047,0,()=>[1.7,1.1,.55]);
      }
      const offset = -dir*(width/2-.115);
      for (const t of [.075,.5,.925]) {
        const p = at(t,offset-dir*.054,.875);
        surfaces.box(p.x,p.y,p.z,.119,.04,.04,0,stone);
      }
      for (const k of [-1,1]) {
        const point = (t,v) => at(t,offset+k*.028,v);
        surfaces.quad(point(0,.85),point(1,.85),point(1,.92),point(0,.92),p=>trim(p,[k,0,0]),[k,0,0]);
        const edge = (t,u) => at(t,offset+u,.885+k*.035);
        surfaces.quad(edge(0,-.028),edge(1,-.028),edge(1,.028),edge(0,.028),p=>trim(p,[0,k,0]));
      }
    }
  }
  return { wall, lamp, stairDetails, deskSign };
}
