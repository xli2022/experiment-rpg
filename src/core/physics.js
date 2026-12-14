import { footprintVertices, polygonFaces } from './geometry.js';
import { vehicleDimensions } from './vehicle-dimensions.js';
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const damp = (a, b, speed, dt) => a + (b - a) * (1 - Math.exp(-speed * dt));
export const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Axis-aligned bounds are for the spatial index only. Narrow-phase tests use
// the same oriented dimensions as the rendered mesh.
export function orientedBox(x, z, w, d, yaw = 0, maxY = 1, minY = 0, extra = {}) {
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  const sx = (c * w + s * d) / 2, sz = (s * w + c * d) / 2;
  return { x, z, w, d, yaw, minX: x - sx, maxX: x + sx, minZ: z - sz, maxZ: z + sz, minY, maxY, ...extra };
}
export function orientedPrism(x, z, w, d, yaw, maxY, minY, footprint = 'rectangle', extra = {}) {
  const box = orientedBox(x, z, w, d, yaw, maxY, minY, { ...extra, footprint });
  if (footprint !== 'rectangle') {
    box.vertices = footprintVertices(footprint, w, d);
    box.faces = polygonFaces(box.vertices);
  }
  return box;
}
export function boxCoordinates(x, z, box) {
  const cx = box.x ?? (box.minX + box.maxX) / 2, cz = box.z ?? (box.minZ + box.maxZ) / 2;
  const c = Math.cos(box.yaw ?? 0), s = Math.sin(box.yaw ?? 0), dx = x - cx, dz = z - cz;
  return { x: dx * c - dz * s, z: dx * s + dz * c, w: box.w ?? box.maxX - box.minX, d: box.d ?? box.maxZ - box.minZ };
}
export function boxContainsPoint(x, z, box, inset = 0) {
  const p = boxCoordinates(x, z, box);
  if (box.faces) return box.faces.every(f => (p.x - f.x) * f.nx + (p.z - f.z) * f.nz <= -inset + 1e-9);
  return Math.abs(p.x) <= p.w / 2 - inset && Math.abs(p.z) <= p.d / 2 - inset;
}
export function overlapsHeight(box, y = 0, height = 1.8, step = .25) {
  return (box.maxY ?? Infinity) > y + step && (box.minY ?? 0) < y + height - .02;
}

function surfaceFrame(box) {
  const surface = box.surface ?? (box.a && box.b ? box : null);
  if (!surface) return null;
  const { a, b } = surface, dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (length < 1e-8) return null;
  return { a, length, tx: dx / length, tz: dz / length, slope: ((b.y ?? 0) - (a.y ?? 0)) / length,
    crossSlope: surface.crossSlope ?? box.crossSlope ?? 0, width: surface.width ?? box.width ?? box.w,
    thickness: Math.max(0, box.slabThickness ?? surface.slabThickness ?? .5), endOverlap: box.supportOverlap ?? surface.supportOverlap ?? .12 };
}

// Road endpoints describe the top of the slab. The broad-phase bounds may span
// many vertical metres, so their maxY is never a valid ramp support height.
export function surfaceHeightAt(x, z, box) {
  const frame = surfaceFrame(box);
  if (!frame) return boxContainsPoint(x, z, box) && Number.isFinite(box.maxY) ? box.maxY : null;
  const dx = x - frame.a.x, dz = z - frame.a.z;
  const along = dx * frame.tx + dz * frame.tz, across = -dx * frame.tz + dz * frame.tx;
  // Rendered road boxes overlap at joins, with larger caps on wide/tight bends.
  // Continue the slab's grade through that same extension so outer lanes cannot
  // fall between segments or snap onto an incorrectly flattened cap.
  if (along < -frame.endOverlap - 1e-7 || along > frame.length + frame.endOverlap + 1e-7 || Math.abs(across) > frame.width / 2 + 1e-7) return null;
  return (frame.a.y ?? 0) + frame.slope * along + frame.crossSlope * across;
}

