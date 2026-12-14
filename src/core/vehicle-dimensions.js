export const TYRE_RADIUS = .44;
export const BODIES = [
  { id: 'compact', scale: [.95, .96, .86], wheelScale: 1 },
  { id: 'sedan', scale: [1, 1, 1], wheelScale: 1 },
  { id: 'van', scale: [1.05, 1.18, 1.1], wheelScale: 1.13 },
];

// Traffic keeps the body descriptor. A car taken over by the player keeps its
// id, and parked cars without a descriptor use the unscaled Archer.
export function vehicleBody(car) {
  const body = typeof car.body === 'string' ? BODIES.find(b => b.id === car.body) : car.body;
  return body ?? BODIES[1];
}

export function vehicleDimensions(car) {
  const { scale: [sx, sy, sz], wheelScale = 1 } = vehicleBody(car);
  // Wheel size is uniform so the contact patch stays on the road through a turn.
  // At full lock the outer edge of a tyre can reach beyond the mirror.
  const turn = Math.abs(car.steer ?? 0), c = Math.cos(turn), s = Math.sin(turn);
  const rim = .17 * c + .35 * s, tread = .135 * c + TYRE_RADIUS * s;
  const wheel = .957 * sx + wheelScale * Math.max(rim, tread);
  return { halfWidth: Math.max(1.17 * sx, wheel), halfLength: 2.37 * sz, height: 1.85 * sy };
}
