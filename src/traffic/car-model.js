import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { material, part } from '../core/mesh-kit.js';

// Consolidate static model parts by material to keep draw calls affordable on phones.
function mergeParts(group) {
  const buckets = new Map();
  for (const mesh of [...group.children]) {
    if (!mesh.isMesh) continue;
    mesh.updateMatrix();
    const geometry = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()).applyMatrix4(mesh.matrix);
    if (!buckets.has(mesh.material)) buckets.set(mesh.material, []);
    buckets.get(mesh.material).push(geometry); group.remove(mesh);
  }
  for (const [mat, geometries] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries), mat);
    mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
    geometries.forEach(geometry => geometry.dispose());
  }
}


// Folded bodywork built from chamfered cross-sections, ordered nose to tail.
// The car points down -Z, matching steering, wheel animation and parked spawns.
function carShell(parent, sections, mat, bevel = .1) {
  const positions = [], uvs = [], indices = [];
  for (const [i, [z, w, bottom, top]] of sections.entries()) {
    const cut = Math.min(bevel, (top - bottom) / 3);
    for (const [j, [x, y]] of [[-w + bevel, bottom], [w - bevel, bottom], [w, bottom + cut], [w, top - cut], [w - bevel, top], [-w + bevel, top], [-w, top - cut], [-w, bottom + cut]].entries()) {
      positions.push(x, y, z); uvs.push(j / 7, i / (sections.length - 1));
    }
    if (i) for (let j = 0; j < 8; j++) {
      const a = (i - 1) * 8 + j, b = (i - 1) * 8 + (j + 1) % 8;
      indices.push(a, b, b + 8, a, b + 8, a + 8);
    }
  }
  const end = (sections.length - 1) * 8;
  for (let i = 1; i < 7; i++) indices.push(0, i + 1, i, end, end + i, end + i + 1);
  const source = new THREE.BufferGeometry();
  source.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  source.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); source.setIndex(indices);
  const geometry = source.toNonIndexed(); geometry.computeVertexNormals(); source.dispose();
  const mesh = new THREE.Mesh(geometry, mat); parent.add(mesh); return mesh;
}

const physicalCache = new Map();
function physicalMaterial(key, options) {
  if (!physicalCache.has(key)) physicalCache.set(key, new THREE.MeshPhysicalMaterial(options));
  return physicalCache.get(key);
}

let carTextures = null;
function getCarTextures() {
  if (carTextures) return carTextures;
  const size = 128;
  const hash = (x, y, s) => {
    let h = Math.imul(x + s, 374761393) + Math.imul(y + s, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  // Fine automotive metallic flake normal map (subtle sparkle beneath clearcoat)
  const flakeN = new Uint8Array(size * size * 4);
  const flakeR = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (y * size + x) * 4;
    const fx = (hash(x, y, 13) - 0.5) * 0.24;
    const fy = (hash(x, y, 29) - 0.5) * 0.24;
    const inv = 1 / Math.hypot(fx, fy, 1);
    flakeN[at] = Math.round((fx * inv * 0.5 + 0.5) * 255);
    flakeN[at + 1] = Math.round((fy * inv * 0.5 + 0.5) * 255);
    flakeN[at + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    flakeN[at + 3] = 255;
    const r = Math.round(32 + hash(x, y, 47) * 28);
    flakeR[at] = flakeR[at + 1] = flakeR[at + 2] = r;
    flakeR[at + 3] = 255;
  }
  // Sculpted tyre tread + vulcanized rubber micro-grain normal map
  const treadH = new Float32Array(size * size);
  const tyreR = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const rib = Math.sin((x / size) * Math.PI * 16) * 0.35;
    const chevron = Math.sin(((y / size) * 24 + Math.abs(x / size - 0.5) * 8) * Math.PI * 2) * 0.45;
    const grain = (hash(x, y, 89) - 0.5) * 0.20;
    treadH[y * size + x] = rib + chevron + grain;
    const at = (y * size + x) * 4;
    const rv = Math.round(212 + grain * 60);
    tyreR[at] = tyreR[at + 1] = tyreR[at + 2] = Math.max(175, Math.min(248, rv));
    tyreR[at + 3] = 255;
  }
  const tyreN = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size, yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size, xp = (x + 1) % size;
      const dx = (treadH[y * size + xp] - treadH[y * size + xm]) * 1.1;
      const dy = (treadH[yp * size + x] - treadH[ym * size + x]) * 1.1;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const at = (y * size + x) * 4;
      tyreN[at] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      tyreN[at + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      tyreN[at + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      tyreN[at + 3] = 255;
    }
  }
  const makeTex = (data, rep, name) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.name = name;
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rep, rep);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  carTextures = {
    flakeNormal: makeTex(flakeN, 12, 'car-flake-normal'),
    flakeRoughness: makeTex(flakeR, 12, 'car-flake-roughness'),
    tyreNormal: makeTex(tyreN, 2, 'car-tyre-normal'),
    tyreRoughness: makeTex(tyreR, 2, 'car-tyre-roughness'),
  };
  return carTextures;
}

