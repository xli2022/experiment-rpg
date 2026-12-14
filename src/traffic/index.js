import * as THREE from 'three';
import { networkFor, samplePath } from './network.js';
import { createSignalProps, signalColliderSource, signalState, walkState } from './signals.js';
import { createVehicles, VEHICLE_PROFILES, TAKEOVER_HITS } from './vehicles.js';
import { createPedestrians } from './pedestrians.js';
import { createOccupants } from './occupants.js';
import { populationFor } from './population.js';
import { previewResidentAction, queueResidentLift } from './resident-actions.js';
import { createResidentNavigation } from './resident-navigation.js';
import { RESIDENT_SIT } from '../core/resident-behaviors.js';
import { carCollider, clamp, seededRandom } from '../core/physics.js';
import { vehicleDimensions } from '../core/vehicle-dimensions.js';

export { buildNetwork } from './network.js';
export { signalState, walkState } from './signals.js';
export { VEHICLE_PROFILES, TAKEOVER_HITS, IDM, idmAcceleration } from './vehicles.js';
export { populationFor } from './population.js';
export { OCCUPANTS } from './occupants.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Living streets for a world: cars that follow lanes, signals and each other,
 * and pedestrians that walk the sidewalks and cross at junctions.
 * `assets` are the character assets ({ citizen, visitors, humanBases }).
 */
