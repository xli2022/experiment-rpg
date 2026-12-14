import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { installWorldGeometry } from './world-stream.js';

// Map exported mesh names to the geometry slots used by the instance batches.
// A missing model leaves its procedural fallback in place.
const tree = name => ({ Trunk: name + 'Trunk', Canopy: name + 'Canopy' });
const models = {
  'props/streetlamp': { LampBody: 'lampBody', LampGlow: 'lampGlow' },
  'props/bollard': { Bollard: 'bollard' },
  'props/broadleaf-crown': { Crown: 'crown' },
  'props/shrub-ornamental': { Canopy: 'shrubBush' },
  'props/tree-oak-a': tree('treeOakA'),
  'props/tree-oak-b': tree('treeOakB'),
  'props/tree-maple': tree('treeMaple'),
  'props/tree-palm': tree('treePalm'),
  'props/tree-cypress': tree('treeCypress'),
  'props/tree-pine': tree('treePine'),
  'arch/storefront-portal': { Frame: 'storefrontFrame', Glass: 'storefrontGlass', Glow: 'storefrontGlow' },
  'arch/canopy-modern': { Frame: 'canopyModernFrame', Glass: 'canopyModernGlass' },
  'arch/canopy-awning': { Body: 'canopyAwning' },
  'arch/balcony-bay': { Slab: 'balconySlab', Glass: 'balconyGlass' },
  'arch/facade-pilaster': { Body: 'facadePilaster' },
  'arch/facade-fin': { Body: 'facadeFin' },
  'arch/louver-band-box': { Body: 'louverBandBox' },
  'arch/louver-band-ring': { Body: 'louverBandRing' },
  'arch/blade-sign': { Bracket: 'bladeSignBracket', Glow: 'bladeSignGlow' },
  'arch/roof-billboard': { Frame: 'roofBillboardFrame', Glow: 'roofBillboardGlow' },
  'arch/roof-hvac': { Body: 'roofHvacBody', Accent: 'roofHvacAccent' },
  'arch/roof-spire': { Body: 'roofSpireBody', Glow: 'roofSpireGlow' },
  'arch/roof-penthouse': { Frame: 'roofPenthouseFrame', Glass: 'roofPenthouseGlass', Glow: 'roofPenthouseGlow' },
  'arch/roof-helipad': { Frame: 'roofHelipadFrame', Glow: 'roofHelipadGlow' },
  'arch/roof-cooling': { Body: 'roofCoolingBody', Accent: 'roofCoolingAccent' },
  'arch/roof-pergola': { Frame: 'roofPergolaFrame', Accent: 'roofPergolaAccent' },
};

export async function loadWorldModels(loader = new GLTFLoader()) {
  const base = `${import.meta.env?.BASE_URL ?? '/'}models/`;
  await Promise.all(Object.entries(models).map(async ([file, mapping]) => {
    try {
      const { scene } = await loader.loadAsync(`${base}${file}.glb`);
      scene.updateMatrixWorld(true);
      // Only replace complete assemblies. Mixing a partial export with a
      // fallback canopy or frame can obstruct a doorway or change its bounds.
      const parts = Object.entries(mapping).map(([name, shape]) => {
        const mesh = scene.getObjectByName(name);
        if (!mesh?.isMesh) throw new Error(`Missing mesh ${name}`);
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        g.computeBoundingBox();
        g.computeBoundingSphere();
        return [shape, g];
      });
      for (const [shape, geometry] of parts) installWorldGeometry(shape, geometry);
    } catch (error) {
      console.warn(`Using fallback geometry for ${file}`, error);
    }
  }));
}
