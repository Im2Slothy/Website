import * as T from './pilot/vendor/three.module.min.mjs';
import { BOLT_SPEED, STEP, ZERO, clamp, damage, fire, interceptTime, ship, stepFlight, sweptHit } from './pilot/flight.mjs';
import { flightHUD } from './pilot/hud.mjs';
import { flightInput } from './pilot/input.mjs';
import { effects, makeFighter, makeWorld, randomSource } from './pilot/world.mjs';

const get = id => document.getElementById(id);
const surface = get('world');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function synth() {
  let audio;
  const sound = {
    laser: [260,95,.11,.075,'triangle'], contact: [720,480,.08,.07,'sine'],
    shield: [135,68,.19,.10,'sawtooth'], lock: [680,1000,.14,.055,'sine'],
    explosion: [85,28,.39,.13,'triangle'], missile: [95,185,.27,.10,'sawtooth'],
  };
  function open() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      audio ??= new Audio();
      audio.resume().catch(() => {});
    } catch { /* Flight remains playable with audio unavailable. */ }
  }
  function play(name) {
    if (!audio || audio.state !== 'running' || get('mute').checked) return;
    const [from,to,duration,gain,type] = sound[name];
    const time = audio.currentTime;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from,time);
    oscillator.frequency.exponentialRampToValueAtTime(to,time+duration);
    volume.gain.setValueAtTime(.001,time);
    volume.gain.linearRampToValueAtTime(gain,time+.009);
    volume.gain.exponentialRampToValueAtTime(.001,time+duration);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start(time); oscillator.stop(time+duration);
  }
  return { open, play };
}

