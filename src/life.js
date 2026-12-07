// ═══════════════════════════════════════════════════════════════════
//  LIFE  —  dolphins, leaping fish, gulls, the odd whale
// ═══════════════════════════════════════════════════════════════════
// Encounters, not ambience: every 25–60 s (world time) one of them turns up
// near the boat, plays out over half a minute or so, and leaves.
//   dolphins  a pod that comes alongside and rides the bow wave
//   fish      a school breaking the surface somewhere in view
//   gulls     two or three that circle the masthead a while (daytime)
//   whale     well off, three breaths and a fluke-up dive
// The sea is opaque, so anything below the surface simply isn't drawn:
// surfacing is just moving the body up through it.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scene, camera, renderer } from './core.js';
import { oceanHeightAt } from './waves.js';
import { B } from './boat/physics.js';
import { S } from './config.js';
import { nightFactor } from './palette.js';
import { localWind } from './windshadow.js';
import { pointBlocked } from './collision.js';
import { fixNormals } from './boat/parts.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './glsl.js';

const rand = (a, b) => a + Math.random() * (b - a);
const ss = THREE.MathUtils.smoothstep;
const seaY = (x, z, t) => oceanHeightAt(x, z, t).y;
const _e = new THREE.Euler(0, 0, 0, 'YXZ');      // yaw, then pitch, then roll

// ── geometry helpers ──────────────────────────────────────────────
// A body of revolution along +z (nose at +z), from a radius profile r(u),
// u = 0 at the tail, 1 at the nose.
function bodyGeo(len, r, n = 18, seg = 12) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    pts.push(new THREE.Vector2(Math.max(r(u), 0.001), (u - 0.5) * len));
  }
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateX(Math.PI / 2);         // lathe axis y → z
  return g;
}
// A flat shape: fin (in the body's vertical plane) or flukes (horizontal).
function finGeo(shape, thick, vertical) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
  g.translate(0, 0, -thick / 2);
  if (vertical) g.rotateY(-Math.PI / 2);    // shape x → along the body (+z)
  else g.rotateX(-Math.PI / 2);             // shape y → backwards (-z)
  return g;
}
// Dark above, pale below, by height in the model.
function shade(g, back, belly, y0, y1) {
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  const a = new THREE.Color(back), b = new THREE.Color(belly), m = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    m.copy(b).lerp(a, ss(p.getY(i), y0, y1));
    c.set([m.r, m.g, m.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
// Keeps each part's own (smooth) normals; closed shapes leave zero-length
// edges whose normals are NaN, which bloom would smear across the screen.
function merged(parts) {
  return fixNormals(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))));
}
const skin = (rough) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: 0 });

