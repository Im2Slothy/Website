import * as T from './vendor/three.module.min.mjs';

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const material = (color, roughness = .57, metalness = .48) =>
  new T.MeshStandardMaterial({ color, roughness, metalness, flatShading: true });

function part(group, geometry, surface, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  group.add(mesh);
  return mesh;
}

function hullShape() {
  const sections = [
    [-9.8, .34, .28, -.20], [-5.2, 2.11, .86, -.05],
    [-1.6, 2.84, 1.30, .13], [3.9, 2.42, 1.0, 0], [7.1, 1.6, .73, 0],
  ];
  const vertices = [];
  const indices = [];
  for (const [z, width, height, center] of sections) {
    for (let side = 0; side < 8; side++) {
      const angle = (side + .5) * Math.PI / 4;
      vertices.push(Math.cos(angle) * width, Math.sin(angle) * height + center, z);
    }
  }
  for (let section = 0; section < sections.length - 1; section++) {
    for (let side = 0; side < 8; side++) {
      const a = section * 8 + side;
      const b = section * 8 + (side + 1) % 8;
      indices.push(a, a + 8, b, b, a + 8, b + 8);
    }
  }
  for (let side = 1; side < 7; side++) {
    const rear = (sections.length - 1) * 8;
    indices.push(0, side + 1, side, rear, rear + side, rear + side + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function wingShape(sign) {
  const shape = new T.Shape();
  const points = [[1.6,6], [4,1.8], [8.1,-1.5], [9.15,-5], [7.3,-6], [3,-3.8], [1.6,-5]];
  points.forEach(([x, y], index) => {
    if (index === 0) shape.moveTo(x * sign, y);
    else shape.lineTo(x * sign, y);
  });
  shape.closePath();
  const geo = new T.ExtrudeGeometry(shape, { depth: .35, bevelEnabled: true, bevelThickness: .14, bevelSize: .13, bevelSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

const shared = {
  hull: hullShape(), left: wingShape(-1), right: wingShape(1),
  cockpit: new T.IcosahedronGeometry(1, 1), thruster: new T.CylinderGeometry(.84, 1.13, 4.3, 8).rotateX(Math.PI / 2),
  trim: new T.BoxGeometry(.37, .16, 5.1), tip: new T.BoxGeometry(.34, .29, 1.2),
  pod: new T.BoxGeometry(.67, .61, 4.4), jet: new T.ConeGeometry(.79, 4.3, 7).rotateX(-Math.PI / 2),
};
const basemetal = material(0x304550, .68, .45);
const ceramics = material(0x9babaf, .45, .54);
const dark = material(0x0e202a, .42, .52);
const glass = new T.MeshStandardMaterial({ color: 0x1a524f, roughness: .14, metalness: .72, emissive: 0x113a47, emissiveIntensity: .35 });
const allied = new T.MeshBasicMaterial({ color: 0x77ffe1 });
const hostile = new T.MeshBasicMaterial({ color: 0xff7440 });
const playerTrim = material(0x69a9aa, .52, .48);
const enemyTrim = material(0x9a4c3c, .54, .42);

export function makeFighter(enemy = false) {
  const shape = new T.Group();
  const paint = enemy ? enemyTrim : playerTrim;
  const light = enemy ? hostile : allied;
  part(shape, shared.hull, ceramics);
  part(shape, shared.left, basemetal, 0, -.17);
  part(shape, shared.right, basemetal, 0, -.17);
  const canopy = part(shape, shared.cockpit, glass, 0, 1.0, -2.75);
  canopy.scale.set(1.42, .62, 3.03);
  const exhaust = [];
  for (const sign of [-1, 1]) {
    part(shape, shared.thruster, dark, sign * 2.48, -.2, 5.6);
    part(shape, shared.trim, paint, sign * 3.32, .14, .13).rotation.y = sign * .23;
    part(shape, shared.pod, basemetal, sign * 5.35, -.39, -.75);
    part(shape, shared.tip, light, sign * 7.98, -.06, 3.08);
    const plume = part(shape, shared.jet, light, sign * 2.48, -.2, 8.4);
    plume.scale.set(.68, .68, .8);
    exhaust.push(plume);
  }
  return { model: shape, exhaust };
}

const sphereShader = {
  vertexShader: `
    varying vec3 vModel;
    varying vec3 vNormal;
    varying vec3 vEye;
    void main() {
      vModel = normalize(position);
      vNormal = normalize(normalMatrix * normal);
      vec4 view = modelViewMatrix * vec4(position, 1.);
      vEye = normalize(-view.xyz);
      gl_Position = projectionMatrix * view;
    }`,
  fragmentShader: `
    varying vec3 vModel;
    varying vec3 vNormal;
    varying vec3 vEye;
    void main() {
      vec3 p = normalize(vModel);
      float terrain = sin(p.y*42. + sin(p.x*15.)*1.8 + cos(p.z*17.)*1.42);
      terrain += sin(p.y*114. + p.x*23. + sin(p.z*10.)*2.)*.38;
      float light = max(0., dot(p, normalize(vec3(-.66,.57,.46))));
      float rim = pow(1. - max(0.,dot(normalize(vNormal),normalize(vEye))), 3.2);
      vec3 night = vec3(.025,.060,.071);
      vec3 day = mix(vec3(.10,.29,.30),vec3(.26,.49,.46), terrain*.32+.47);
      vec3 color = mix(night, day, smoothstep(-.05, .96,light));
      color += rim * vec3(.17,.50,.42)*(.28 + .72*light);
      gl_FragColor = vec4(color,1.);
    }`,
};

function rockGeometry(random) {
  const shape = new T.IcosahedronGeometry(1, 1);
  const positions = shape.getAttribute('position');
  const radii = new Map();
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    const key = [x,y,z].map(value => Math.round(value * 100)).join(',');
    if (!radii.has(key)) radii.set(key, .8 + random() * .4);
    const r = radii.get(key);
    positions.setXYZ(i, x * r, y * r * .73, z * r);
  }
  shape.computeVertexNormals();
  return shape;
}

function stars(random) {
  const points = [];
  const rgb = [];
  const color = new T.Color();
  for (let index = 0; index < 3750; index++) {
    const z = random() * 2 - 1;
    const bearing = random() * Math.PI * 2;
    const r = Math.sqrt(1 - z ** 2) * 18000;
    points.push(Math.cos(bearing) * r, z * 18000, Math.sin(bearing) * r);
    const glow = random() ** 2;
    color.setRGB(.26 + .67 * glow, .36 + .58 * glow, .44 + .55 * glow);
    rgb.push(color.r, color.g, color.b);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  return new T.Points(geo, new T.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: true, fog: false }));
}

function relay() {
  const group = new T.Group();
  const ringMetal = material(0x677982, .66, .52);
  const ribMetal = material(0x29383f, .66, .54);
  const signal = new T.MeshBasicMaterial({ color: 0xffaf67 });
  part(group, new T.TorusGeometry(142, 6.7, 6, 72), ringMetal);
  part(group, new T.TorusGeometry(129, 2.25, 4, 64), ribMetal);
  const ringBlock = new T.BoxGeometry(23, 15, 14);
  const lamp = new T.BoxGeometry(7.2, 1.2, 3.0);
  for (let i = 0; i < 24; i++) {
    const theta = i * Math.PI / 12;
    const x = Math.cos(theta), y = Math.sin(theta);
    const block = part(group, ringBlock, i % 2 ? ribMetal : ringMetal, x * 142, y * 142, 4);
    block.rotation.z = theta;
    if (i % 3 === 0) part(group, lamp, signal, x * 143, y * 143, 12).rotation.z = theta;
  }
  const spar = new T.BoxGeometry(8, 124, 8);
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3;
    part(group, spar, ribMetal, Math.sin(angle) * 76, Math.cos(angle) * 76).rotation.z = -angle;
  }
  part(group, new T.CylinderGeometry(16, 24, 110, 8).rotateX(Math.PI / 2), ringMetal);
  part(group, new T.CylinderGeometry(7, 21, 23, 6).rotateX(Math.PI / 2), ribMetal, 0, 0, 63);
  group.position.set(322, 52, -1070);
  group.rotation.set(.38, -.55, -.39);
  return group;
}

export function makeWorld() {
  const random = randomSource(214339);
  const scene = new T.Scene();
  scene.background = new T.Color(0x07101a);
  scene.fog = new T.FogExp2(0x111f27, .000138);
  scene.add(new T.HemisphereLight(0xa7d8e0, 0x18182d, 1.55));
  const sun = new T.DirectionalLight(0xffd8ab, 2.5);
  sun.position.set(-370, 650, 620);
  scene.add(sun);
  const bounced = new T.DirectionalLight(0x77b4cd, .9);
  bounced.position.set(400, -110, -300);
  scene.add(bounced);
  const canopy = stars(random);
  scene.add(canopy);
  const planet = part(scene, new T.SphereGeometry(5100, 64, 36), new T.ShaderMaterial(sphereShader), 6900, -4350, -14500);
  planet.rotation.z = .35;
  const station = relay();
  scene.add(station);

  const stone = material(0x43515b, .9, .16);
  const rock = new T.InstancedMesh(rockGeometry(random), stone, 168);
  const instance = new T.Object3D();
  const color = new T.Color();
  const obstacles = [];
  for (let i = 0; i < rock.count; i++) {
    const side = random() < .51 ? -1 : 1;
    const x = (165 + random() * 2350) * side;
    let y = random() * 1900 - 950;
    const z = random() * 5100 - 3400;
    const radius = i < 34 ? 22 + random() ** 3 * 66 : 5 + random() ** 2 * 54;
    if (Math.hypot(x, z) < 750 && Math.abs(y) < 260) y = Math.sign(y || 1) * 380;
    instance.position.set(x, y, z);
    instance.scale.set(radius, radius, radius);
    instance.rotation.set(random() * 6, random() * 6, random() * 6);
    instance.updateMatrix();
    rock.setMatrixAt(i, instance.matrix);
    color.setRGB(.52 + random()*.45, .59 + random()*.40, .63 + random()*.36);
    rock.setColorAt(i, color);
    obstacles.push({ position: instance.position.clone(), radius: radius * .75 });
  }
  scene.add(rock);
  const dustData = new Float32Array(240 * 3);
  const dustGeo = new T.BufferGeometry();
  dustGeo.setAttribute('position', new T.BufferAttribute(dustData, 3));
  const dust = new T.Points(dustGeo, new T.PointsMaterial({ color: 0xb7ffff, transparent: true, opacity: .2, size: 1.4, sizeAttenuation: true }));
  dust.frustumCulled = false;
  scene.add(dust);
  let dustReady = false;

  function decorate(position, speed, dt) {
    canopy.position.copy(position);
    station.rotateZ(dt * .06);
    dust.material.opacity = Math.min(.48, .045 + speed / 900);
    for (let i = 0; i < dustData.length; i += 3) {
      const x = dustData[i] - position.x, y = dustData[i+1] - position.y, z = dustData[i+2] - position.z;
      if (!dustReady || Math.max(Math.abs(x),Math.abs(y),Math.abs(z)) > 260) {
        dustData[i] = position.x + (random()-.5)*485;
        dustData[i+1] = position.y + (random()-.5)*485;
        dustData[i+2] = position.z + (random()-.5)*485;
      }
    }
    dustReady = true;
    dustGeo.getAttribute('position').needsUpdate = true;
  }

  return { scene, station, obstacles, decorate };
}

export function effects(scene) {
  const bolt = new T.InstancedMesh(new T.CylinderGeometry(1, 1, 1, 4).rotateX(Math.PI/2),
    new T.MeshBasicMaterial({ color: 0xffffff, fog: false }), 160);
  const particles = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
    new T.MeshBasicMaterial({ color: 0xffffff }), 240);
  bolt.count = 0;
  particles.count = 0;
  bolt.frustumCulled = false;
  particles.frustumCulled = false;
  scene.add(bolt, particles);
  const transform = new T.Object3D();
  const color = new T.Color();
  const north = new T.Vector3(0,0,1);
  const direction = new T.Vector3();

  function render(shots, sparks) {
    bolt.count = Math.min(shots.length, 160);
    for (let i = 0; i < bolt.count; i++) {
      const shot = shots[i];
      transform.position.copy(shot.position);
      direction.copy(shot.velocity).normalize();
      transform.quaternion.setFromUnitVectors(north, direction);
      const size = shot.missile ? .85 : .26;
      transform.scale.set(size, size, shot.missile ? 6 : 10);
      transform.updateMatrix();
      bolt.setMatrixAt(i, transform.matrix);
      bolt.setColorAt(i, color.setHex(shot.missile ? 0xffbf6f : shot.enemy ? 0xff774d : 0x83ffe2));
    }
    bolt.instanceMatrix.needsUpdate = true;
    if (bolt.instanceColor) bolt.instanceColor.needsUpdate = true;
    particles.count = Math.min(sparks.length, 240);
    for (let i = 0; i < particles.count; i++) {
      const spark = sparks[i];
      transform.position.copy(spark.position);
      transform.quaternion.identity();
      transform.scale.setScalar(spark.size * Math.min(1, spark.life * 3));
      transform.updateMatrix();
      particles.setMatrixAt(i, transform.matrix);
      particles.setColorAt(i, color.setHex(spark.color));
    }
    particles.instanceMatrix.needsUpdate = true;
    if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
  }
  return { render };
}
