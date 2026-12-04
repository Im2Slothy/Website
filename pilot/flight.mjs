import { Euler, Quaternion, Vector3 } from './vendor/three.module.min.mjs';

export const STEP = 1 / 120;
export const BOLT_SPEED = 745;
export const PROFILES = {
  balanced: { engine: 1, weapons: 1, shield: 1 },
  engines: { engine: 1.5, weapons: .76, shield: .75 },
  weapons: { engine: .85, weapons: 1.4, shield: .8 },
  shields: { engine: .88, weapons: .78, shield: 1.55 },
};
export const FRAMES = {
  player: { speed: 228, hull: 100, shield: 100, thrust: 83, side: 51, turn: 1.24, radius: 6 },
  raider: { speed: 192, hull: 50, shield: 35, thrust: 69, side: 44, turn: 1.36, radius: 6.5 },
  ace: { speed: 219, hull: 76, shield: 60, thrust: 82, side: 49, turn: 1.51, radius: 7 },
  drone: { speed: 83, hull: 26, shield: 18, thrust: 35, side: 24, turn: .8, radius: 7 },
};
export const ZERO = Object.freeze({ x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, boost: false, brake: false });

export function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }

export function ship(frame = 'player') {
  const spec = FRAMES[frame];
  return {
    spec, frame, position: new Vector3(), velocity: new Vector3(), orientation: new Quaternion(),
    angular: new Vector3(), hull: spec.hull, shield: spec.shield, damageAt: -10,
    boost: 100, boostedAt: -10, heat: 0, overheating: false, shotAt: -10,
    limiter: 1, coupled: true, transit: false, profile: 'balanced', boosting: false,
    local: new Vector3(), desired: new Vector3(), force: new Vector3(), rotation: new Euler(0, 0, 0, 'YXZ'),
    inverse: new Quaternion(), deltaRotation: new Quaternion(),
  };
}

export function speedLimit(craft) {
  return craft.spec.speed * craft.limiter * (craft.transit ? 2.05 : 1);
}

export function stepFlight(craft, input, dt, time) {
  const power = PROFILES[craft.profile];
  craft.boosting = input.boost && craft.boost > (craft.boosting ? .1 : 8);
  if (craft.boosting) {
    craft.boost = Math.max(0, craft.boost - 26 * dt);
    craft.boostedAt = time;
  } else if (time - craft.boostedAt > .6) {
    craft.boost = Math.min(100, craft.boost + 15 * power.engine * dt);
  }
  const angularResponse = 1 - Math.exp(-dt * 9);
  const rate = craft.spec.turn * (craft.transit ? .78 : 1);
  const desired = craft.desired.set(input.pitch * rate, input.yaw * rate * 1.08, input.roll * rate * 1.57);
  craft.angular.lerp(desired, angularResponse);
  craft.rotation.set(craft.angular.x * dt, craft.angular.y * dt, craft.angular.z * dt);
  craft.orientation.multiply(craft.deltaRotation.setFromEuler(craft.rotation)).normalize();
  const inverse = craft.inverse.copy(craft.orientation).invert();
  const local = craft.local.copy(craft.velocity).applyQuaternion(inverse);
  const boost = craft.boosting ? 1.61 : 1;
  const limit = speedLimit(craft) * (craft.boosting ? 1.24 : 1);
  const axes = desired.set(input.x, input.y, input.z);
  axes.clampLength(0, 1);
  let forward = craft.spec.thrust * boost;
  let lateral = craft.spec.side * boost;
  let retro = forward * .67;
  const force = craft.force;
  if (input.brake) {
    forward *= 1.38; lateral *= 1.55; retro *= 1.55;
    force.copy(local).multiplyScalar(-4);
  } else if (craft.coupled) {
    axes.set(axes.x * limit * .66, axes.y * limit * .55, axes.z * limit * (axes.z > 0 ? .41 : 1));
    force.copy(axes).sub(local).multiplyScalar(2.35);
  } else {
    force.set(axes.x * lateral, axes.y * lateral, axes.z * (axes.z > 0 ? retro : forward));
    const speed = local.length();
    if (speed > limit && speed > 0) {
      const outward = force.dot(local) / (speed * speed);
      const limiter = clamp((speed - limit) / 30, 0, 1);
      force.addScaledVector(local, -Math.max(0, outward) * limiter - limiter * .085);
    }
  }
  force.set(clamp(force.x, -lateral, lateral), clamp(force.y, -lateral * .87, lateral * .87),
    clamp(force.z, -forward, retro));
  const authority = clamp(force.x ** 2 / lateral ** 2 + force.y ** 2 / lateral ** 2 +
    force.z ** 2 / (force.z > 0 ? retro ** 2 : forward ** 2), 1, Infinity);
  force.multiplyScalar(power.engine ** .25 / Math.sqrt(authority)).applyQuaternion(craft.orientation);
  craft.velocity.addScaledVector(force, dt);
  craft.position.addScaledVector(craft.velocity, dt);
  if (craft.transit) craft.shield = Math.max(0, craft.shield - 62 * dt);
  else if (time - craft.damageAt > 3.5) craft.shield = Math.min(craft.spec.shield, craft.shield + 12 * power.shield * dt);
  const cooling = time - craft.shotAt > .22 ? 33 : 7;
  craft.heat = Math.max(0, craft.heat - cooling * power.weapons * dt);
  if (craft.heat < 47) craft.overheating = false;
}

export function fire(craft, time) {
  if (craft.transit || craft.overheating || time - craft.shotAt < .155) return false;
  craft.shotAt = time;
  craft.heat = Math.min(100, craft.heat + 10 / PROFILES[craft.profile].weapons);
  if (craft.heat >= 100) craft.overheating = true;
  return true;
}

export function damage(craft, amount, time) {
  craft.damageAt = time;
  const absorbed = Math.min(craft.shield, amount);
  craft.shield -= absorbed;
  craft.hull = Math.max(0, craft.hull - amount + absorbed);
}

export function interceptTime(offset, relativeVelocity, projectileSpeed) {
  const c = offset.lengthSq();
  const a = relativeVelocity.lengthSq() - projectileSpeed ** 2;
  const b = 2 * offset.dot(relativeVelocity);
  if (c < .0001) return 0;
  if (Math.abs(a) < .001) return b < 0 ? -c / b : null;
  const discriminant = b ** 2 - 4 * a * c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const first = (-b - root) / (2 * a);
  const second = (-b + root) / (2 * a);
  const hits = [first, second].filter(time => time >= 0);
  return hits.length ? Math.min(...hits) : null;
}

// Test the complete motion between frames so fast bolts cannot skip a ship.
export function sweptHit(projectileBefore, projectileAfter, targetBefore, targetAfter, radius, start, motion) {
  start.copy(projectileBefore).sub(targetBefore);
  motion.copy(projectileAfter).sub(targetAfter).sub(start);
  const distance = motion.lengthSq();
  const fraction = distance > 0 ? clamp(-start.dot(motion) / distance, 0, 1) : 0;
  return start.addScaledVector(motion, fraction).lengthSq() <= radius ** 2;
}
