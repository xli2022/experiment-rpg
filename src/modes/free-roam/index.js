import { WORLD_LIMIT, WORLD_REVISION } from '../../world/world-config.js';

// Free roam is the smallest complete game mode and a template for new ones:
// it owns a save slot, a HUD panel and map markers, and uses only the engine
// host (world, player, HUD, storage). No quests, enemies or weapon.
const SAVE_KEY = 'afterlight.free-roam.v1';

export function readProgress(storage) {
  try {
    const save = JSON.parse(storage.getItem(SAVE_KEY));
    if (!save || save.version !== 1) return null;
    const ids = list => Array.isArray(list) ? [...new Set(list.filter(id => typeof id === 'string'))] : [];
    // Positions must lie inside the current city, at a plausible height.
    const p = save.position, valid = p && [p.x, p.y, p.z].every(Number.isFinite) && save.worldRevision === WORLD_REVISION &&
      Math.abs(p.x) < WORLD_LIMIT && Math.abs(p.z) < WORLD_LIMIT && p.y >= -40 && p.y < 500;
    return { position: valid ? { x: p.x, y: p.y, z: p.z } : null, time: Number.isFinite(save.time) ? Math.max(0, save.time) : 0, districts: ids(save.districts), buildings: ids(save.buildings) };
  } catch { return null; }
}

export default {
  id: 'free-roam',
  title: 'Free roam',
  tagline: 'SANDBOX / NO MISSIONS',
  description: 'Explore thirteen districts on foot or by car. Climb a tower and glide over the city.',
  accent: '#7ee6e3',
  saveSummary(storage) {
    const progress = readProgress(storage);
    return progress && `${progress.districts.length} districts · ${progress.buildings.length} buildings entered`;
  },
  async create(host, { fresh = false } = {}) {
    const { world, storage } = host, you = host.player;
    const progress = (!fresh && readProgress(storage)) || { position: null, time: 0, districts: [], buildings: [] };
    const districts = new Set(progress.districts), buildings = new Set(progress.buildings);
    host.clock.time = progress.time;
    const panel = document.createElement('section');
    panel.className = 'roam-panel';
    panel.innerHTML = '<div class="eyebrow"><span class="diamond"></span> FREE ROAM</div><p><b id="roam-districts">0</b> / ' + world.districts.length + ' districts &nbsp;·&nbsp; <b id="roam-buildings">0</b> buildings entered</p>';
    host.hud.mount(panel);
    host.ui.legend('<span>T STATION</span>');
    const stations = world.landmarks.filter(p => p.station);
    return {
      label: 'FREE ROAM',
      spawn() {
        const saved = progress.position, view = world.promenade;
        if (!saved || !you.canStandAt(saved)) return view;
        if (Math.hypot(saved.x - view.x, saved.y - view.y, saved.z - view.z) < 5) return { ...view, ...saved };
        return saved;
      },
      welcome: () => 'Walk through any door. Interact with a stopped car to drive.',
      update() {
        const p = you.state;
        districts.add(world.districtAt(p.x, p.z).id);
        if (p.interior?.inside) buildings.add(p.interior.id);
      },
      mapMarkers: () => stations.map(p => ({ x: p.x, z: p.z, color: '#7ee6e3', symbol: 'T', radius: 2.5 })),
      districtKnown: id => districts.has(id),
      hud() {
        panel.querySelector('#roam-districts').textContent = districts.size;
        panel.querySelector('#roam-buildings').textContent = buildings.size;
      },
      save({ position, time }) {
        try { storage.setItem(SAVE_KEY, JSON.stringify({ version: 1, worldRevision: WORLD_REVISION, position, time, districts: [...districts], buildings: [...buildings] })); } catch { /* Session-only when storage is blocked. */ }
      },
      snapshot: () => ({ roam: { districts: districts.size, buildings: buildings.size } }),
      dispose() {},
    };
  },
};