// ── mist: splashes and the whale's blow ───────────────────────────
// Like the bow spray (particles.js) but sized per particle, so a blow 200 m
// off still reads.
const MIST_N = 360;
const mistPos = new Float32Array(MIST_N * 3), mistVel = new Float32Array(MIST_N * 3);
const mistLife = new Float32Array(MIST_N), mistSize = new Float32Array(MIST_N);
const mistDecay = new Float32Array(MIST_N), mistGrav = new Float32Array(MIST_N);
const mistGeo = new THREE.BufferGeometry();
mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
mistGeo.setAttribute('aLife', new THREE.BufferAttribute(mistLife, 1));
mistGeo.setAttribute('aSize', new THREE.BufferAttribute(mistSize, 1));
const mistTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)'); grd.addColorStop(0.4, 'rgba(240,246,250,0.4)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const mistMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { uTex: { value: mistTex }, uScale: { value: 500 }, uTint: { value: new THREE.Color(1, 1, 1) } },
  vertexShader: LOGDEPTH_VERT_PARS + `
    attribute float aLife, aSize;
    uniform float uScale;
    varying float vL;
    void main(){
      vL = aLife;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_PointSize = aSize * (0.6 + (1.0 - aLife) * 0.9) * uScale / max(-mv.z, 1.0);
      ${LOGDEPTH_VERT}
    }`,
  fragmentShader: LOGDEPTH_FRAG_PARS + `
    uniform sampler2D uTex;
    uniform vec3 uTint;
    varying float vL;
    void main(){
      if (vL <= 0.0) discard;
      vec4 t = texture2D(uTex, gl_PointCoord);
      gl_FragColor = vec4(t.rgb * uTint, t.a * min(vL * 1.6, 1.0) * 0.7);
      ${LOGDEPTH_FRAG}
    }`,
});
const mist = new THREE.Points(mistGeo, mistMat);
mist.frustumCulled = false;
scene.add(mist);
let mistHead = 0;
function emitMist(x, y, z, vx, vy, vz, size, decay = 0.9, grav = 9) {
  const i = mistHead; mistHead = (mistHead + 1) % MIST_N;
  mistPos.set([x, y, z], i * 3); mistVel.set([vx, vy, vz], i * 3);
  mistLife[i] = 1; mistSize[i] = size; mistDecay[i] = decay; mistGrav[i] = grav;
}
function splash(x, y, z, n, power = 1) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = rand(0.3, 1.2) * power;
    emitMist(x, y + 0.05, z, Math.cos(a) * r, rand(1.2, 3.2) * power, Math.sin(a) * r, rand(0.25, 0.55) * power, 1.1, 9);
  }
}
function updateMist(dt) {
  const drag = Math.exp(-dt * 1.2);
  for (let i = 0; i < MIST_N; i++) {
    if (mistLife[i] <= 0) continue;
    mistLife[i] = Math.max(0, mistLife[i] - dt * mistDecay[i]);
    const k = i * 3;
    mistVel[k + 1] = mistVel[k + 1] * drag - mistGrav[i] * dt;
    // light drops drift with the wind
    const w = mistGrav[i] < 5 ? 1 : 0.15;
    mistVel[k] = mistVel[k] * drag + localWind.vec.x * w * (1 - drag);
    mistVel[k + 2] = mistVel[k + 2] * drag + localWind.vec.y * w * (1 - drag);
    mistPos[k] += mistVel[k] * dt; mistPos[k + 1] += mistVel[k + 1] * dt; mistPos[k + 2] += mistVel[k + 2] * dt;
  }
  mistGeo.attributes.position.needsUpdate = true;
  mistGeo.attributes.aLife.needsUpdate = true;
  mistGeo.attributes.aSize.needsUpdate = true;
  // projection scale: pixels per metre at 1 m
  mistMat.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  mistMat.uniforms.uTint.value.setScalar(1 - 0.75 * nightFactor);
}

// ═══════════════════════════════════════════════════════════════════
//  DOLPHINS
// ═══════════════════════════════════════════════════════════════════
const DOL_LEN = 2.2;
const dolphinGeo = (() => {
  const body = bodyGeo(DOL_LEN, (u) => {
    const r = 0.25 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 0.8);
    return Math.max(0.028, r) * (u > 0.88 ? 1 - (u - 0.88) * 2.5 : 1);   // a short beak
  });
  body.scale(1, 0.92, 1);
  const fin = new THREE.Shape();
  fin.moveTo(0.2, 0); fin.quadraticCurveTo(0.04, 0.22, -0.26, 0.3); fin.quadraticCurveTo(-0.13, 0.12, -0.17, 0);
  const dorsal = finGeo(fin, 0.035, true); dorsal.translate(0, 0.2, 0.0);
  const fl = new THREE.Shape();
  fl.moveTo(0, -0.02); fl.quadraticCurveTo(0.16, 0.0, 0.34, 0.2); fl.quadraticCurveTo(0.18, 0.13, 0, 0.16);
  fl.quadraticCurveTo(-0.18, 0.13, -0.34, 0.2); fl.quadraticCurveTo(-0.16, 0.0, 0, -0.02);
  const flukes = finGeo(fl, 0.03, false); flukes.translate(0, 0, -DOL_LEN / 2 + 0.06);
  const pec = new THREE.Shape();
  pec.moveTo(0, 0.06); pec.quadraticCurveTo(0.14, 0.02, 0.24, -0.1); pec.quadraticCurveTo(0.1, -0.04, 0, -0.04);
  const pL = finGeo(pec, 0.02, false); pL.rotateZ(-0.5); pL.translate(0.14, -0.12, 0.42);
  const pR = pL.clone(); pR.scale(-1, 1, 1);
  return shade(merged([body, dorsal, flukes, pL, pR]), 0x76838f, 0xe2e6e8, -0.14, 0.06);
})();
const dolphinMat = skin(0.32);