export function createTraffic({ scene, world, assets, quality = 'high' }) {
  const plan = world.masterPlan;
  const network = networkFor(plan), random = seededRandom(49123);
  const root = new THREE.Group(); root.name = 'Traffic';
  const vehicles = createVehicles({ scene: root, random });
  let onFoot = true;
  const residentBodies = () => [...pedestrians.walkers, ...occupants.avatars.filter(p => p.occupant).map(p => p.occupant)];
  const residentNavigation = createResidentNavigation({ world, people: residentBodies, cars: () => [...vehicles.cars, ...vehicles.owned], onFoot: () => onFoot });
  const pedestrians = createPedestrians({ scene, network, plan, spatial: world.spatial, assets, residentNavigation, random: seededRandom(707) });
  // People inside buildings; the game updates them once the world's interior floors are up to date.
  const occupants = createOccupants({ scene, assets, residentNavigation });
  const props = createSignalProps(root, network, plan);
  // Signal poles are solid wherever the world is asked what is in the way.
  const detachSignals = world.spatial?.attach(signalColliderSource(network, plan));
  scene.add(root);
  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 4);
  let profile = VEHICLE_PROFILES[quality] ?? VEHICLE_PROFILES.high, level = quality, time = 0, scanTime = 0, first = true, target = 0, edges = [];
  let population = populationFor(world, { x: 0, z: 0 }, quality);
  const visible = (p, camera) => { if (!camera) return false; sphere.center.set(p.x, p.y + 1, p.z); return frustum.intersectsSphere(sphere); };
  const { cars, owned } = vehicles;
  function residentTarget(handle) {
    if (handle?.kind === 'walker') {
      const person = pedestrians.people.find(p => p.id === handle.id && p.life === handle.life && p.mode);
      return person ? { person, body: person, population: pedestrians } : null;
    }
    if (handle?.kind === 'occupant') {
      const person = occupants.avatars.find(p => p.id === handle.avatar && p.life === handle.life && p.occupant?.id === handle.id);
      return person ? { person, body: person.occupant, population: occupants } : null;
    }
    return null;
  }

  function populate(player, camera) {
    population = populationFor(world, player, level);
    edges = network.edgesNear(player.x, player.z, profile.radius);
    // Cars the player took over still count toward the street's budget.
    const acquired = owned.filter(car => car.trafficId !== undefined && dist(car, player) <= profile.radius + 45).length;
    target = Math.max(0, Math.min(profile.count, population.cars) - acquired);
    for (const car of [...cars]) {
      const d = dist(car, player), seen = visible(car, camera);
      if (d > profile.radius + 45 && (!seen || d > 420) || cars.length > target && !seen && d > 60 || (car.ended || car.stuck > 40) && !seen) vehicles.remove(car);
    }
    const gap = Math.max(14, population.carSpacing * .6);
    const foreground = first && camera ? network.edgesNear(player.x, player.z, 20) : [];
    const tries = foreground.length ? 24 : 0;
    for (let added = 0, attempt = 0; cars.length < target && added < (first ? target : 2) && attempt < 60 + tries && edges.length; attempt++) {
      const prefer = added < 2 && attempt < tries, choices = prefer ? foreground : edges;
      const edge = choices[Math.floor(random() * choices.length)], lanes = [...edge.lanes.forward, ...edge.lanes.backward];
      const lane = lanes[Math.floor(random() * lanes.length)], s = random() * lane.path.length;
      const p = samplePath(lane.path, s);
      const d = dist(p, player);
      if (prefer && (d > 68 || Math.abs(p.y - player.y) > 3 || !visible(p, camera))) continue;
      if (d < (first ? 30 : 55) || d > profile.radius - 10 || Math.abs(p.y - (player.y ?? 0)) > 45) continue;
      if (!first && visible(p, camera)) continue;
      if (cars.some(c => Math.abs(c.y - p.y) < 3 && dist(c, p) < gap) || owned.some(c => dist(c, p) < 10)) continue;
      // Start no faster than the car could comfortably stop before the line ahead.
      const line = lane.path.length - s - 2.4;
      if (line < 6) continue;
      vehicles.spawn(lane, s, Math.min(lane.speed * .7, 7, Math.sqrt(2 * 1.5 * (line - 4))));
      added++;
    }
  }
  function bodies(player, vehicle) {
    return cars.concat(owned.filter(car => dist(car, player) < profile.radius + 20)).map(car => {
      const { halfLength, halfWidth } = vehicleDimensions(car);
      return { x: car.x, y: car.y, z: car.z, fx: -Math.sin(car.yaw), fz: -Math.cos(car.yaw), half: halfLength,
        width: halfWidth, speed: Math.max(0, car.speed ?? 0), ref: car, kind: car === vehicle ? 'player' : 'car' };
    });
  }
  function people(player, vehicle) {
    // Someone stepping onto or crossing a crosswalk claims more of the street ahead of cars.
    // People waiting at the kerb, or held back and walking up to it (and a
    // companion with them), hold back for cars.
    const holds = p => p.mode === 'wait' || p.mode === 'walk' && p.holding;
    const list = pedestrians.walkers.map(p => ({ x: p.x, y: p.y, z: p.z, r: p.residentAction?.sitProgress ? RESIDENT_SIT.length / 2 : p.claim ? 1 : .35, size: p.residentAction?.sitProgress ? RESIDENT_SIT.length / 2 : .35, kind: 'walker',
      waiting: holds(p) || p.mode === 'follow' && !!p.leader && holds(p.leader) }));
    if (!vehicle) list.push({ x: player.x, y: player.y, z: player.z, r: .45, size: .45, kind: 'player' });
    return list;
  }
  function takeOver(car) {
    if (!cars.includes(car)) return null;
    const model = vehicles.drivable(car);
    vehicles.remove(car); owned.push(model); scene.add(model.root);
    vehicles.sync(time);
    return model;
  }

  return {
    root, network, cars, vehicles: cars, owned, pedestrians, occupants,
    residentTravelers() { return residentBodies().filter(p => p.residentAction || p.talking); },
    residentLift(from, to) {
      for (const body of residentBodies()) queueResidentLift(body, from, to, residentNavigation(body));
    },
    residentPosition(handle) {
      const target = residentTarget(handle);
      if (!target) return null;
      const { x, y, z, pose } = target.body;
      const sitProgress = target.body.residentAction?.sitProgress ?? 0;
      return { x, y, z, head: sitProgress ? 1.95 - sitProgress * .8 : pose === 'sit' ? 1.35 : 1.95, visible: target.person.root.visible };
    },
    talkToResident(handle, talking) {
      const target = residentTarget(handle);
      if (!target) return false;
      const body = target.body;
      if (talking) { body.talking ??= { yaw: body.yaw }; body.speed = 0; }
      else if (body.talking) { body.yaw = body.talking.yaw; body.talking = null; target.person.root.rotation.y = body.yaw; }
      return true;
    },
    residentContext(handle) { const target = residentTarget(handle); return target ? target.population.actionContext(target.person) : null; },
    previewResident(handle, action, player) {
      const target = residentTarget(handle);
      return target ? previewResidentAction(target.body, action, player, residentNavigation(target.body)) : { ok: false, reply: 'That resident has moved on.' };
    },
    commandResident(handle, action, player) {
      const target = residentTarget(handle);
      return target ? target.population.command(target.person, action, player) : { ok: false, reply: 'That resident has moved on. Talk to them again.' };
    },
    get time() { return time; },
    signals: { state: (node, approach) => signalState(node, approach, time), walk: (node, approach) => walkState(node, approach, time) },
    /** Advance traffic. `vehicle` is the car the player drives (if any); `range` is the visible actor range. */
    update(dt, { player, vehicle = null, camera = null, range = 65, deferVehicleSync = false }) {
      onFoot = !vehicle;
      dt = clamp(dt, 0, .1); time += dt;
      if (camera) { camera.updateMatrixWorld(); projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(projection); }
      scanTime -= dt;
      if (scanTime <= 0 || first) { scanTime = .7; populate(player, camera); }
      vehicles.update(dt, { time, bodies: bodies(player, vehicle), walkers: people(player, vehicle), crossings: pedestrians.crossings() });
      pedestrians.update(dt, { player, onFoot: !vehicle, camera, radius: range, time, cars: owned.length ? [...cars, ...owned] : cars, population });
      props.update(time, player);
      if (!deferVehicleSync) vehicles.sync(time);
      first = false;
    },
    syncVehicles() { vehicles.sync(time); },
    /** A slow or stopped traffic car within reach of `point`, for an E-press hijack. */
    hijackable(point, reach = 3.6) {
      let best = null, distance = reach;
      for (const car of cars) {
        const d = dist(car, point);
        if (d < distance && Math.abs(car.y - point.y) < 2 && car.speed < 2.5) { best = car; distance = d; }
      }
      return best;
    },
    takeOver,
    /** A shot hits a traffic car: it brakes hard, and the third hit hands it to the player. */
    hit(car) {
      if (!cars.includes(car)) return { hit: false, hitsRemaining: 0, car: null };
      car.hits++; car.panic = 2.5;
      const hitsRemaining = Math.max(0, TAKEOVER_HITS - car.hits);
      return { hit: true, hitsRemaining, car: hitsRemaining ? null : takeOver(car) };
    },
    colliders(x, z, radius = 8) { return cars.filter(c => Math.hypot(c.x - x, c.z - z) < radius + 4).map(carCollider); },
    setAtmosphere(state) { vehicles.setAtmosphere(state); vehicles.sync(time); },
    setQuality(value) { level = value; profile = VEHICLE_PROFILES[value] ?? VEHICLE_PROFILES.high; pedestrians.setQuality(value); occupants.setQuality(value); scanTime = 0; },
    /** A scene cut: everything respawns around the new position, and may appear in view. */
    reset() { vehicles.clear(); pedestrians.reset(); occupants.reset(); props.invalidate(); first = true; scanTime = 0; vehicles.sync(time); },
    snapshot() {
      return { capacity: profile.count, target, active: cars.length, district: population.district, time, drawCalls: root.children.length,
        signals: props.snapshot(), owned: owned.length,
        network: { nodes: network.nodes.length, signalized: network.nodes.filter(n => n.signalized).length, lanes: network.lanes.length, walkways: network.walk.edges.length },
        cars: cars.map(c => ({ id: c.id, x: c.x, y: c.y, z: c.z, speed: c.speed, accel: c.accel, yaw: c.yaw, pitch: c.pitch, roll: c.roll, piece: c.piece.id,
          turn: c.piece.turn ?? c.route[0]?.turn ?? null, brake: c.brake, signal: c.signal, cause: c.cause, waitingFor: c.denied, body: c.body.id, damageHits: c.hits, hitsRemaining: TAKEOVER_HITS - c.hits })) };
    },
    dispose() { vehicles.dispose(); pedestrians.dispose(); occupants.dispose(); props.dispose(); detachSignals?.(); scene.remove(root); },
  };
}