export function supportHeight(x, z, colliders, ceiling = Infinity, baseHeight = 0) {
  let height = baseHeight;
  for (const box of colliders) {
    if (box.walkable === false) continue;
    const top = surfaceHeightAt(x, z, box);
    if (top !== null && top <= ceiling + .02) height = Math.max(height, top);
  }
  return height;
}

export function circleHitsBox(x, z, radius, box) {
  const p = boxCoordinates(x, z, box);
  if (box.faces) {
    let inside = true, distance2 = Infinity;
    for (const f of box.faces) {
      const dx = p.x - f.x, dz = p.z - f.z, outward = dx * f.nx + dz * f.nz;
      if (outward > radius) return false;
      inside &&= outward <= 0;
      const along = clamp(dx * f.nz - dz * f.nx, -f.width / 2, f.width / 2);
      distance2 = Math.min(distance2, (dx - f.nz * along) ** 2 + (dz + f.nx * along) ** 2);
    }
    return inside || distance2 < radius * radius;
  }
  const dx = p.x - clamp(p.x, -p.w / 2, p.w / 2);
  const dz = p.z - clamp(p.z, -p.d / 2, p.d / 2);
  return dx * dx + dz * dz < radius * radius;
}

// The shortest move, in world space, that takes a circle out of a collider, or
// null when they don't touch: away from the nearest point of its outline, or
// out through its nearest face when the centre is inside it.
export function circlePush(x, z, radius, box) {
  const p = boxCoordinates(x, z, box), c = Math.cos(box.yaw ?? 0), s = Math.sin(box.yaw ?? 0), skin = 1e-4;
  let lx, lz;
  if (box.faces) {
    let inside = true, best = Infinity, near = null, shallow = -Infinity, face = null;
    for (const f of box.faces) {
      const dx = p.x - f.x, dz = p.z - f.z, outward = dx * f.nx + dz * f.nz;
      if (outward > radius) return null;
      inside &&= outward <= 0;
      if (outward > shallow) { shallow = outward; face = f; }
      const along = clamp(dx * f.nz - dz * f.nx, -f.width / 2, f.width / 2), qx = f.x + f.nz * along, qz = f.z - f.nx * along;
      const d2 = (p.x - qx) ** 2 + (p.z - qz) ** 2;
      if (d2 < best) { best = d2; near = { x: qx, z: qz }; }
    }
    if (inside) { lx = face.nx * (radius - shallow + skin); lz = face.nz * (radius - shallow + skin); }
    else {
      const d = Math.sqrt(best);
      if (d >= radius) return null;
      lx = (p.x - near.x) / d * (radius - d + skin); lz = (p.z - near.z) / d * (radius - d + skin);
    }
  } else {
    const qx = clamp(p.x, -p.w / 2, p.w / 2), qz = clamp(p.z, -p.d / 2, p.d / 2), dx = p.x - qx, dz = p.z - qz, d = Math.hypot(dx, dz);
    if (d >= radius) return null;
    if (d > 1e-9) { lx = dx / d * (radius - d + skin); lz = dz / d * (radius - d + skin); }
    else {
      const ex = p.w / 2 - Math.abs(p.x), ez = p.d / 2 - Math.abs(p.z);
      if (ex < ez) { lx = Math.sign(p.x || 1) * (ex + radius + skin); lz = 0; } else { lx = 0; lz = Math.sign(p.z || 1) * (ez + radius + skin); }
    }
  }
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}