// slots around the bow (lateral, forward) in metres, boat frame
const SLOTS = [[0.2, 9.5], [-2.8, 7.0], [3.0, 5.5], [-4.8, 3.5], [4.6, 8.5]];
const pod = { on: false, t: 0, side: 1, members: [] };
for (let i = 0; i < SLOTS.length; i++) {
  const mesh = new THREE.Mesh(dolphinGeo, dolphinMat);
  mesh.visible = false;
  scene.add(mesh);
  pod.members.push({ mesh, x: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, cyc: 0, period: 3, amp: 0.75, h: -2, slot: SLOTS[i], k: i * 1.7 });
}
const STAY = 45;    // seconds alongside before peeling off

function startDolphins() {
  pod.on = true; pod.t = 0; pod.side = Math.random() < 0.5 ? -1 : 1;
  pod.n = 3 + Math.floor(Math.random() * 3);
  const fx = Math.sin(B.heading), fz = Math.cos(B.heading), rx = -Math.cos(B.heading), rz = Math.sin(B.heading);
  pod.members.forEach((m, i) => {
    m.mesh.visible = i < pod.n;
    // come in from abeam and a little astern, in a loose bunch
    m.x = B.x + rx * pod.side * rand(55, 75) - fx * rand(10, 30);
    m.z = B.z + rz * pod.side * rand(55, 75) - fz * rand(10, 30);
    m.yaw = B.heading - pod.side * 0.9;
    m.speed = 4; m.cyc = Math.random(); m.period = rand(2.4, 3.6); m.h = -2; m.amp = 0.5;
  });
}