let carTemplate = null;
export function setCarTemplate(scene) { carTemplate = scene ?? null; }
export function clearCarTemplate() { carTemplate = null; }

function createCarFromTemplate(color) {
  const root = new THREE.Group(); root.name = 'Archer GT';
  const tex = getCarTextures();
  const paint = physicalMaterial(`paint-${color}`, {
    color, roughness: 1.0, roughnessMap: tex.flakeRoughness, normalMap: tex.flakeNormal, normalScale: new THREE.Vector2(0.16, 0.16),
    metalness: .62, clearcoat: 1, clearcoatRoughness: .045, envMapIntensity: 1.72,
  });
  const dark = material(0x101c27, 0, 0, .52, .40);
  const trim = material(0x6b8090, 0, 0, .20, .90);
  const glass = physicalMaterial('car-glass-translucent', {
    color: 0x061320, emissive: 0x081e2c, emissiveIntensity: .10,
    roughness: .045, metalness: .22, clearcoat: 1, clearcoatRoughness: .03, envMapIntensity: 1.75,
    transparent: true, opacity: .76, side: THREE.DoubleSide, depthWrite: false,
  });
  const headlight = material(0xe4fff9, 0x9cf0e8, 2.5);
  const tail = material(0xff4a63, 0xff1438, 2.3);
  const accent = material(0x6de6df, 0x1aaeb9, 1.5);
  const rubber = physicalMaterial('car-rubber-tread', {
    color: 0x0f151b, roughness: 1.0, roughnessMap: tex.tyreRoughness, normalMap: tex.tyreNormal,
    normalScale: new THREE.Vector2(0.65, 0.65), metalness: 0.0, envMapIntensity: 0.55,
  });
  const byName = {
    Paint: paint, DarkTrim: dark, AlloyTrim: trim, Glass: glass,
    Headlight: headlight, Taillight: tail, AccentGlow: accent, Rubber: rubber,
  };

  const wheels = [];
  const wheelByName = new Map();
  for (const child of carTemplate.children) {
    if (child.isMesh) {
      const mat = byName[child.material?.name] ?? dark;
      const mesh = new THREE.Mesh(child.geometry.clone(), mat);
      mesh.name = child.name;
      mesh.castShadow = mesh.receiveShadow = true;
      root.add(mesh);
    } else if (child.name?.startsWith('Wheel')) {
      const wheel = new THREE.Group();
      wheel.name = child.name;
      wheel.position.copy(child.position);
      for (const partMesh of child.children) {
        if (!partMesh.isMesh) continue;
        const mat = byName[partMesh.material?.name] ?? dark;
        const mesh = new THREE.Mesh(partMesh.geometry.clone(), mat);
        mesh.name = partMesh.name;
        mesh.castShadow = mesh.receiveShadow = true;
        wheel.add(mesh);
      }
      root.add(wheel);
      wheelByName.set(child.name, wheel);
    }
  }
  for (const name of ['WheelFL', 'WheelFR', 'WheelRL', 'WheelRR']) {
    if (wheelByName.has(name)) wheels.push(wheelByName.get(name));
  }
  if (!wheels.length) wheels.push(...wheelByName.values());
  return { root, wheels };
}