// Test both sets of separating axes in the obstacle's local frame. The smallest
// overlap gives the push direction for a bumper, a door or a glancing corner.
function carPush(x, z, hull, box) {
  const p = boxCoordinates(x, z, box), yaw = box.yaw ?? 0;
  const c = Math.cos(hull.yaw - yaw), s = Math.sin(hull.yaw - yaw);
  let depth = Infinity, nx = 0, nz = 0;
  function overlap(ax, az) {
    const center = ax * p.x + az * p.z;
    const radius = (hull.w * Math.abs(ax * c - az * s) + hull.d * Math.abs(ax * s + az * c)) / 2;
    let high = (Math.abs(ax) * p.w + Math.abs(az) * p.d) / 2, low = -high;
    if (box.vertices) {
      low = Infinity; high = -Infinity;
      for (const v of box.vertices) {
        const proj = v.x * ax + v.z * az;
        low = Math.min(low, proj); high = Math.max(high, proj);
      }
    }
    const forward = high - center + radius, back = center + radius - low;
    if (forward <= 0 || back <= 0) return false;
    if (Math.min(forward, back) < depth) {
      depth = Math.min(forward, back);
      nx = forward < back ? ax : -ax;
      nz = forward < back ? az : -az;
    }
    return true;
  }
  if (!overlap(c, -s) || !overlap(s, c)) return null;
  if (box.faces) {
    for (const f of box.faces) if (!overlap(f.nx, f.nz)) return null;
  } else if (!overlap(1, 0) || !overlap(0, 1)) return null;
  return { x: (nx * Math.cos(yaw) + nz * Math.sin(yaw)) * (depth + 1e-5),
    z: (nz * Math.cos(yaw) - nx * Math.sin(yaw)) * (depth + 1e-5) };
}

export function moveWithCollisions(position, dx, dz, radius, colliders, limit = Infinity) {
  return resolveMotion(position, dx, dz, radius, colliders, limit);
}

export function moveCarWithCollisions(car, dx, dz, colliders, limit = Infinity) {
  const hull = carCollider(car);
  return resolveMotion(car, dx, dz, hull.w / 2, colliders, limit, hull);
}

// Resolve movement in small steps so sprinting and fast cars cannot tunnel through walls.
function resolveMotion(position, dx, dz, radius, colliders, limit, hull = null) {
  const rx = hull ? (hull.maxX - hull.minX) / 2 : radius, rz = hull ? (hull.maxZ - hull.minZ) / 2 : radius;
  if (!Array.isArray(colliders)) colliders = colliders.query(Math.min(position.x, position.x + dx) - rx, Math.min(position.z, position.z + dz) - rz, Math.max(position.x, position.x + dx) + rx, Math.max(position.z, position.z + dz) + rz);
  // Height is resolved against the actual terrain/road support by the caller.
  // Ramp slabs therefore never act as the tall walls of their bounding boxes.
  const height = hull ? hull.maxY - hull.minY : position.bodyHeight ?? 1.8;
  colliders = colliders.filter(box => !box.supportOnly && overlapsHeight(box, position.y ?? 0, height));
  // A sub-step never exceeds the radius, so a push always returns the body to
  // the side of a wall it came from.
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / Math.max(radius * 0.65, 0.2)));
  const sx = dx / steps, sz = dz / steps;
  const hits = (x, z) => colliders.some(b => hull ? carPush(x, z, hull, b) : circleHitsBox(x, z, radius, b));
  let collided = false;
  // A descent beside a ledge can put the edge of the body in contact
  // before the next horizontal step. Resolve that contact from the side
  // the centre is on, before movement can carry it across a thin rail.
  let touching = !hull && hits(position.x, position.z);
  if (touching && !colliders.some(b => boxContainsPoint(position.x, position.z, b))) {
    let { x, z } = position;
    for (const box of colliders) {
      const push = circlePush(x, z, radius, box);
      if (push) { x += push.x; z += push.z; }
    }
    if (Math.abs(x) <= limit - radius && Math.abs(z) <= limit - radius &&
        Math.hypot(x - position.x, z - position.z) <= radius + .001 && !hits(x, z)) {
      position.x = x; position.z = z; collided = true; touching = false;
    }
  }
  // Already inside something (an arrival in a stopped car): never eject the
  // body through it; only a move that comes clear of everything is allowed.
  if (touching) {
    for (let i = 0; i < steps; i++) {
      const nx = clamp(position.x + sx, -limit + radius, limit - radius), nz = clamp(position.z + sz, -limit + radius, limit - radius);
      if (!hits(nx, nz)) { position.x = nx; position.z = nz; } else collided = true;
    }
    return collided;
  }
  for (let i = 0; i < steps; i++) {
    const fromX = position.x, fromZ = position.z;
    position.x = clamp(position.x + sx, -limit + rx, limit - rx); position.z = clamp(position.z + sz, -limit + rz, limit - rz);
    // Push out of whatever the step ran into. Each push follows that surface's
    // own normal, so the body slides along walls, furniture and corners at any
    // angle rather than stopping where neither world axis is free.
    for (let pass = 0; pass < 4; pass++) {
      let pushed = false;
      for (const box of colliders) {
        const push = hull ? carPush(position.x, position.z, hull, box) : circlePush(position.x, position.z, radius, box);
        if (push) { position.x += push.x; position.z += push.z; pushed = collided = true; }
      }
      if (!pushed) break;
    }
    // Wedged between pieces that push it back and forth: stay where it was.
    if (hits(position.x, position.z)) { position.x = fromX; position.z = fromZ; collided = true; }
    if (Math.abs(position.x) >= limit - rx || Math.abs(position.z) >= limit - rz) collided = true;
  }
  return collided;
}