function updateDolphins(t, dt) {
  if (!pod.on) return;
  pod.t += dt;
  const leaving = pod.t > STAY;
  const vb = Math.max(0, B.speed) * S.boatSpeed;
  const slow = vb < 1.2;
  const c = Math.cos(B.heading), sn = Math.sin(B.heading);
  let anyNear = false;
  for (let i = 0; i < pod.n; i++) {
    const m = pod.members[i];
    // where it wants to be
    let tx, tz;
    if (!leaving) {
      let lat = m.slot[0] + Math.sin(t * 0.31 + m.k) * 1.1, fwd = m.slot[1] + Math.sin(t * 0.23 + m.k) * 2.0;
      if (slow) {           // nothing to ride: circle the boat instead
        const a = t * 0.14 + m.k, r = 9 + i * 2.5;
        lat = Math.cos(a) * r; fwd = Math.sin(a) * r;
      }
      tx = B.x + sn * fwd - c * lat; tz = B.z + c * fwd + sn * lat;
    } else {
      // peel away to the side they came from, and on ahead
      tx = m.x + (-c * pod.side * 2 + sn) * 50; tz = m.z + (sn * pod.side * 2 + c) * 50;
    }
    const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
    const want = leaving ? vb + 3.5 : THREE.MathUtils.clamp(vb + d * 0.9, 1.6, vb + 8);
    m.speed += (want - m.speed) * Math.min(1, dt * 0.8);
    const yawT = d > 0.3 ? Math.atan2(dx, dz) : B.heading;
    const dy = Math.atan2(Math.sin(yawT - m.yaw), Math.cos(yawT - m.yaw));
    const turn = THREE.MathUtils.clamp(dy, -1.3 * dt, 1.3 * dt);
    m.yaw += turn;
    m.roll += (-turn / Math.max(dt, 1e-4) * 0.35 - m.roll) * Math.min(1, dt * 3);
    m.x += Math.sin(m.yaw) * m.speed * dt;
    m.z += Math.cos(m.yaw) * m.speed * dt;

    // breathing: an arc up through the surface once a cycle, now and then a leap
    m.cyc += dt / m.period;
    if (m.cyc >= 1) {
      m.cyc -= 1;
      m.period = rand(2.3, 3.8);
      m.amp = (!leaving && Math.random() < 0.18) ? rand(1.8, 2.3) : rand(0.42, 0.6);   // a breath shows back and fin
    }
    const SURF = 0.34, s = m.cyc / SURF;
    const up = (leaving && pod.t > STAY + 6) ? 0 : 1;        // finally, stay down
    const span = (m.amp + 0.85) * up;
    const h = s < 1 ? -1.5 + span * Math.sin(Math.PI * s) : -1.5;
    const dhdt = s < 1 ? span * Math.PI * Math.cos(Math.PI * s) / (SURF * m.period) : 0;
    const pitchT = THREE.MathUtils.clamp(Math.atan2(dhdt, Math.max(m.speed, 2.5)), -0.9, 0.9);
    m.pitch += (pitchT - m.pitch) * Math.min(1, dt * 10);
    const w = seaY(m.x, m.z, t);
    if ((m.h < 0) !== (h < 0) && span > 0) splash(m.x, w, m.z, m.amp > 1.5 ? 14 : 5, m.amp > 1.5 ? 1.2 : 0.7);
    m.h = h;

    m.mesh.position.set(m.x, w + h, m.z);
    m.mesh.rotation.copy(_e.set(-m.pitch, m.yaw, m.roll));
    if (Math.hypot(m.x - B.x, m.z - B.z) < 160) anyNear = true;
  }
  if (leaving && (!anyNear || pod.t > STAY + 40)) {
    pod.on = false;
    pod.members.forEach((m) => { m.mesh.visible = false; });
  }
}

// ═══════════════════════════════════════════════════════════════════
//  LEAPING FISH
// ═══════════════════════════════════════════════════════════════════
const FISH_N = 24;
const fishGeo = (() => {
  const body = bodyGeo(0.42, (u) => 0.055 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.8)), 0.7), 10, 8);
  body.scale(0.55, 1, 1);
  const tail = new THREE.Shape();
  tail.moveTo(0, 0); tail.lineTo(-0.11, 0.07); tail.lineTo(-0.08, 0); tail.lineTo(-0.11, -0.07); tail.lineTo(0, 0);
  const tg = finGeo(tail, 0.008, true); tg.translate(0, 0, -0.19);
  return shade(merged([body, tg]), 0x3e5560, 0xdfe7ea, -0.02, 0.03);
})();
const fishMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.35 });
const fishMesh = new THREE.InstancedMesh(fishGeo, fishMat, FISH_N);
fishMesh.frustumCulled = false;
fishMesh.count = 0;
scene.add(fishMesh);
const school = { on: false, t: 0, dur: 0, x: 0, z: 0, leaps: [] };
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _camDir = new THREE.Vector3();

function startFish() {
  // somewhere the camera is looking, 25–70 m from the boat
  camera.getWorldDirection(_camDir);
  const look = Math.atan2(_camDir.x, _camDir.z) + rand(-0.9, 0.9), d = rand(25, 70);
  school.x = B.x + Math.sin(look) * d; school.z = B.z + Math.cos(look) * d;
  if (pointBlocked(school.x, 0.5, school.z, 4)) return false;
  school.on = true; school.t = 0; school.dur = rand(6, 10);
  const dir = Math.random() * Math.PI * 2;        // a school runs one way
  const n = 12 + Math.floor(Math.random() * 14);
  school.leaps = [];
  for (let i = 0; i < n; i++) {
    const a = dir + rand(-0.5, 0.5);
    school.leaps.push({
      t0: rand(0, school.dur - 1), dur: rand(0.45, 0.75),
      x: school.x + rand(-7, 7), z: school.z + rand(-7, 7),
      dx: Math.sin(a), dz: Math.cos(a), len: rand(1.2, 2.6), hgt: rand(0.35, 1.0), state: 0,
    });
  }
  return true;
}

