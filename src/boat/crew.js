// ═══════════════════════════════════════════════════════════════════
//  CREW  —  a robed helmsman and a passenger with a cigar
// ═══════════════════════════════════════════════════════════════════
// Both sit on the windward bench and cross over when the boat tacks. Each
// figure is built in its own frame: origin where it sits, facing +z.
import * as THREE from 'three';
import { BENCH_Y, hullGroup, cylBetween, placeSeg, xform, makeBucket, canvasTex, ss, V } from './parts.js';
import { tillerTip, lanternOn } from './fittings.js';

const std = (color, roughness = 0.9, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, ...extra });
const robeMat = std(0x3f4e66, 0.95);      // faded indigo wool
const scarfMat = std(0xa65a34, 0.9, { side: THREE.DoubleSide });   // rust
const faceMat = std(0x2b211c, 0.8);
const skinMat = std(0xb98a68, 0.7);
const trouserMat = std(0xb9a77f, 0.9);
const navyMat = std(0x2c3550, 0.9);
const strawMat = std(0xd8bf82, 0.95);
const beardMat = std(0x6b5a4a, 1.0);
const shoeMat = std(0x4a3222, 0.8);
const stripeMat = new THREE.MeshStandardMaterial({
  roughness: 0.9,
  map: canvasTex(16, 128, (g, w, h) => {
    g.fillStyle = '#ece4d2'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#2c3550';
    for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 7);
  }),
});

// ── helmsman ────────────────────────────────────────────────────────
const helm = new THREE.Group();
hullGroup.add(helm);
{
  const b = makeBucket();
  const prof = [[0.001, 0], [0.19, 0], [0.20, 0.05], [0.185, 0.16], [0.16, 0.30], [0.135, 0.42], [0.11, 0.50], [0.065, 0.56], [0.001, 0.57]];
  b.add(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 16), robeMat);
  for (const s of [1, -1]) {
    const hip = V(s * 0.07, 0.08, 0.02), knee = V(s * 0.08, 0.10, 0.30), foot = V(s * 0.085, -0.13, 0.36);
    b.add(cylBetween(hip, knee, 0.078, 0.072, 10), robeMat);
    b.add(xform(new THREE.SphereGeometry(0.072, 10, 8), knee.x, knee.y, knee.z), robeMat);
    b.add(cylBetween(knee, foot, 0.068, 0.085, 10), robeMat);      // robe falling to the hem
    b.add(xform(new THREE.BoxGeometry(0.07, 0.04, 0.12), foot.x, foot.y - 0.02, foot.z + 0.04), faceMat);
  }
  b.add(xform(new THREE.SphereGeometry(0.085, 14, 10), 0, 0.665, 0.012), faceMat);
  // hood, open at the face, its fabric gathered at the nape (no peak)
  b.add(xform(new THREE.SphereGeometry(0.102, 16, 10, Math.PI / 2 + 0.85, Math.PI * 2 - 1.7, 0, Math.PI * 0.66), 0, 0.672, 0), robeMat);
  b.add(xform(new THREE.SphereGeometry(0.07, 10, 8).scale(1.1, 0.8, 0.7), 0, 0.6, -0.07), robeMat);
  b.add(xform(new THREE.TorusGeometry(0.07, 0.03, 8, 16), 0, 0.565, 0, Math.PI / 2, 0, 0), scarfMat);
  b.flush(helm);
}
const HELM_SHOULDER = [V(0.13, 0.49, 0), V(-0.13, 0.49, 0)];
const HELM_KNEE = [V(0.1, 0.18, 0.25), V(-0.1, 0.18, 0.25)];
function makeArm(mat, r) {
  const unit = new THREE.CylinderGeometry(r, r * 0.9, 1, 8);
  const up = new THREE.Mesh(unit, mat), fore = new THREE.Mesh(unit, mat);
  const hand = new THREE.Mesh(new THREE.SphereGeometry(r * 0.85, 8, 6), faceMat);
  const elbow = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), mat);
  hullGroup.add(up, fore, hand, elbow);
  return { up, fore, hand, elbow };
}
const helmArms = [makeArm(robeMat, 0.04), makeArm(robeMat, 0.04)];

