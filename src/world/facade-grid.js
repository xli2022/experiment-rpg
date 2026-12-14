import { FOOTPRINT_VERTICES, polygonFaces } from './building-footprints.js';

// The atlas has four bays per tile. Its openings are measured in 60ths of
// a bay, with Y up from the slab. Real walls fit a whole number of bays.
export const MIN_WINDOW_STOREY = 2.65;
export const WINDOW_HEAD_GAP = .14;
export const FACADE_BAY = 2.7, FACADE_STOREY = 3.6, FACADE_PIXELS = 60;
export const FACADE_PANES = Object.freeze([
  [4, 60, 16, 60], [20, 42, 12, 51], [15, 44, 15, 48], [3, 58, 19, 46],
  [8, 54, 7, 51], [21, 42, 18, 46], [6, 54, 8, 56], [14, 46, 14, 48],
]);

// Left and right jambs within successive bays. The paired casements share
// a narrow pier. Wider living-room windows alternate with bedroom windows.
export const BAY_PATTERNS = [
  [],                                         // atlas proportions
  [[15, 57], [3, 45]],                        // pairs
  [[13, 47], [5, 55], [13, 47]],              // triplets
  [[6, 54], [17, 43]],                        // picture + casement
  [[7, 53]],                                  // loft
  // Solid bays [0, 0] separate glazed runs at service shafts and stairs.
  [[5, 55], [5, 55], [0, 0], [5, 55], [5, 55], [5, 55]],
  [[12, 48], [6, 54], [6, 54], [12, 48], [0, 0], [11, 49]],
];

const circumference = polygonFaces(FOOTPRINT_VERTICES.circle).reduce((n, f) => n + f.width, 0);

// One vec4 per shell instance. The circle has a continuous grid around the
// ring, the hexagon starts over at each corner, and a box has two spans.
export function facadeGrid(body, design) {
  const pattern = design.pattern ?? 0, group = BAY_PATTERNS[pattern].length || 1;
  const count = span => {
    const target = span / (design.bay ?? FACADE_BAY);
    // Align the eight structural axes of a drum with its mullions. Keep
    // triplets intact even on a small ring.
    const groupSize = body.shape === 'circle' && group <= 2 ? 8 : group;
    const multiple = target >= groupSize * 1.5 ? groupSize : 1;
    return Math.max(1, Math.round(target / multiple) * multiple);
  };
  const across = count(body.w * (body.shape === 'circle' ? circumference : body.shape === 'hexagon' ? .5 : 1));
  return [across, count(body.d), pattern, body.y - body.h / 2 < .01 ? 1 : 0];
}

export function paneMetres(style, bay = FACADE_BAY, pattern = 0, col = 0) {
  const pane = FACADE_PANES[style] ?? FACADE_PANES[1], sequence = BAY_PATTERNS[pattern];
  const [x0, x1] = sequence.length ? sequence[col % sequence.length] : pane;
  return [x0 * bay / FACADE_PIXELS, x1 * bay / FACADE_PIXELS,
    pane[2] * FACADE_STOREY / FACADE_PIXELS, pane[3] * FACADE_STOREY / FACADE_PIXELS];
}