export function carCollider(car) {
  const y = car.y ?? 0, { halfWidth, halfLength, height } = vehicleDimensions(car);
  return orientedBox(car.x, car.z, 2 * halfWidth, 2 * halfLength, car.yaw, y + height, y, { walkable: false });
}

export function findExitPosition(car, colliders, radius = 0.48, limit = Infinity) {
  const obstacles = [carCollider(car), ...colliders.filter(box => !box.supportOnly && overlapsHeight(box, car.y ?? 0))];
  // Try both doors, then front/back. Never deposit a player inside a collider.
  const offsets = [[-2.8, 0], [2.8, 0], [0, 4.3], [0, -4.3], [-3.4, 3], [3.4, 3]];
  for (const [x, z] of offsets) {
    const p = {
      x: car.x + x * Math.cos(car.yaw) + z * Math.sin(car.yaw),
      z: car.z - x * Math.sin(car.yaw) + z * Math.cos(car.yaw),
    };
    if (car.y !== undefined) p.y = car.y;
    if (Math.abs(p.x) < limit - radius && Math.abs(p.z) < limit - radius &&
        !obstacles.some(b => circleHitsBox(p.x, p.z, radius, b))) return p;
  }
  return null;
}

export function stepVehicle(car, throttle, steering, handbrake, dt) {
  const acceleration = throttle > 0 ? 20 : car.speed > 1 ? 34 : 11;
  car.speed += throttle * acceleration * dt;
  car.speed *= Math.exp(-(handbrake ? 4.5 : Math.abs(throttle) < 0.05 ? 0.85 : 0.2) * dt);
  car.speed = clamp(car.speed, -13, 42);
  if (Math.abs(car.speed) < 0.04) car.speed = 0;
  const turn = clamp(Math.abs(car.speed) / 7, 0, 1) * (1.3 - Math.min(Math.abs(car.speed) / 80, 0.5));
  car.yaw -= steering * turn * Math.sign(car.speed) * (handbrake ? 1.8 : 1) * dt;
  return { x: -Math.sin(car.yaw) * car.speed * dt, z: -Math.cos(car.yaw) * car.speed * dt };
}