// two-bone reach from shoulder S to hand H, elbow bending toward hint
const _d = new THREE.Vector3(), _perp = new THREE.Vector3(), _E = new THREE.Vector3(), _H = new THREE.Vector3();
function reach(arm, S, H, l1, l2, hint) {
  _d.subVectors(H, S);
  let L = _d.length();
  const maxL = l1 + l2 - 0.002;
  _H.copy(H);
  if (L > maxL) { _H.copy(S).addScaledVector(_d, maxL / L); L = maxL; }
  _d.divideScalar(L || 1);
  const a = (l1 * l1 - l2 * l2 + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _perp.copy(hint).addScaledVector(_d, -hint.dot(_d)).normalize();
  _E.copy(S).addScaledVector(_d, a).addScaledVector(_perp, h);
  placeSeg(arm.up, S, _E);
  placeSeg(arm.fore, _E, _H);
  arm.elbow.position.copy(_E);
  arm.hand.position.copy(_H);
}

// the end of the scarf streams off downwind
const SC = 12;
const scarfGeo = new THREE.BufferGeometry();
{
  const idx = [];
  for (let i = 0; i < SC - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  scarfGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SC * 6), 3));
  scarfGeo.setIndex(idx);
  const m = new THREE.Mesh(scarfGeo, scarfMat);
  m.frustumCulled = false;
  hullGroup.add(m);
}

// ── passenger ───────────────────────────────────────────────────────
// Leaning back against the cuddy, legs up along the bench, hat tipped
// over his eyes, a cigar going.
const pass = new THREE.Group();
hullGroup.add(pass);
const MOUTH = V(0.0, 0.585, -0.03);
const CIGAR_TIP = V(0.035, 0.565, 0.085);
const emberMat = new THREE.MeshBasicMaterial({ color: 0xff7a30 });
{
  const b = makeBucket();
  b.add(xform(new THREE.SphereGeometry(0.12, 12, 8), 0, 0.09, -0.02, 0, 0, 0, 1.1, 0.7, 1), trouserMat);
  // one leg out along the bench, the other knee drawn up
  const legs = [
    [V(0.09, 0.075, 0.02), V(0.095, 0.085, 0.42), V(0.095, 0.07, 0.80)],
    [V(-0.09, 0.075, 0.02), V(-0.10, 0.30, 0.33), V(-0.10, 0.065, 0.58)],
  ];
  for (const [hip, knee, ankle] of legs) {
    b.add(cylBetween(hip, knee, 0.06, 0.05, 10), trouserMat);
    b.add(xform(new THREE.SphereGeometry(0.05, 10, 8), knee.x, knee.y, knee.z), trouserMat);
    b.add(cylBetween(knee, ankle, 0.05, 0.042, 10), trouserMat);
    b.add(xform(new THREE.SphereGeometry(1, 10, 8), ankle.x, ankle.y + 0.005, ankle.z + 0.05, 0, 0, 0, 0.045, 0.04, 0.09), shoeMat);
  }
  const torso = new THREE.CylinderGeometry(0.155, 0.135, 0.44, 14, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), V(0, 0.40, -0.11).normalize());
  torso.applyMatrix4(new THREE.Matrix4().compose(V(0, 0.29, -0.06), q, V(1, 1, 0.85)));
  b.add(torso, stripeMat);
  b.add(xform(new THREE.SphereGeometry(0.155, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0, 0.49, -0.115, -0.27, 0, 0, 1, 0.5, 0.85), navyMat);  // shoulders
  b.add(cylBetween(V(0, 0.5, -0.11), V(0, 0.57, -0.1), 0.045), skinMat);   // neck
  b.add(xform(new THREE.SphereGeometry(0.093, 14, 10), 0, 0.625, -0.1), skinMat);
  b.add(xform(new THREE.SphereGeometry(0.018, 6, 5), 0, 0.625, -0.008), skinMat);   // nose
  b.add(xform(new THREE.SphereGeometry(0.075, 10, 8), 0, 0.575, -0.06, 0, 0, 0, 1, 0.85, 0.75), beardMat);
  // straw hat tipped forward
  b.add(xform(new THREE.CylinderGeometry(0.195, 0.2, 0.012, 20), 0, 0.705, -0.09, 0.22, 0, 0), strawMat);
  b.add(xform(new THREE.CylinderGeometry(0.095, 0.105, 0.09, 16), 0, 0.75, -0.1, 0.22, 0, 0), strawMat);
  b.add(xform(new THREE.CylinderGeometry(0.107, 0.107, 0.022, 16), 0, 0.72, -0.093, 0.22, 0, 0), navyMat);
  // arms folded on his middle, hands meeting
  for (const s of [1, -1]) {
    const sh = V(s * 0.15, 0.47, -0.12), el = V(s * 0.19, 0.27, -0.03), hand = V(s * 0.04, 0.27, 0.09);
    b.add(cylBetween(sh, el, 0.045, 0.042, 8), navyMat);
    b.add(xform(new THREE.SphereGeometry(0.043, 8, 6), el.x, el.y, el.z), navyMat);
    b.add(cylBetween(el, hand, 0.04, 0.035, 8), navyMat);
    b.add(xform(new THREE.SphereGeometry(0.035, 8, 6), hand.x, hand.y, hand.z), skinMat);
  }
  b.add(cylBetween(MOUTH, CIGAR_TIP, 0.009, 0.01, 6), shoeMat);
  b.flush(pass);
  const ember = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), emberMat);
  ember.position.copy(CIGAR_TIP);
  pass.add(ember);
}