function updateFish(t, dt) {
  if (!school.on) return;
  school.t += dt;
  let k = 0;
  for (const L of school.leaps) {
    const s = (school.t - L.t0) / L.dur;
    if (s < 0 || s > 1) {
      if (s > 1 && L.state === 1) {      // back in
        L.state = 2;
        splash(L.x + L.dx * L.len, seaY(L.x, L.z, t), L.z + L.dz * L.len, 4, 0.45);
      }
      continue;
    }
    if (L.state === 0) { L.state = 1; splash(L.x, seaY(L.x, L.z, t), L.z, 3, 0.4); }
    if (k >= FISH_N) continue;
    const x = L.x + L.dx * L.len * s, z = L.z + L.dz * L.len * s;
    const y = seaY(x, z, t) - 0.12 + 4 * L.hgt * s * (1 - s);
    const slope = 4 * L.hgt * (1 - 2 * s) / L.len;
    _q.setFromEuler(_e.set(-Math.atan(slope), Math.atan2(L.dx, L.dz), Math.sin(s * 20) * 0.3));
    fishMesh.setMatrixAt(k++, _m4.compose(_p.set(x, y, z), _q, _s));
  }
  fishMesh.count = k;
  fishMesh.instanceMatrix.needsUpdate = true;
  if (school.t > school.dur + 1) { school.on = false; fishMesh.count = 0; }
}

