import { clamp } from './flight.mjs';

const steering = new Set(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','Space','ControlLeft','ControlRight',
  'ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight','KeyJ','KeyX']);

export function flightInput(surface, { active, command, limit, recenterOptions }) {
  const held = new Set();
  const mouse = { x: 0, y: 0, firing: false };
  const touchLook = { x: 0, y: 0 };
  const touchThrust = { x: 0, y: 0 };
  const gamepadCommands = ['KeyT','KeyF','KeyC','KeyV'];
  let lastPadButtons = [];

  function center() { mouse.x = 0; mouse.y = 0; }
  function reset() {
    held.clear();
    center();
    mouse.firing = false;
    touchLook.x = touchLook.y = touchThrust.x = touchThrust.y = 0;
  }

  addEventListener('keydown', event => {
    if (event.target.matches('input,textarea,button,summary,a') && !active()) return;
    if (!active()) return;
    if (event.metaKey || event.altKey) return;
    if (steering.has(event.code)) {
      event.preventDefault();
      held.add(event.code);
    } else if (!event.repeat && command(event.code)) event.preventDefault();
  });
  addEventListener('keyup', event => held.delete(event.code));
  addEventListener('blur', reset);
  addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
  surface.addEventListener('contextmenu', event => { if (active()) event.preventDefault(); });
  surface.addEventListener('pointerdown', event => {
    if (!active() || event.pointerType === 'touch') return;
    if (event.button === 0) mouse.firing = true;
    if (event.button === 2) {
      center();
      try { surface.requestPointerLock?.()?.catch?.(() => {}); } catch { /* Absolute aim remains available. */ }
    }
  });
  addEventListener('pointerup', () => { mouse.firing = false; });
  addEventListener('pointermove', event => {
    if (!active() || event.pointerType !== 'mouse') return;
    const radius = Math.max(85, Math.min(innerWidth, innerHeight) * .31);
    if (document.pointerLockElement === surface) {
      mouse.x = clamp(mouse.x + event.movementX / radius, -1.25, 1.25);
      mouse.y = clamp(mouse.y + event.movementY / radius, -1.25, 1.25);
    } else {
      mouse.x = clamp((event.clientX - innerWidth / 2) / radius, -1.25, 1.25);
      mouse.y = clamp((event.clientY - innerHeight / 2) / radius, -1.25, 1.25);
    }
  });
  surface.addEventListener('wheel', event => {
    if (!active()) return;
    event.preventDefault();
    limit(-Math.sign(event.deltaY));
  }, { passive: false });

  function bindPad(id, target) {
    const pad = document.getElementById(id);
    let pointer, originX, originY;
    pad.addEventListener('pointerdown', event => {
      if (!active() || pointer !== undefined) return;
      pointer = event.pointerId;
      originX = event.clientX;
      originY = event.clientY;
      pad.setPointerCapture(pointer);
    });
    pad.addEventListener('pointermove', event => {
      if (event.pointerId !== pointer) return;
      target.x = clamp((event.clientX - originX) / 43, -1, 1);
      target.y = clamp((event.clientY - originY) / 43, -1, 1);
    });
    function release(event) {
      if (event.pointerId !== pointer) return;
      pointer = undefined;
      target.x = target.y = 0;
    }
    for (const name of ['pointercancel','pointerup','lostpointercapture']) pad.addEventListener(name, release);
  }
  bindPad('look-pad', touchLook);
  bindPad('thrust-pad', touchThrust);
  for (const button of document.querySelectorAll('[data-key]')) {
    const key = button.dataset.key;
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      if (steering.has(key)) held.add(key);
      else command(key);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
      button.addEventListener(type, () => held.delete(key));
    }
  }

  function read() {
    const { sensitivity, invert } = recenterOptions();
    const has = key => Number(held.has(key));
    const pad = Array.from(navigator.getGamepads?.() ?? []).find(item => item?.mapping === 'standard');
    const axis = index => pad?.axes[index] ?? 0;
    const btn = index => Number(pad?.buttons[index]?.pressed ?? false);
    const trigger = index => pad?.buttons[index]?.value ?? 0;
    gamepadCommands.forEach((key, index) => {
      const down = btn(index);
      if (down && !lastPadButtons[index]) command(key);
      lastPadButtons[index] = down;
    });
    const filter = value => Math.sign(value) * (clamp((Math.abs(value) - .045) / .955, 0, 1) ** 1.45);
    const steeringX = filter(clamp(mouse.x + touchLook.x + axis(2), -1, 1));
    const steeringY = filter(clamp(mouse.y + touchLook.y + axis(3), -1, 1));
    const digitalPitch = has('ArrowUp') - has('ArrowDown');
    const digitalYaw = has('ArrowLeft') - has('ArrowRight');
    return {
      x: clamp(has('KeyD') - has('KeyA') + touchThrust.x + axis(0), -1, 1),
      y: clamp(has('Space') - Math.max(has('ControlLeft'),has('ControlRight')) + btn(12) - btn(13), -1, 1),
      z: clamp(has('KeyS') - has('KeyW') + touchThrust.y + axis(1), -1, 1),
      roll: clamp(has('KeyQ') - has('KeyE') + btn(4) - btn(5), -1, 1),
      pitch: clamp(digitalPitch + steeringY * (invert ? 1 : -1) * sensitivity, -1, 1),
      yaw: clamp(digitalYaw - steeringX * sensitivity, -1, 1),
      boost: Boolean(has('ShiftLeft') || has('ShiftRight') || trigger(6) > .5),
      brake: Boolean(has('KeyX') || btn(10)),
      fire: Boolean(mouse.firing || has('KeyJ') || trigger(7) > .5),
      stickX: steeringX, stickY: steeringY,
    };
  }

  return { center, read, reset };
}
