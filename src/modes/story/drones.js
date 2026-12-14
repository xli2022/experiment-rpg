import * as THREE from 'three';
import { material, part } from '../../core/mesh-kit.js';

let droneTemplate = null;
export function setDroneTemplate(scene) { droneTemplate = scene ?? null; }

export function createDrone() {
  const root = new THREE.Group();
  const shell = material(0x414857, 0, 0, .42, .72);
  const black = material(0x111b26, 0, 0, .72, .28);
  const glow = material(0xff636f, 0xff193f, 4);
  if (droneTemplate) {
    const byName = { DroneShell: shell, DroneDark: black, DroneGlow: glow };
    const rotors = [];
    const geos = [];
    for (const child of droneTemplate.children) {
      if (child.isMesh) {
        const g = child.geometry.clone(); geos.push(g);
        const mesh = new THREE.Mesh(g, byName[child.material?.name] ?? shell);
        mesh.name = child.name; mesh.castShadow = mesh.receiveShadow = true;
        root.add(mesh);
      } else if (child.name?.startsWith('Rotor')) {
        const pivot = new THREE.Group();
        pivot.name = child.name;
        pivot.position.copy(child.position);
        for (const rChild of child.children) {
          if (!rChild.isMesh) continue;
          const g = rChild.geometry.clone(); geos.push(g);
          const mesh = new THREE.Mesh(g, byName[rChild.material?.name] ?? black);
          mesh.name = rChild.name;
          pivot.add(mesh);
        }
        root.add(pivot);
        rotors.push(pivot);
      }
    }
    return { root, rotors, dispose() { for (const g of geos) g.dispose(); } };
  }
  part(root, [1.05, .38, .72], [0, 0, 0], shell, true);
  part(root, [.52, .2, .12], [0, -.02, -.41], black, true);
  part(root, [.32, .075, .04], [0, 0, -.483], glow);
  part(root, [.18, .33, .22], [0, -.3, -.17], black);
  const rotors = [], rings = [];
  for (const x of [-.77, .77]) {
    part(root, [.55, .11, .14], [x * .8, .02, 0], shell);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.38, .065, 6, 16), shell); ring.rotation.x = Math.PI / 2; ring.position.set(x, .04, 0); root.add(ring); rings.push(ring);
    const blade = part(root, [.59, .015, .1], [x, .04, 0], black); rotors.push(blade);
    part(root, [.08, .04, .08], [x, .12, 0], glow);
  }
  // Boxes and materials are shared through mesh-kit; only the rotor rings are the drone's own.
  return { root, rotors, dispose() { for (const ring of rings) ring.geometry.dispose(); } };
}