export function createCar(color = 0x2258a8) {
  if (carTemplate) return createCarFromTemplate(color);
  const root = new THREE.Group(); root.name = 'Archer GT';
  const paint = physicalMaterial(`paint-${color}`, {
    color, roughness: .16, metalness: .56, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.45,
  });
  const dark = material(0x101c27, 0, 0, .55, .38);
  const trim = material(0x647888, 0, 0, .24, .88);
  const glass = physicalMaterial('car-glass', {
    color: 0x071522, emissive: 0x081e2c, emissiveIntensity: .18,
    roughness: .06, metalness: .2, clearcoat: 1, clearcoatRoughness: .04, envMapIntensity: 1.5,
  });
  const cyan = material(0x6de6df, 0x1aaeb9, 1.5);
  const headlight = material(0xcefff3, 0x83e3db, 2.3);
  const tail = material(0xff4a63, 0xff1438, 2.2);
  const rubber = material(0x0a1118, 0, 0, .92, 0);

  // Even if the GLB cannot load, cut the arches into the silhouette so
  // the tyres can spin and steer without passing through a solid chassis.
  const sections = [[-2.30, .99, .28, .86]];
  for (const axle of [-1.43, 1.48]) {
    sections.push([axle - .57, 1.065, .28, 1.02]);
    for (let i = -5; i <= 5; i++) {
      const a = i * Math.PI / 10, z = axle + .55 * Math.sin(a);
      sections.push([z, 1.08 + .025 * Math.cos(a), .40 + .55 * Math.cos(a), 1.08 + .04 * Math.cos(a)]);
    }
    sections.push([axle + .57, 1.065, .28, 1.02]);
  }
  sections.push([2.28, 1.01, .28, .96]);
  carShell(root, sections, paint, .045);
  part(root, [1.06, .58, 4.5], [0, .55, 0], dark);
  // A continuous smoked canopy and sloping roof replace the old upright cabin.
  carShell(root, [[-1.03, .94, 1.07, 1.12], [-.3, .84, 1.07, 1.67], [.62, .81, 1.07, 1.63], [1.39, .94, 1.03, 1.09]], glass, .055);
  carShell(root, [[-.26, .8, 1.645, 1.695], [.57, .77, 1.61, 1.66]], paint, .035);
  part(root, [.085, .014, .65], [0, 1.687, .04], dark).rotation.x = .042;

  const brace = (a, b, width, mat) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta = end.clone().sub(start);
    const mesh = part(root, [width, delta.length(), width], start.clone().add(end).multiplyScalar(.5).toArray(), mat);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  };
  for (const side of [-1, 1]) {
    brace([side * .94, 1.12, -1.02], [side * .83, 1.67, -.3], .048, trim);
    brace([side * .8, 1.62, .62], [side * .93, 1.09, 1.38], .055, paint);
    brace([side * .87, 1.12, .17], [side * .82, 1.65, .17], .043, dark);
    part(root, [.06, .14, 1.6], [side * 1.063, .34, .02], dark);
    part(root, [.022, .022, 1.52], [side * 1.093, .34, .02], cyan);
    part(root, [.035, .035, .23], [side * 1.066, .91, .27], trim);
    part(root, [.27, .06, .07], [side * .976, 1.125, -.84], dark);
    part(root, [.12, .095, .20], [side * 1.09, 1.16, -.85], paint);
    part(root, [.76, .115, .045], [side * .55, .764, -2.30], dark);
    part(root, [.65, .03, .014], [side * .563, .788, -2.326], headlight);
    part(root, [.76, .16, .045], [side * .55, .816, 2.295], dark);
    for (let i = 0; i < 3; i++) part(root, [.713, .021, .014], [side * .552, .769 + i * .047, 2.321], tail);
    part(root, [.045, .25, .13], [side * .72, 1.1, 1.99], trim);
  }
  part(root, [.12, .07, .03], [0, .79, -2.31], cyan);
  part(root, [1.43, .15, .035], [0, .545, -2.31], dark);
  for (const x of [-.51, -.17, .17, .51]) part(root, [.07, .115, .055], [x, .545, -2.341], trim);
  part(root, [2.08, .055, .23], [0, 1.23, 2.02], dark);
  part(root, [1.566, .018, .012], [0, 1.235, 2.14], tail);
  part(root, [1.78, .22, .08], [0, .51, 2.313], dark);
  part(root, [1.56, .026, .024], [0, .635, 2.332], tail);
  for (const x of [-.66, -.33, 0, .33, .66]) part(root, [.04, .21, .21], [x, .48, 2.24], trim);
  part(root, [.43, .11, .035], [0, .72, 2.293], dark);
  part(root, [.22, .021, .014], [0, .72, 2.314], cyan);
  mergeParts(root);

  const rimAccent = material(0x4bc9c4, 0x168b96, .65);
  const wheels = [], tyreGeom = new THREE.CylinderGeometry(.44, .44, .27, 20);
  const hubGeom = new THREE.CylinderGeometry(.35, .35, .278, 20);
  for (const side of [-1, 1]) for (const z of [-1.43, 1.48]) {
    const wheel = new THREE.Group(); wheel.name = `Wheel ${side} ${z}`; wheel.position.set(side * .957, .401, z);
    const tyre = new THREE.Mesh(tyreGeom, rubber); tyre.rotation.z = Math.PI / 2; wheel.add(tyre);
    const hub = new THREE.Mesh(hubGeom, dark); hub.rotation.z = Math.PI / 2; wheel.add(hub);
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const blade = part(wheel, [.022, .059, .265], [side * .151, Math.sin(angle) * .204, Math.cos(angle) * .204], trim);
      blade.rotation.x = -angle + .15;
    }
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.345, .022, 6, 20), trim);
    rim.rotation.y = Math.PI / 2; rim.position.x = side * .148; wheel.add(rim);
    const accentRing = new THREE.Mesh(new THREE.TorusGeometry(.295, .009, 4, 20), rimAccent);
    accentRing.rotation.y = Math.PI / 2; accentRing.position.x = side * .146; wheel.add(accentRing);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(.105, .105, .34, 6), trim); cap.rotation.z = Math.PI / 2; wheel.add(cap);
    root.add(wheel); wheels.push(wheel); mergeParts(wheel);
  }
  return { root, wheels };
}