// ═══════════════════════════════════════════════════════════════════
//  GULLS
// ═══════════════════════════════════════════════════════════════════
// Body is a static mesh; the wings are rebuilt each frame from two angles
// (shoulder and wrist), so they can glide with a crook or flap through.
const gullBodyGeo = (() => {
  const body = bodyGeo(0.5, (u) => 0.075 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.6)), 0.8), 10, 8);
  const tail = new THREE.Shape();
  tail.moveTo(-0.06, 0); tail.lineTo(0.06, 0); tail.lineTo(0.05, 0.12); tail.lineTo(-0.05, 0.12); tail.lineTo(-0.06, 0);
  const tg = finGeo(tail, 0.01, false); tg.translate(0, 0.01, -0.2);
  return shade(merged([body, tg]), 0xe9e6df, 0xf6f4ee, -0.05, 0.05);
})();
const gullBodyMat = skin(0.8);
const wingMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
// per wing: shoulder LE/TE, wrist LE/TE, tip
const WING_IDX = [0, 2, 1, 1, 2, 3, 2, 4, 3];
function makeWings() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(10 * 3), 3));
  const grey = new THREE.Color(0xa9b1b8), tip = new THREE.Color(0x26282b), col = [];
  for (let w = 0; w < 2; w++) for (let i = 0; i < 5; i++) col.push(...(i === 4 ? tip : grey).toArray());
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex([...WING_IDX, ...WING_IDX.map((i) => i + 5)]);
  return g;
}
function poseWings(g, a, b) {
  const p = g.attributes.position;
  for (let w = 0; w < 2; w++) {
    const s = w === 0 ? 1 : -1, o = w * 5;
    const ex = s * (0.05 + Math.cos(a) * 0.38), ey = Math.sin(a) * 0.38;
    const tx = ex + s * Math.cos(a + b) * 0.46, ty = ey + Math.sin(a + b) * 0.46;
    p.setXYZ(o + 0, s * 0.05, 0, 0.09);   p.setXYZ(o + 1, s * 0.05, 0, -0.13);
    p.setXYZ(o + 2, ex, ey, 0.06);        p.setXYZ(o + 3, ex, ey, -0.12);
    p.setXYZ(o + 4, tx, ty, -0.2);
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
  fixNormals(g);
  g.computeBoundingSphere();
}
const flock = { on: false, t: 0, dur: 0, gulls: [] };
for (let i = 0; i < 3; i++) {
  const grp = new THREE.Group();
  const wings = new THREE.Mesh(makeWings(), wingMat);
  grp.add(new THREE.Mesh(gullBodyGeo, gullBodyMat), wings);
  grp.scale.setScalar(1.15);
  grp.visible = false;
  scene.add(grp);
  flock.gulls.push({ grp, wings, pos: new THREE.Vector3(), vel: new THREE.Vector3(), roll: 0, flapT: 0, nextFlap: 0, k: i * 2.1, r: 0, alt: 0, dir: 1 });
}

function startGulls() {
  flock.on = true; flock.t = 0; flock.dur = rand(35, 55);
  flock.n = 2 + Math.floor(Math.random() * 2);
  const from = Math.random() * Math.PI * 2;
  flock.gulls.forEach((g, i) => {
    g.grp.visible = i < flock.n;
    g.pos.set(B.x + Math.sin(from) * rand(140, 180), rand(22, 30), B.z + Math.cos(from) * rand(140, 180));
    g.vel.set(-Math.sin(from), 0, -Math.cos(from)).multiplyScalar(9);
    g.r = rand(8, 13); g.alt = rand(7, 11);     // just over the masthead g.dir = i === 2 ? -1 : 1; g.nextFlap = rand(0, 3);
  });
}

const _tgt = new THREE.Vector3(), _des = new THREE.Vector3(), _acc = new THREE.Vector3();
function updateGulls(t, dt) {
  if (!flock.on) return;
  flock.t += dt;
  const leaving = flock.t > flock.dur;
  let anyNear = false;
  for (let i = 0; i < flock.n; i++) {
    const g = flock.gulls[i];
    if (!leaving) {
      // a point running round a circle above the boat, a little astern
      const a = t * 0.55 * g.dir + g.k;
      _tgt.set(B.x - Math.sin(B.heading) * 4 + Math.cos(a) * g.r, B.y + g.alt + Math.sin(t * 0.4 + g.k) * 1.5,
               B.z - Math.cos(B.heading) * 4 + Math.sin(a) * g.r);
    } else {
      _tgt.copy(g.pos).addScaledVector(g.vel, 4); _tgt.y = 40;
    }
    // seek: steer the velocity toward the target at gull speed
    const vb = Math.max(0, B.speed) * S.boatSpeed;
    _des.subVectors(_tgt, g.pos);
    const spd = THREE.MathUtils.clamp(_des.length() * 0.6, 7, 11 + vb);
    _des.setLength(spd);
    _acc.subVectors(_des, g.vel).multiplyScalar(Math.min(1, dt * 1.4));
    g.vel.add(_acc);
    g.pos.addScaledVector(g.vel, dt);
    // bank into the turn: sideways acceleration against gravity
    const fwd = _des.copy(g.vel).normalize();
    // (+x is the left wing; a turn to the right needs it up, i.e. +roll)
    const right = (_acc.z * fwd.x - _acc.x * fwd.z) / Math.max(dt, 1e-4);
    g.roll += (THREE.MathUtils.clamp(Math.atan2(right, 9.8), -0.8, 0.8) - g.roll) * Math.min(1, dt * 3);
    const yaw = Math.atan2(fwd.x, fwd.z), pitch = Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1));
    g.grp.position.copy(g.pos);
    g.grp.rotation.copy(_e.set(-pitch, yaw, g.roll));

    // mostly gliding; a few beats now and then, more when climbing
    g.nextFlap -= dt;
    if (g.nextFlap <= 0) { g.flapT = rand(0.8, 1.6); g.nextFlap = rand(3, 7) * (fwd.y > 0.1 ? 0.4 : 1); }
    let a = 0.14, b = -0.22;
    if (g.flapT > 0) {
      g.flapT -= dt;
      const ph = t * 21;
      a = 0.1 + 0.55 * Math.sin(ph); b = -0.15 - 0.3 * Math.sin(ph - 0.7);
    }
    poseWings(g.wings.geometry, a, b);
    if (g.pos.distanceTo(_tgt.set(B.x, g.pos.y, B.z)) < 250) anyNear = true;
  }
  if (leaving && !anyNear) {
    flock.on = false;
    flock.gulls.forEach((g) => { g.grp.visible = false; });
  }
}