export function rayBoxDistance(origin, direction, box, maxDistance = Infinity) {
  const frame = surfaceFrame(box);
  if (frame) {
    const dx = origin.x - frame.a.x, dz = origin.z - frame.a.z;
    const along = dx * frame.tx + dz * frame.tz, alongDirection = direction.x * frame.tx + direction.z * frame.tz;
    const across = -dx * frame.tz + dz * frame.tx, acrossDirection = -direction.x * frame.tz + direction.z * frame.tx;
    // A shear flattens the inclined slab without changing the ray parameter.
    // This gives its real top, underside and edge hits instead of phantom cover
    // filling the full vertical bounds beneath an elevated approach.
    return rayBoxDistance(
      { x: across, y: origin.y - (frame.a.y ?? 0) - frame.slope * along - frame.crossSlope * across, z: along },
      { x: acrossDirection, y: direction.y - frame.slope * alongDirection - frame.crossSlope * acrossDirection, z: alongDirection },
      { minX: -frame.width / 2, maxX: frame.width / 2, minZ: -frame.endOverlap, maxZ: frame.length + frame.endOverlap, minY: -frame.thickness, maxY: 0 },
      maxDistance,
    );
  }
  if (box.w !== undefined) {
    const p = boxCoordinates(origin.x, origin.z, box), c = Math.cos(box.yaw ?? 0), s = Math.sin(box.yaw ?? 0);
    origin = { x: p.x, y: origin.y, z: p.z };
    direction = { x: direction.x * c - direction.z * s, y: direction.y, z: direction.x * s + direction.z * c };
    if (box.faces) {
      let near = 0, far = maxDistance;
      // Clip against the actual convex walls, roof and underside. Camera and
      // projectile rays must pass through the unused corners of the lot.
      const planes = box.faces.map(f => [f.nx, 0, f.nz, f.nx * f.x + f.nz * f.z]);
      planes.push([0, 1, 0, box.maxY ?? 100], [0, -1, 0, -(box.minY ?? 0)]);
      for (const [nx, ny, nz, offset] of planes) {
        const distance = offset - nx * origin.x - ny * origin.y - nz * origin.z;
        const velocity = nx * direction.x + ny * direction.y + nz * direction.z;
        if (Math.abs(velocity) < 1e-8) { if (distance < -1e-9) return Infinity; }
        else if (velocity < 0) near = Math.max(near, distance / velocity);
        else far = Math.min(far, distance / velocity);
        if (near > far + 1e-9) return Infinity;
      }
      return near;
    }
    box = { minX: -p.w / 2, maxX: p.w / 2, minZ: -p.d / 2, maxZ: p.d / 2, minY: box.minY, maxY: box.maxY };
  }
  let near = 0, far = maxDistance;
  for (const axis of ['x', 'y', 'z']) {
    const min = axis === 'x' ? box.minX : axis === 'z' ? box.minZ : (box.minY ?? 0);
    const max = axis === 'x' ? box.maxX : axis === 'z' ? box.maxZ : (box.maxY ?? 100);
    if (Math.abs(direction[axis]) < 1e-8) {
      if (origin[axis] < min || origin[axis] > max) return Infinity;
    } else {
      let a = (min - origin[axis]) / direction[axis];
      let b = (max - origin[axis]) / direction[axis];
      if (a > b) [a, b] = [b, a];
      near = Math.max(near, a);
      far = Math.min(far, b);
      if (near > far) return Infinity;
    }
  }
  return near <= maxDistance ? near : Infinity;
}

// Camera aim, muzzle clearance, touch assist and enemy fire use the same cover.
export function rayObstructionDistance(origin, direction, maxDistance, scenery, cars = [], excludeCar = null) {
  const boxes = Array.isArray(scenery) ? scenery : scenery.along(origin, direction, maxDistance);
  let nearest = Infinity;
  for (const box of boxes) nearest = Math.min(nearest, rayBoxDistance(origin, direction, box, Math.min(nearest, maxDistance)));
  for (const car of cars) if (car !== excludeCar) nearest = Math.min(nearest, rayBoxDistance(origin, direction, carCollider(car), Math.min(nearest, maxDistance)));
  return nearest;
}

export function seededRandom(seed = 314159) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}
