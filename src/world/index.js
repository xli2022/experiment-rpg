import { WorldStream } from './world-stream.js';
import { createVerticalCity } from './vertical-city.js';
import { createInteriors } from './interiors.js';
import { createAtmosphere } from './atmosphere.js';
import { AFTERLIGHT_LANDMARKS } from './landmarks.js';
import { MASTER_DISTRICTS, districtAt, terrainHeight, isWater, SHOWCASE } from './master-plan.js';
import { WORLD_LIMIT, CHUNK_SIZE } from './world-config.js';
import { setViewCutaway } from './view-cutaway.js';
export { CUTAWAY, cutawayTargets, blockingSurfaces, createCutawayFader } from './view-cutaway.js';

export { AFTERLIGHT_LANDMARKS, landmarkById, roadside } from './landmarks.js';
export { WORLD_LIMIT, CHUNK_SIZE } from './world-config.js';

/**
 * The static Afterlight city as one reusable module: terrain, roads, decks,
 * streamed buildings with walkable interiors, vegetation, signs, sky, lights
 * and weather, plus the queries gameplay and traffic need. It never imports
 * traffic, the engine runtime or any game mode.
 *
 * `landmarks` are sites the city keeps clear; the default set makes the
 * layout identical for every mode.
 */
export function createWorld({ scene, renderer = null, quality = 'high', atmosphere: preset = undefined, landmarks = AFTERLIGHT_LANDMARKS } = {}) {
  const stream = new WorldStream(scene);
  const city = createVerticalCity(scene, stream, landmarks);
  const atmosphere = createAtmosphere(scene, { renderer, quality, preset });
  city.setAtmosphere(atmosphere.state);
  const interiors = createInteriors(scene, city);
  interiors.setAtmosphere(atmosphere.state);
  const byId = new Map(landmarks.map(p => [p.id, p]));
  const spawn = Object.freeze({ ...SHOWCASE.spawn, y: terrainHeight(SHOWCASE.spawn.x, SHOWCASE.spawn.z), yaw: SHOWCASE.cameraYaw, pitch: SHOWCASE.cameraPitch });
  // Look down the shopping street. Story arrivals still use the
  // refuge by the station and its own view across the intersection.
  const x = SHOWCASE.x - 72, z = SHOWCASE.z - 20;
  const promenade = Object.freeze({ x, z, y: terrainHeight(x, z), yaw: -.18, pitch: -.082 });
  stream.setQuality(quality);
  return {
    ...city,
    limit: WORLD_LIMIT, chunkSize: CHUNK_SIZE, districts: MASTER_DISTRICTS, districtAt, isWater,
    stream, atmosphere, interiors, landmarks, spawn, promenade,
    ready: Promise.all([city.ready, interiors.ready]),
    landmark: id => byId.get(id) ?? null,
    buildingsNear: (x, z, radius = 1) => city.metropolis.buildingsNear(x, z, radius),
    /** Break the facade window at a world point on a building wall; returns where it broke, or null. */
    breakWindowAt: point => city.windows.breakAt(point),
    /** Per frame: weather and interiors follow `focus` (no interiors are built while `driving`); streaming follows the camera view. */
    update({ camera, focus, interior = null, now, dt = 0, paused = false, force = false, driving = false, residents = [] }) {
      if (!paused) { atmosphere.update({ camera, focus, interior, dt }); city.tick(dt); interiors.update(focus, interior, now, dt, { build: !driving, residents }); city.windows.update(focus); }
      else atmosphere.sky.position.copy(camera.position);
      stream.update(camera, focus, now, force);
      city.spill.update(focus, stream);
    },
    /**
     * Fade the surfaces that stand between the camera and the player:
     * `{ surfaces, floor }`, with `surfaces` as [{ box, fade }] (colliders, as
     * createCutawayFader returns them) and everything at or below `floor`
     * kept solid. Pass null to fade nothing.
     */
    setCutaway(view) { setViewCutaway(city.viewCutaway, view); },
    setAtmosphere(preset) { const state = atmosphere.setPreset(preset); city.setAtmosphere(state); interiors.setAtmosphere(state); return state; },
    setQuality(value, { far } = {}) { stream.setQuality(value); atmosphere.setQuality(value, far); },
    snapshot: () => ({ streaming: { ...stream.stats }, blueprints: city.metropolis.blocks.size, interiors: interiors.snapshot() }),
    dispose() { interiors.dispose(); atmosphere.dispose(); stream.dispose(); city.dispose(); },
  };
}