// ── smoke ───────────────────────────────────────────────────────────
const smokeTex = canvasTex(64, 64, (g, w) => {
  const grd = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, w, w);
});
// Kept in the boat's frame: real smoke would be torn off astern at the
// apparent wind and string out into a dotted trail. Here it lingers round
// him and drifts slowly off to leeward, which reads far calmer.
const PUFFS = 40;
const puffs = [];
const smokeDay = new THREE.Color(0xd9d3c8), smokeNight = new THREE.Color(0x2c3038), smokeCol = new THREE.Color();
for (let i = 0; i < PUFFS; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color: 0xd9d3c8, transparent: true, depthWrite: false, opacity: 0 }));
  s.visible = false;
  hullGroup.add(s);
  puffs.push({ s, age: 0, life: 1, v: new THREE.Vector3(), size0: 0.05, size1: 0.4, op: 0.3 });
}
let puffNext = 0;
function emit(pos, vel, life, size0, size1, op) {
  const p = puffs[puffNext]; puffNext = (puffNext + 1) % PUFFS;
  p.s.position.copy(pos); p.v.copy(vel);
  p.age = 0; p.life = life; p.size0 = size0; p.size1 = size1; p.op = op;
  p.s.visible = true;
}

// ── per-frame ───────────────────────────────────────────────────────
// Which bench they're on: +1 port, -1 starboard. A change of side has to
// hold for a moment before anyone moves, so a run dead downwind doesn't
// send them back and forth.
const crewState = {
  helm: { target: -1, phase: 0, pending: 0 },
  pass: { target: -1, phase: 0, pending: 0 },
};
function stepSide(st, want, hold, rate, dt) {
  if (want !== st.target) { st.pending += dt; if (st.pending > hold) { st.target = want; st.pending = 0; } }
  else st.pending = 0;
  const goal = (st.target + 1) / 2;
  st.phase += THREE.MathUtils.clamp(goal - st.phase, -dt * rate, dt * rate);
  return 2 * ss(0, 1, st.phase) - 1;
}

const _qy = new THREE.Quaternion(), _ql = new THREE.Quaternion();
const _Y = V(0, 1, 0), _Z = V(0, 0, 1);
const _S = new THREE.Vector3(), _T = new THREE.Vector3(), _hint = new THREE.Vector3(), DOWN = V(0, -1.2, 0);
const _root = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Vector3();
let puffClock = 0, puffAt = 4, wispClock = 0;