function flightGame() {
  const renderer = new T.WebGLRenderer({ canvas: surface, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  const camera = new T.PerspectiveCamera(61,1,.17,42000);
  const world = makeWorld();
  const effect = effects(world.scene);
  const audio = synth();
  const hud = flightHUD(get('instruments'));
  const visual = makeFighter();
  world.scene.add(visual.model);
  const random = randomSource(827133);
  const forward = new T.Vector3(0,0,-1);
  const orientation = new T.Quaternion();
  const previewAngle = new T.Euler(.08,-.54,-.11);
  const scratch = Array.from({ length: 8 }, () => new T.Vector3());
  const [a,b,c,d,e,f,g,j] = scratch;
  let player;
  let enemies = [];
  let shots = [];
  let sparks = [];
  let target = null;
  let mode = 'briefing';
  let practice = false;
  let chase = false;
  let accumulator = 0;
  let lastFrame = 0;
  let controls = ZERO;
  let cooldown = 0;
  let waveReady = 0;
  let gunSide = -1;
  let lockSound = false;
  const state = {
    time: 0, wave: 0, kills: 0, hits: 0, fired: 0, missiles: 4, lock: 0,
    hit: 0, damage: 0, message: '', messageUntil: 0, practice: false,
  };

  function announce(text, duration = 2.1) {
    state.message = text;
    state.messageUntil = state.time + duration;
  }

  function switchScreen(next) {
    mode = next;
    const active = next === 'flying';
    get('briefing').hidden = next !== 'briefing';
    get('hud').hidden = !active;
    get('pause').hidden = next !== 'paused';
    get('debrief').hidden = next !== 'debrief';
    get('sim').classList.toggle('in-flight',active);
    get('sim').classList.toggle('cockpit',!chase);
    if (!active) {
      if (document.pointerLockElement === surface) document.exitPointerLock?.();
      input.reset();
      hud.clear();
    }
    const focus = { flying: surface, paused: get('resume'), debrief: get('relaunch'), briefing: get('launch') };
    focus[next].focus({ preventScroll: true });
  }

  function addEnemy(index, count) {
    const frame = practice ? 'drone' : state.wave >= 3 && index === count - 1 ? 'ace' : 'raider';
    const craft = ship(frame);
    const view = makeFighter(true);
    craft.model = view.model;
    craft.exhaust = view.exhaust;
    craft.before = new T.Vector3();
    craft.gunDirection = new T.Vector3();
    craft.phase = random() * Math.PI * 2;
    craft.name = practice ? 'RANGE DRONE ' + (index + 1) :
      frame === 'ace' ? 'SABLE ACE' : 'SABLE ' + String(index+1).padStart(2,'0');
    const lateral = index === 0 ? 5 : (index % 2 ? -1 : 1) * (78 + index * 19);
    const entry = a.set(lateral, (index % 3 - 1) * 14, -(practice ? 245 : 420) - index * 79);
    craft.position.copy(entry.applyQuaternion(player.orientation)).add(player.position);
    craft.orientation.copy(player.orientation).multiply(orientation.setFromAxisAngle(b.set(0,1,0),Math.PI));
    craft.before.copy(craft.position);
    craft.model.position.copy(craft.position);
    craft.model.quaternion.copy(craft.orientation);
    craft.nextAttack = state.time + 8 + index*.7;
    world.scene.add(craft.model);
    enemies.push(craft);
  }

  function nextWave() {
    state.wave++;
    const count = practice ? 3 : Math.min(5, state.wave + 1);
    if (!practice && state.wave > 1) {
      player.hull = Math.min(player.spec.hull, player.hull + 22);
      player.boost = Math.min(100, player.boost + 40);
      state.missiles = Math.min(4,state.missiles + 2);
    }
    for (let i = 0; i < count; i++) addEnemy(i,count);
    target = enemies[0];
    waveReady = 0;
    state.lock = 0;
    lockSound = false;
    announce(practice ? 'Range clear for live fire. Drones are unarmed.' : `Wave ${state.wave} · Hostiles ahead`,3.6);
  }

  function begin(asPractice) {
    for (const enemy of enemies) world.scene.remove(enemy.model);
    player = ship();
    player.before = new T.Vector3();
    practice = asPractice;
    enemies = []; shots = []; sparks = [];
    target = null; waveReady = 0; cooldown = 0; gunSide = -1; lockSound = false;
    Object.assign(state,{ time:0,wave:0,kills:0,hits:0,fired:0,missiles:4,lock:0,hit:0,damage:0,practice });
    chase = false;
    controls = ZERO;
    accumulator = 0;
    input.reset();
    audio.open();
    visual.model.visible = false;
    nextWave();
    switchScreen('flying');
  }

  function chooseTarget() {
    if (!enemies.length) return;
    const index = enemies.indexOf(target);
    target = enemies[(index+1) % enemies.length];
    state.lock = 0;
    lockSound = false;
    announce(target.name + ' selected',1.5);
  }

  function missile() {
    if (player.transit) { announce('Weapons offline in transit'); return; }
    if (state.lock < 1 || !target) { announce('Keep target in sights to lock'); return; }
    if (state.missiles === 0) { announce('Missile racks empty'); return; }
    if (cooldown > state.time) return;
    const position = a.set(0,-.72,-8).applyQuaternion(player.orientation).add(player.position);
    const direction = b.copy(forward).applyQuaternion(player.orientation);
    shots.push({
      position: position.clone(), before: position.clone(), velocity: direction.multiplyScalar(310).addScaledVector(player.velocity,.42).clone(),
      enemy: false, missile: true, target, life: 7, amount: 63,
    });
    state.missiles--;
    cooldown = state.time + 1.2;
    announce('Missile away',1.2);
    audio.play('missile');
  }

  function command(code) {
    if (mode !== 'flying') return false;
    switch (code) {
      case 'Escape': case 'KeyP': switchScreen('paused'); break;
      case 'KeyC':
        player.coupled = !player.coupled;
        announce(player.coupled ? 'Coupled · Flight assist engaged' : 'Decoupled · Momentum retained');
        break;
      case 'KeyB':
        player.transit = !player.transit;
        state.lock = 0;
        announce(player.transit ? 'Transit · Weapons and shields offline' : 'Intercept · Combat systems online');
        break;
      case 'KeyV':
        chase = !chase;
        get('sim').classList.toggle('cockpit',!chase);
        break;
      case 'KeyT': chooseTarget(); break;
      case 'KeyF': missile(); break;
      case 'KeyZ': input.center(); break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': {
        player.profile = ['balanced','engines','weapons','shields'][Number(code.at(-1))-1];
        announce('Power · ' + player.profile);
        break;
      }
      default: return false;
    }
    return true;
  }

  const input = flightInput(surface,{
    active: () => mode === 'flying', command,
    limit: direction => { player.limiter = clamp(player.limiter + direction*.07,.25,1); },
    recenterOptions: () => ({ sensitivity: Number(get('sensitivity').value), invert: get('invert').checked }),
  });

  function createBolt(craft, aim, enemy) {
    if (shots.length >= 154) return;
    const side = enemy ? 0 : (gunSide *= -1) * 3.0;
    const position = a.set(side,-.24,-8).applyQuaternion(craft.orientation).add(craft.position);
    const velocity = b.copy(aim).multiplyScalar(enemy ? 490 : BOLT_SPEED).add(craft.velocity);
    shots.push({
      position: position.clone(), before: position.clone(), velocity: velocity.clone(),
      enemy, life: enemy ? 2.4 : 2.65, amount: enemy ? (craft.frame === 'ace' ? 13 : 8) : 17,
    });
    if (!enemy) { state.fired++; audio.play('laser'); }
  }

  function debris(position, major) {
    if (sparks.length > 180) sparks.splice(0, major ? 40 : 12);
    const color = major ? 0xff9d61 : 0xadfff0;
    for (let i = 0; i < (major ? 30 : 7); i++) {
      const speed = major ? 90 : 128;
      sparks.push({ position: position.clone(),
        velocity: new T.Vector3((random()-.5)*speed,(random()-.5)*speed,(random()-.5)*speed),
        size: major ? .65 + random()*1.9 : .3 + random()*.55,
        life: (major ? .52 : .18) + random()*.34, color,
      });
    }
  }

  function eliminate(craft) {
    debris(craft.position,true);
    audio.play('explosion');
    if (craft === player) {
      const elapsed = Math.floor(state.time);
      const accuracy = state.fired ? Math.min(100,Math.round(state.hits/state.fired*100)) : 0;
      get('debrief-stats').textContent = `${state.kills} contacts down · Wave ${state.wave} · ${elapsed}s airborne · ${accuracy}% cannon accuracy`;
      switchScreen('debrief');
      return;
    }
    world.scene.remove(craft.model);
    enemies.splice(enemies.indexOf(craft),1);
    state.kills++;
    if (target === craft) {
      target = null; state.lock = 0; lockSound = false;
      // Keep another nearby contact tracked when the current one is destroyed.
      if (enemies.length) target = enemies.reduce((best,item) =>
        item.position.distanceToSquared(player.position) < best.position.distanceToSquared(player.position) ? item : best);
    }
    if (enemies.length) announce(craft.name + ' destroyed');
    else {
      announce(practice ? 'Targets cleared · New drones inbound' : 'Wave clear · Repair and resupply incoming',4);
      waveReady = state.time + 4;
    }
  }

  function applyHit(craft, amount, position, fromMissile = false) {
    damage(craft,amount,state.time);
    if (craft === player) {
      state.damage = .71;
      audio.play('shield');
    } else {
      state.hit = .24;
      if (!fromMissile) state.hits++;
      audio.play('contact');
    }
    if (craft.hull === 0) eliminate(craft);
    else debris(position,false);
  }

  function ai(craft, dt) {
    const delta = c.copy(player.position).sub(craft.position);
    const distance = delta.length();
    const approach = d.copy(delta).normalize();
    const local = e.copy(approach).applyQuaternion(orientation.copy(craft.orientation).invert());
    const sway = state.time * (craft.frame === 'ace' ? .93 : .64) + craft.phase;
    const orbit = practice ? .36 : distance < 225 ? .47 : .10;
    const control = {
      x: Math.sin(sway) * orbit, y: Math.cos(sway*.73) * orbit * .63,
      z: practice ? -.20 - Math.sin(sway)*.07 : distance > 430 ? -.88 : distance < 76 ? .35 : -.30,
      pitch: clamp(local.y * 2.3,-1,1), yaw: clamp(-local.x * 2.4,-1,1),
      roll: clamp(-local.x*.55+Math.cos(sway)*.18,-1,1),
      boost: !practice && distance > 780 && craft.boost > 25, brake: false,
    };
    if (local.z > .05 && Math.abs(local.x) < .17) control.yaw = Math.sin(craft.phase) < 0 ? -1 : 1;
    if (distance < 56 && !practice) control.x = Math.cos(craft.phase) < 0 ? -1 : 1;
    craft.before.copy(craft.position);
    stepFlight(craft,control,dt,state.time);
    if (practice || distance > 680 || distance < 52 || state.time < craft.nextAttack) return;
    f.copy(player.velocity).sub(craft.velocity);
    const t = interceptTime(delta,f,490);
    if (t === null) return;
    const aim = craft.gunDirection.copy(delta).addScaledVector(f,t).normalize();
    if (g.copy(forward).applyQuaternion(craft.orientation).dot(aim) < .94) return;
    aim.x += (random()-.5)*.033; aim.y += (random()-.5)*.033; aim.normalize();
    createBolt(craft,aim,true);
    craft.nextAttack = state.time + (craft.frame === 'ace' ? .53 : .77) + random()*.48;
  }

  function updateProjectiles(dt) {
    for (let index = shots.length-1; index >= 0; index--) {
      const shot = shots[index];
      shot.before.copy(shot.position);
      shot.life -= dt;
      if (shot.missile && enemies.includes(shot.target)) {
        const desired = c.copy(shot.target.position).addScaledVector(shot.target.velocity,.20).sub(shot.position).normalize();
        const currentSpeed = Math.min(570,shot.velocity.length()+120*dt);
        const currentDirection = d.copy(shot.velocity).normalize();
        if (currentDirection.dot(desired) > -.52) {
          shot.velocity.copy(currentDirection.lerp(desired,Math.min(1,dt*2.25)).normalize().multiplyScalar(currentSpeed));
        }
      }
      shot.position.addScaledVector(shot.velocity,dt);
      let struck = null;
      if (shot.life > 0 && shot.position.distanceToSquared(player.position) < 8000**2) {
        const targets = shot.enemy ? [player] : enemies;
        struck = targets.find(craft => craft.hull > 0 &&
          sweptHit(shot.before,shot.position,craft.before,craft.position,craft.spec.radius,e,f));
        const blocked = !struck && world.obstacles.some(rock =>
          shot.position.distanceToSquared(rock.position) < (rock.radius + 9) ** 2);
        if (!struck && !blocked) continue;
        if (blocked) debris(shot.position,false);
      }
      shots.splice(index,1);
      if (struck) applyHit(struck,shot.amount,shot.position,shot.missile);
    }
  }

  function collide(craft, hurt = false) {
    for (const hazard of world.obstacles) {
      const normal = a.copy(craft.position).sub(hazard.position);
      const range = hazard.radius + craft.spec.radius*.64;
      if (normal.lengthSq() >= range**2) continue;
      if (normal.lengthSq() < .0001) normal.set(0,1,0);
      normal.normalize();
      const incoming = craft.velocity.dot(normal);
      craft.position.copy(hazard.position).addScaledVector(normal,range+.07);
      if (incoming < 0) {
        craft.velocity.addScaledVector(normal,-incoming*1.2);
        if (hurt && -incoming > 21) applyHit(craft,clamp(-incoming*.24,5,44),craft.position);
      }
    }
  }

  function updateLock(dt) {
    if (!target || player.transit) return;
    const offset = a.copy(target.position).sub(player.position);
    const canLock = offset.lengthSq() < 890**2 &&
      b.copy(forward).applyQuaternion(player.orientation).dot(offset.normalize()) > .966;
    state.lock = clamp(state.lock + dt * (canLock ? .66 : -1.05),0,1);
    if (state.lock >= 1 && !lockSound) { audio.play('lock'); lockSound = true; }
    if (state.lock < .78) lockSound = false;
  }

  function simulate(dt) {
    state.time += dt;
    state.hit = Math.max(0,state.hit-dt);
    state.damage = Math.max(0,state.damage-dt*1.8);
    if (waveReady && state.time >= waveReady) nextWave();
    player.before.copy(player.position);
    stepFlight(player,controls,dt,state.time);
    if (controls.fire && fire(player,state.time)) createBolt(player,j.copy(forward).applyQuaternion(player.orientation),false);
    collide(player,true);
    if (mode !== 'flying') return;
    for (const craft of enemies) { ai(craft,dt); collide(craft); }
    updateProjectiles(dt);
    updateLock(dt);
    for (let i = sparks.length-1; i >= 0; i--) {
      const spark = sparks[i];
      spark.life -= dt;
      if (spark.life <= 0) sparks.splice(i,1);
      else spark.position.addScaledVector(spark.velocity,dt);
    }
    const distance = player.position.length();
    if (distance > 6050) {
      announce('Patrol boundary · Turn toward the relay',1);
      if (distance > 6400) {
        player.position.setLength(6400);
        const normal = a.copy(player.position).normalize();
        const outward = player.velocity.dot(normal);
        if (outward > 0) player.velocity.addScaledVector(normal,-outward);
      }
    }
  }

  function pilotCamera(dt) {
    const speed = player.velocity.length();
    const offset = chase ? a.set(0,9,37) : a.set(0,1.25,-3.6);
    offset.applyQuaternion(player.orientation);
    camera.position.copy(player.position).add(offset);
    if (state.damage > 0 && !reduced.matches) {
      camera.position.x += Math.sin(state.time*84)*state.damage*.28;
      camera.position.y += Math.sin(state.time*59)*state.damage*.22;
    }
    camera.quaternion.copy(player.orientation);
    if (chase) camera.rotateX(-.03);
    const desired = 61 + Math.min(10,speed/44) + (player.boosting ? 4 : 0);
    camera.fov = T.MathUtils.lerp(camera.fov,reduced.matches ? 61 : desired,1-Math.exp(-dt*5));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    visual.model.visible = chase && player.hull > 0;
    visual.model.position.copy(player.position);
    visual.model.quaternion.copy(player.orientation);
  }

  function preview(time) {
    const move = reduced.matches ? 0 : Math.sin(time*.00041);
    camera.fov = 53;
    const compact = camera.aspect < 1;
    camera.position.set(-24, 12, 53);
    camera.lookAt(compact ? 9 : -20, compact ? 3 : 0, -80);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    visual.model.visible = true;
    visual.model.position.set(compact ? 14 : 36, 3+move*2.6, -63);
    previewAngle.y = -.61+move*.12;
    visual.model.quaternion.setFromEuler(previewAngle);
  }

  function drawModel(craft) {
    craft.model.position.copy(craft.position);
    craft.model.quaternion.copy(craft.orientation);
    for (const jet of craft.exhaust) jet.scale.z = (craft.boosting ? 1.55 : .77) + Math.sin(state.time * 38) * .09;
  }

  function frame(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.min((now-lastFrame)/1000,.065);
    lastFrame = now;
    if (mode === 'briefing') preview(now);
    if (mode === 'flying') {
      controls = input.read();
      accumulator += dt;
      while (accumulator >= STEP && mode === 'flying') { simulate(STEP); accumulator -= STEP; }
      pilotCamera(dt);
      if (mode === "flying") hud.draw(player,camera,enemies,target,state,controls,now);
    }
    if (mode === 'briefing' || mode === 'flying') {
      for (const craft of enemies) drawModel(craft);
      for (const jet of visual.exhaust) jet.scale.z = player?.boosting ? 1.7 : .95;
      world.decorate(camera.position,mode === 'flying' ? player.velocity.length() : 0,dt);
      effect.render(shots,sparks);
    }
    renderer.render(world.scene,camera);
  }

  function resize() {
    const width = innerWidth, height = Math.max(1,innerHeight);
    const density = Math.min(devicePixelRatio,1.5);
    renderer.setPixelRatio(density);
    renderer.setSize(width,height,false);
    camera.aspect = width/height;
    camera.updateProjectionMatrix();
    hud.size(width,height,density);
  }

  function briefing() {
    for (const enemy of enemies) world.scene.remove(enemy.model);
    enemies = []; shots = []; sparks = [];
    target = null;
    switchScreen('briefing');
  }

  surface.tabIndex = -1;
  get('launch').addEventListener('click',() => begin(false));
  get('practice').addEventListener('click',() => begin(true));
  get('resume').addEventListener('click',() => { input.reset(); switchScreen('flying'); });
  get('pause-restart').addEventListener('click',() => begin(practice));
  get('open-pause').addEventListener('click',() => command('KeyP'));
  get('return-briefing').addEventListener('click',briefing);
  get('debrief-back').addEventListener('click',briefing);
  get('relaunch').addEventListener('click',() => begin(practice));
  addEventListener('keydown',event => {
    if (!event.defaultPrevented && !event.repeat && mode === "paused" && ["Escape","KeyP"].includes(event.code)) get('resume').click();
  });
  addEventListener('resize',resize);
  addEventListener('visibilitychange',() => { if (mode === 'flying' && document.hidden) switchScreen('paused'); });
  // A context can be lost on low-memory devices. Keep the navigation and reload recovery visible.
  surface.addEventListener('webglcontextlost',event => {
    event.preventDefault();
    renderer.setAnimationLoop(null);
    briefing();
    get('load-status').textContent = 'Graphics context lost. Reload to restart flight systems.';
    get('launch').disabled = get('practice').disabled = true;
  });
  resize();
  renderer.setAnimationLoop(frame);
  get('launch').disabled = get('practice').disabled = false;
  get('load-status').textContent = '';
}

try {
  flightGame();
} catch (error) {
  console.error('Pilot initialization failed',error);
  get('load-status').textContent = 'Flight requires WebGL 2. Enable hardware acceleration or try a browser with WebGL 2 support.';
}
