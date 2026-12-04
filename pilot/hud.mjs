import { Quaternion, Vector3 } from './vendor/three.module.min.mjs';
import { BOLT_SPEED, clamp, interceptTime, speedLimit } from './flight.mjs';

const GREEN = '#9af7d9';
const WHITE = '#e2fbf2';
const RED = '#ff986e';
const PALE = '#8eb1aa';

export function flightHUD(canvas) {
  const ctx = canvas.getContext('2d');
  const projection = new Vector3();
  const cameraLocal = new Vector3();
  const direction = new Vector3();
  const relative = new Vector3();
  const lead = new Vector3();
  const inverse = new Quaternion();
  const radar = new Vector3();
  const byId = id => document.getElementById(id);
  const objective = byId('objective');
  const envelope = byId('envelope');
  const speed = byId('speed');
  const limiter = byId('limiter');
  const contact = byId('contact');
  const [targetName, targetRange, targetLock] = contact.children;
  const power = byId('power');
  const missiles = byId('missiles');
  const callout = byId('callout');
  const meters = ['shield','hull','boost','heat'].map(name => [byId(name),byId(name + '-text')]);
  let w = 1, h = 1, ratio = 1, lastDOM = 0;
  const coarse = matchMedia('(pointer: coarse)');

  function size(width, height, density) {
    w = width; h = height; ratio = density;
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio,0,0,ratio,0,0);
  }

  function line(x, y, endX, endY) {
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(endX,endY); ctx.stroke();
  }

  function label(text, x, y, color, align = 'center', sizePx = 10) {
    ctx.fillStyle = color;
    ctx.font = `600 ${sizePx}px ui-monospace, monospace`;
    ctx.textAlign = align;
    ctx.fillText(text,x,y);
  }

  function circle(x,y,radius) {
    ctx.beginPath(); ctx.arc(x,y,radius,0,Math.PI*2); ctx.stroke();
  }

  function bracket(x, y, radius) {
    const half = radius * .45;
    ctx.beginPath();
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      ctx.moveTo(x + sx * radius, y + sy * half);
      ctx.lineTo(x + sx * radius, y + sy * radius);
      ctx.lineTo(x + sx * half, y + sy * radius);
    }
    ctx.stroke();
  }

  function screen(world, camera) {
    cameraLocal.copy(world).applyMatrix4(camera.matrixWorldInverse);
    projection.copy(world).project(camera);
    return {
      x: (projection.x + 1) * w / 2, y: (1 - projection.y) * h / 2,
      inView: cameraLocal.z < 0 && Math.abs(projection.x) < .94 && Math.abs(projection.y) < .9,
      behind: cameraLocal.z >= 0,
    };
  }

  function reticle(player, camera, controls, target, enemies, lock) {
    const boresight = direction.set(0,0,-680).applyQuaternion(player.orientation).add(player.position);
    const aimCenter = screen(boresight, camera);
    const cx = aimCenter.x, cy = aimCenter.y;
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 1;
    ctx.globalAlpha = .75;
    circle(cx, cy, 13);
    line(cx-30,cy,cx-16,cy); line(cx+16,cy,cx+30,cy);
    line(cx,cy-25,cx,cy-16); line(cx,cy+16,cx,cy+25);
    ctx.globalAlpha = 1;
    const stickX = controls.stickX * Math.min(w,h)*.21;
    const stickY = controls.stickY * Math.min(w,h)*.21;
    if (Math.hypot(stickX,stickY) > 4) {
      ctx.strokeStyle = '#9af7d960';
      line(cx,cy,cx+stickX,cy+stickY);
      circle(cx+stickX,cy+stickY,4);
    }
    if (player.velocity.lengthSq() > 81) {
      direction.copy(player.velocity).normalize().multiplyScalar(360).add(player.position);
      const track = screen(direction,camera);
      if (track.inView) {
        ctx.strokeStyle = '#b9d5ce9a';
        circle(track.x,track.y,7);
        line(track.x-15,track.y,track.x-7,track.y);
        line(track.x+7,track.y,track.x+15,track.y);
        line(track.x,track.y-7,track.x,track.y-13);
      }
    }

    for (const enemy of enemies) {
      const point = screen(enemy.position, camera);
      if (enemy !== target && point.inView) {
        ctx.strokeStyle = '#ff986ea3';
        bracket(point.x, point.y, 10);
      }
    }
    if (!target) return;

    const marked = screen(target.position, camera);
    ctx.strokeStyle = RED;
    if (!marked.inView) {
      const x = (marked.x - w/2) * (marked.behind ? -1 : 1);
      const y = (marked.y - h/2) * (marked.behind ? -1 : 1);
      const angle = Math.atan2(y, x);
      const radiusX = w * .39, radiusY = h * .36;
      const pointerX = w/2 + Math.cos(angle) * radiusX;
      const pointerY = h/2 + Math.sin(angle) * radiusY;
      ctx.save(); ctx.translate(pointerX,pointerY); ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(9,0); ctx.lineTo(-6,-6); ctx.lineTo(-6,6); ctx.closePath(); ctx.stroke();
      ctx.restore();
      return;
    }
    const range = direction.copy(target.position).sub(player.position).length();
    bracket(marked.x,marked.y,clamp(14500 / range,18,47));
    if (lock > 0) {
      ctx.strokeStyle = lock >= 1 ? GREEN : RED;
      ctx.beginPath(); ctx.arc(marked.x,marked.y,30,-Math.PI/2, -Math.PI/2 + Math.PI*2*lock); ctx.stroke();
    }
    relative.copy(target.velocity).sub(player.velocity);
    const time = interceptTime(direction, relative, BOLT_SPEED);
    if (time === null || time > 3.1 || player.transit) return;
    lead.copy(target.position).addScaledVector(relative,time);
    const projected = screen(lead,camera);
    if (!projected.inView) return;
    ctx.strokeStyle = '#ffb58cc0';
    ctx.setLineDash([3,4]);
    line(marked.x,marked.y,projected.x,projected.y);
    ctx.setLineDash([]);
    circle(projected.x,projected.y,7);
    ctx.fillStyle = RED; ctx.fillRect(projected.x-1,projected.y-1,2,2);
  }

  function drawRadar(player, enemies, target) {
    if (coarse.matches || w < 590) return;
    const cx = 100, cy = h - 86, r = 56;
    inverse.copy(player.orientation).invert();
    ctx.save();
    ctx.translate(cx,cy);
    ctx.scale(1,.60);
    ctx.fillStyle = '#06131ba3';
    ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle = '#9af7d95a';
    circle(0,0,r); circle(0,0,r*.54); line(-r,0,r,0); line(0,-r,0,r);
    ctx.fillStyle = GREEN; ctx.fillRect(-2,-2,4,4);
    for (const enemy of enemies) {
      radar.copy(enemy.position).sub(player.position).applyQuaternion(inverse);
      const scale = Math.max(920,Math.hypot(radar.x,radar.z)) / r;
      const x = radar.x / scale, y = radar.z / scale;
      const height = clamp(radar.y / 22, -22, 22);
      ctx.strokeStyle = '#ff986e8c';
      line(x,y,x,y-height);
      ctx.fillStyle = enemy === target ? WHITE : RED;
      ctx.fillRect(x-2,y-height-2,4,4);
    }
    ctx.restore();
    label('RADAR / 920 M',cx,cy+49,PALE);
  }

  function draw(player, camera, enemies, target, state, controls, now) {
    ctx.clearRect(0,0,w,h);
    reticle(player,camera,controls,target,enemies,state.lock);
    drawRadar(player,enemies,target);
    if (state.hit > 0) {
      ctx.save(); ctx.strokeStyle = WHITE; ctx.lineWidth = 1.5;
      ctx.globalAlpha = Math.min(1,state.hit*6);
      for (const x of [-1,1]) for (const y of [-1,1]) line(w/2+x*17,h/2+y*17,w/2+x*25,h/2+y*25);
      ctx.restore();
    }
    if (state.damage > 0) {
      ctx.strokeStyle = `rgba(255,115,70,${clamp(state.damage*.7,0,.55)})`;
      ctx.lineWidth = 9;
      ctx.strokeRect(4,4,w-8,h-8);
    }
    if (now - lastDOM < 65) return;
    lastDOM = now;
    objective.textContent = state.practice ? 'FLIGHT RANGE' : `PATROL / WAVE ${state.wave}`;
    envelope.textContent = `${player.transit ? 'TRANSIT' : 'INTERCEPT'} · ${player.coupled ? 'COUPLED' : 'DECOUPLED'}`;
    speed.textContent = String(Math.round(player.velocity.length())).padStart(3,'0');
    limiter.textContent = '/ ' + Math.round(speedLimit(player));
    targetName.textContent = target?.name ?? 'NO TARGET';
    targetRange.textContent = target ? Math.round(target.position.distanceTo(player.position)) + ' M' : '—';
    targetLock.textContent = target
      ? player.transit ? 'WEAPONS OFFLINE' : state.lock >= 1 ? 'MISSILE LOCK' :
        state.lock > 0 ? 'ACQUIRING ' + Math.floor(state.lock*100) + '%' : Math.ceil(target.hull / target.spec.hull * 100) + '% HULL'
      : 'PRESS T TO SELECT';
    const values = [player.shield,player.hull,player.boost,player.heat];
    meters.forEach(([control,text],i) => {
      const value = Math.round(values[i]);
      if (control.value !== value) control.value = value;
      if (text.textContent !== String(value)) text.textContent = value;
    });
    power.textContent = player.overheating ? 'COOLING WEAPONS' : player.profile.toUpperCase() + ' POWER';
    missiles.textContent = state.missiles + (state.missiles === 1 ? ' MISSILE' : ' MISSILES');
    const message = state.messageUntil > state.time ? state.message : '';
    if (callout.textContent !== message) callout.textContent = message;
  }

  return { draw, size, clear: () => ctx.clearRect(0,0,w,h) };
}