// tack: B.tack, +1 wind over starboard (held through a run, like the boom)
export function updateCrew(t, dt, info, heel, tack) {
  const want = tack > 0 ? -1 : 1;              // wind over starboard: sit to starboard
  const lean = -heel * 0.5;                    // sit up a little against the heel
  _ql.setFromAxisAngle(_Z, lean);

  // helmsman
  const sH = stepSide(crewState.helm, want, 1.2, 0.7, dt);
  helm.position.set(sH * 0.55, BENCH_Y + 0.22 * (1 - sH * sH), -1.56);
  _qy.setFromAxisAngle(_Y, -sH * Math.PI / 2 * 0.62);
  helm.quaternion.copy(_ql).multiply(_qy);
  helm.updateMatrix();
  tillerTip(_T);
  // Each hand rests on the knee on its own side; the aft one reaches for the
  // tiller. While crossing they let go (w → 0), so when the aft shoulder
  // changes sides mid-cockpit both hands are already on their knees.
  const w = ss(0.55, 0.95, Math.abs(sH));
  _S.copy(HELM_SHOULDER[0]).applyMatrix4(helm.matrix); const s0z = _S.z;
  _S.copy(HELM_SHOULDER[1]).applyMatrix4(helm.matrix); const s1z = _S.z;
  const aft = s0z < s1z ? 0 : 1;
  for (let i = 0; i < 2; i++) {
    _S.copy(HELM_SHOULDER[i]).applyMatrix4(helm.matrix);
    _m.copy(HELM_KNEE[i]).applyMatrix4(helm.matrix);
    if (i === aft) _m.lerp(_T, w);
    _hint.copy(_S).sub(helm.position); _hint.y = 0;
    _hint.normalize().multiplyScalar(0.45).add(DOWN);   // elbows mostly down, a little out
    reach(helmArms[i], _S, _m, 0.27, 0.27, _hint);
  }

  // scarf: from the back of the neck, downwind (in the boat's frame)
  const sb = Math.sin(info.beta), cb = Math.cos(info.beta);
  const k = THREE.MathUtils.clamp(info.appSpeed / 6, 0.15, 1);
  _root.set(0, 0.56, -0.08).applyMatrix4(helm.matrix);
  const sp = scarfGeo.attributes.position;
  for (let i = 0; i < SC; i++) {
    const f = i / (SC - 1), len = f * 0.55;
    const flut = Math.sin(f * 8.0 - t * (6 + 6 * k)) * 0.05 * f;
    const wave = Math.sin(f * 6.0 - t * 7.3) * 0.03 * f;
    const droop = (1 - k) * 0.35 * f * f + 0.04 * f;
    const x = _root.x + sb * len + cb * flut;
    const z = _root.z - cb * len + sb * flut;
    const y = _root.y - droop + wave;
    // a flat ribbon, twisting as it streams
    const tw = Math.sin(f * 5.0 - t * 6.0) * 0.9 * f + 0.3;
    const w = 0.05 * (1 - f * 0.45);
    const wx = cb * Math.cos(tw) * w, wz = sb * Math.cos(tw) * w, wy = Math.sin(tw) * w;
    sp.setXYZ(i * 2, x + wx, y + wy, z + wz);
    sp.setXYZ(i * 2 + 1, x - wx, y - wy, z - wz);
  }
  sp.needsUpdate = true;
  scarfGeo.computeVertexNormals();

  // passenger, a beat behind
  const sP = stepSide(crewState.pass, want, 2.4, 0.5, dt);
  pass.position.set(sP * 0.56, BENCH_Y + 0.16 * (1 - sP * sP), 0.0);
  _qy.setFromAxisAngle(_Y, Math.PI + sP * 0.15);
  pass.quaternion.copy(_ql).multiply(_qy);
  pass.updateMatrix();

  // a slow draw on the cigar every so often, then a puff of smoke
  puffClock += dt;
  let glow = 1 + 0.25 * Math.sin(t * 2.3);
  if (puffClock > puffAt) {
    const p = puffClock - puffAt;
    if (p < 1.2) glow = 1 + 4 * ss(0, 1.2, p);
    else if (p < 1.8) glow = 5 - 3.5 * ss(1.2, 1.8, p);
    if (p > 1.5 && p < 2.1 && Math.random() < dt * 16) {
      _w.copy(MOUTH).applyMatrix4(pass.matrix);
      const out = V((Math.random() - 0.5) * 0.06, 0.05, 0.22).applyQuaternion(pass.quaternion);
      emit(_w, out, 2.6, 0.05, 0.38, 0.2);
    }
    if (p > 2.2) { puffClock = 0; puffAt = 8 + Math.random() * 8; }
  }
  emberMat.color.setRGB(1.0 * glow, 0.42 * glow, 0.16 * glow);

  // and a thin wisp off the end of it
  wispClock += dt;
  if (wispClock > 0.16) {
    wispClock = 0;
    emit(_w.copy(CIGAR_TIP).applyMatrix4(pass.matrix), V(0, 0.1, 0), 1.6, 0.015, 0.12, 0.07);
  }

  // smoke rises, spreads and drifts off to leeward (boat frame)
  smokeCol.copy(smokeDay).lerp(smokeNight, lanternOn);
  const drift = 0.25 + 0.1 * k;
  for (const p of puffs) {
    if (!p.s.visible) continue;
    p.age += dt;
    if (p.age > p.life) { p.s.visible = false; continue; }
    const f = p.age / p.life;
    const wk = Math.min(1, p.age / 0.8);
    p.s.position.x += (p.v.x * (1 - wk) + sb * drift * wk) * dt;
    p.s.position.y += (p.v.y * (1 - wk) + 0.08 * wk) * dt;
    p.s.position.z += (p.v.z * (1 - wk) - cb * drift * wk) * dt;
    const size = p.size0 + (p.size1 - p.size0) * Math.sqrt(f);
    p.s.scale.set(size, size, size);
    p.s.material.color.copy(smokeCol);
    p.s.material.opacity = p.op * ss(0, 0.1, f) * (1 - f) * (1 - f);
  }
}

// debug handle (?debug): the figures, for checking how they move
export const crewDebug = { helm, pass };
