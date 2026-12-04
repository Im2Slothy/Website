import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from '../vendor/three.module.min.mjs';
import { BOLT_SPEED, STEP, ZERO, damage, fire, interceptTime, ship, stepFlight, sweptHit } from '../flight.mjs';

const advance = (craft, controls, duration, from = 0) => {
  const count = Math.round(duration / STEP);
  for (let step = 0; step < count; step++) stepFlight(craft,{ ...ZERO, ...controls },STEP,from + step*STEP);
};

test('six axes accelerate with independent translational and angular inertia', () => {
  const craft = ship();
  advance(craft,{ x:1, y:1, z:-1 },.8);
  assert.ok(craft.velocity.x > 12 && craft.velocity.y > 9 && craft.velocity.z < -26);
  const rateBefore = craft.angular.length();
  advance(craft,{ pitch:.55, yaw:1, roll:.65 },.35,.8);
  assert.ok(craft.angular.length() > rateBefore + 1);
  const heading = new Vector3(0,0,-1).applyQuaternion(craft.orientation);
  assert.ok(Math.abs(heading.x) > .1 && Math.abs(heading.y) > .09);
  assert.ok(Math.abs(craft.orientation.length() - 1) < 1e-9);
});

test('coupled assist stops while decoupled preserves world momentum during rotation', () => {
  const coupled = ship();
  advance(coupled,{ z:-1 },1.8);
  const initial = coupled.velocity.length();
  assert.ok(initial > 125 && initial < 155);
  advance(coupled,{},5,1.8);
  assert.ok(coupled.velocity.length() < 1);

  const drift = ship();
  drift.coupled = false;
  advance(drift,{ z:-1 },1.8);
  const velocity = drift.velocity.clone();
  advance(drift,{ yaw:1 },1.2,1.8);
  assert.ok(drift.velocity.distanceTo(velocity) < .001);
  assert.ok(Math.abs(drift.orientation.y) > .5);
  advance(drift,{ brake:true },4,3);
  assert.ok(drift.velocity.length() < 2);
});

test('boost wins acceleration, consumes charge and recharges after coasting', () => {
  const normal = ship(), boosted = ship();
  advance(normal,{ z:-1 },1);
  advance(boosted,{ z:-1, boost:true },1);
  assert.ok(boosted.velocity.length() > normal.velocity.length()*1.48);
  assert.ok(boosted.boost < 76);
  advance(boosted,{},1.5,1);
  assert.ok(boosted.boost > 85);
});

test('heat throttles continuous fire, transit disables shields and cannons', () => {
  const craft = ship();
  let time = 0;
  while (!craft.overheating && time < 5) {
    fire(craft,time);
    time += .17;
  }
  assert.ok(craft.overheating);
  assert.equal(fire(craft,time),false);
  advance(craft,{},3,time);
  assert.equal(craft.overheating,false);
  craft.transit = true;
  advance(craft,{ z:-1 },3,time+3);
  assert.equal(craft.shield,0);
  assert.equal(fire(craft,time+6),false);
});

test('shield absorbs first, damage interrupts regeneration, and shields regenerate afterward', () => {
  const craft = ship();
  damage(craft,110,1);
  assert.equal(craft.shield,0);
  assert.equal(craft.hull,90);
  advance(craft,{},2,1);
  assert.equal(craft.shield,0);
  advance(craft,{},4,3);
  assert.ok(craft.shield > 20);
  assert.equal(craft.hull,90);
});

test('lead uses relative motion; swept collision catches fast projectile crossings', () => {
  const origin = new Vector3();
  const target = new Vector3(0,0,-700);
  const motion = new Vector3(140,0,0);
  const time = interceptTime(target,motion,BOLT_SPEED);
  assert.ok(time > .95 && time < .97);
  assert.ok(Math.abs(target.clone().addScaledVector(motion,time).length() - BOLT_SPEED*time) < 1e-6);
  assert.equal(interceptTime(target,new Vector3(0,0,-2*BOLT_SPEED),BOLT_SPEED),null);
  assert.equal(sweptHit(origin,new Vector3(0,0,-35),new Vector3(0,0,-20),new Vector3(0,0,-23),2,new Vector3(),new Vector3()),true);
  assert.equal(sweptHit(origin,new Vector3(0,0,-35),new Vector3(9,0,-20),new Vector3(9,0,-23),2,new Vector3(),new Vector3()),false);
});
