import { AUTHORED_WORLD_LIMIT, CITY_SCALE } from './world-scale.js';

// The original street graph occupies a compact 5.5 km square (30.25 km²).
export const WORLD_LIMIT = AUTHORED_WORLD_LIMIT * CITY_SCALE;
export const CHUNK_SIZE = 96;
// Bumped whenever the city layout changes enough that saved coordinates no longer apply.
export const WORLD_REVISION = 7;