// ═══════════════════════════════════════════════════════════════════
//  WHALE
// ═══════════════════════════════════════════════════════════════════
const WH_LEN = 11;
const whaleGeo = (() => {
  const body = bodyGeo(WH_LEN, (u) => {
    const r = 1.35 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.62)), 0.75);
    return Math.max(0.16, r);
  }, 24, 16);
  body.scale(1, 0.85, 1);
  const fin = new THREE.Shape();
  fin.moveTo(0.5, 0); fin.quadraticCurveTo(0.1, 0.35, -0.45, 0.45); fin.quadraticCurveTo(-0.3, 0.15, -0.5, 0);
  const dorsal = finGeo(fin, 0.12, true); dorsal.translate(0, 0.78, -2.6);
  const fl = new THREE.Shape();
  fl.moveTo(0, -0.1); fl.quadraticCurveTo(0.8, -0.05, 1.8, 0.75); fl.quadraticCurveTo(1.0, 0.65, 0.12, 0.8);
  fl.lineTo(0, 0.68); fl.lineTo(-0.12, 0.8);
  fl.quadraticCurveTo(-1.0, 0.65, -1.8, 0.75); fl.quadraticCurveTo(-0.8, -0.05, 0, -0.1);
  const flukes = finGeo(fl, 0.14, false); flukes.translate(0, 0, -WH_LEN / 2 + 0.25);
  return shade(merged([body, dorsal, flukes]), 0x2c333d, 0x8d949b, -0.6, 0.3);
})();
const whale = { on: false, t: 0, mesh: new THREE.Mesh(whaleGeo, skin(0.45)), x: 0, z: 0, yaw: 0, blown: 0 };
whale.mesh.visible = false;
scene.add(whale.mesh);
const ROLLS = [0, 7.5, 15];       // start of each breath, seconds
const ROLL_DUR = 5.5, DIVE_AT = 19.5, DIVE_DUR = 7;
const SWIM = 1.7;                 // m/s

function startWhale() {
  // broadside to the boat, well off, swimming roughly with it
  const side = Math.random() < 0.5 ? -1 : 1, off = B.heading + side * rand(0.9, 1.9), d = rand(90, 170);
  whale.x = B.x + Math.sin(off) * d; whale.z = B.z + Math.cos(off) * d;
  if (pointBlocked(whale.x, 0.5, whale.z, 40)) return false;
  whale.yaw = B.heading + rand(-0.5, 0.5);
  whale.on = true; whale.t = 0; whale.blown = -1; whale.blowT = 0;
  whale.mesh.visible = true;
  return true;
}

function updateWhale(t, dt) {
  if (!whale.on) return;
  whale.t += dt;
  const T = whale.t;
  // after the first breaths, turn away from the boat, so the flukes face it
  if (T > 11) {
    const away = Math.atan2(whale.x - B.x, whale.z - B.z);
    whale.yaw += THREE.MathUtils.clamp(Math.atan2(Math.sin(away - whale.yaw), Math.cos(away - whale.yaw)), -0.14 * dt, 0.14 * dt);
  }
  const fx = Math.sin(whale.yaw), fz = Math.cos(whale.yaw);
  whale.x += fx * SWIM * dt; whale.z += fz * SWIM * dt;
  const w = seaY(whale.x, whale.z, t);
  let y = -6, pitch = 0;

  // breaths: the head breaks first, the back rolls over, the tail stock last
  for (let i = 0; i < ROLLS.length; i++) {
    const s = (T - ROLLS[i]) / ROLL_DUR;
    if (s < 0 || s > 1) continue;
    y = -3.2 + 3.0 * Math.sin(Math.PI * s);
    pitch = 0.2 * Math.cos(Math.PI * s);
    if (whale.blown < i && s > 0.16) { whale.blown = i; whale.blowT = 0.55; }
  }
  // the blow: a column of mist from the blowhole over half a second
  if (whale.blowT > 0) {
    whale.blowT -= dt;
    const hx = whale.x + fx * WH_LEN * 0.3, hz = whale.z + fz * WH_LEN * 0.3;
    for (let k = 0; k < Math.ceil(dt * 120); k++) {
      emitMist(hx + rand(-0.3, 0.3), w + 0.8, hz + rand(-0.3, 0.3),
        rand(-0.7, 0.7), rand(8, 13), rand(-0.7, 0.7), rand(1.2, 2.6), rand(0.3, 0.45), 2.5);
    }
  }
  // the dive: pivot about the tail stock so the flukes lift clear, then slide under
  const sd = (T - DIVE_AT) / DIVE_DUR;
  if (sd >= 0) {
    const s = Math.min(sd, 1);
    pitch = -1.3 * ss(s, 0, 0.55);
    const tailY = -0.9 + 2.6 * Math.sin(Math.PI * Math.min(s / 0.85, 1)) - 3 * ss(s, 0.75, 1);
    // tail stock sits WH_LEN/2 behind the centre along the pitched body
    y = tailY - Math.sin(-pitch) * WH_LEN * 0.5;
    if (sd > 1.2) { whale.on = false; whale.mesh.visible = false; return; }
  }
  whale.mesh.position.set(whale.x, w + y, whale.z);
  whale.mesh.rotation.copy(_e.set(-pitch, whale.yaw, 0));
  // spray off the flukes as they go
  if (sd > 0.7 && sd < 0.9 && Math.random() < 0.5) {
    const tx = whale.x - fx * WH_LEN * 0.5 * Math.cos(pitch), tz = whale.z - fz * WH_LEN * 0.5 * Math.cos(pitch);
    emitMist(tx + rand(-1.5, 1.5), w + rand(0.5, 2), tz, rand(-0.5, 0.5), rand(-1, 0.5), rand(-0.5, 0.5), rand(0.5, 0.9), 1.0, 9);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  ENCOUNTERS
// ═══════════════════════════════════════════════════════════════════
let nextIn = 14;           // the first one comes early
let lastKind = '';
const KINDS = [
  { kind: 'fish', w: 0.32, busy: () => school.on, start: startFish },
  { kind: 'dolphins', w: 0.3, busy: () => pod.on, start: () => { if (S.boatSpeed > 4) return false; startDolphins(); return true; } },
  { kind: 'gulls', w: 0.22, busy: () => flock.on, start: () => { if (nightFactor > 0.6) return false; startGulls(); return true; } },
  { kind: 'whale', w: 0.16, busy: () => whale.on, start: startWhale },
];

export function spawnLife(kind) {
  const K = KINDS.find((k) => k.kind === kind);
  return K && !K.busy() ? K.start() !== false : false;
}

export function updateLife(t, dt) {
  nextIn -= dt;
  if (nextIn <= 0) {
    // weighted pick, not the same as last time
    const pool = KINDS.filter((k) => !k.busy() && k.kind !== lastKind);
    let r = Math.random() * pool.reduce((a, k) => a + k.w, 0);
    const K = pool.find((k) => (r -= k.w) <= 0) || pool[0];
    if (K && K.start() !== false) { lastKind = K.kind; nextIn = rand(25, 60); }
    else nextIn = 3;       // try again shortly
  }
  updateDolphins(t, dt);
  updateFish(t, dt);
  updateGulls(t, dt);
  updateWhale(t, dt);
  updateMist(dt);
}

// debug: the live state, for pointing a camera at things
export const lifeDebug = { pod, school, flock, whale };
