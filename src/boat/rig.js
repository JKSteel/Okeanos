// ═══════════════════════════════════════════════════════════════════
//  RIG  —  gaff cutter: mast, boom, gaff, bowsprit, main, jib, rigging
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { PAL } from '../config.js';
import {
  MAST_Z, MAST_H, HOUNDS_Y, BOOM_Y, BOOM_LEN, LUFF, THROAT_Y, GAFF_LEN, GAFF_ANG, SPRIT_END,
  hullGroup, hullPoint, halfBeam, sheerY, tAtZ, fixNormals, cylBetween, xform, makeBucket, MAT, canvasTex, rng, V,
} from './parts.js';
import { cuddyRoofY } from './hull.js';

const bucket = makeBucket();

// ── spars ───────────────────────────────────────────────────────────
// mast: stepped below the cuddy roof, so only the part above shows
bucket.add(cylBetween(V(0, 0.4, MAST_Z), V(0, MAST_H, MAST_Z), 0.058, 0.040, 12), MAT.spar);
bucket.add(xform(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 12), 0, MAST_H + 0.01, MAST_Z), MAT.varnish);  // truck
bucket.add(xform(new THREE.CylinderGeometry(0.048, 0.048, 0.06, 10), 0, HOUNDS_Y, MAST_Z), MAT.iron);          // hounds band
// mast hoops carry the luff of the main
{
  const hoop = new THREE.TorusGeometry(0.075, 0.011, 5, 14);
  for (let i = 0; i < 8; i++) {
    const y = BOOM_Y + 0.25 + (LUFF - 0.5) * i / 7;
    bucket.add(xform(hoop.clone(), 0, y, MAST_Z - 0.012, Math.PI / 2, 0, 0), MAT.spar);
  }
}
// bowsprit, its heel between two bitts on the foredeck
{
  const deckAt = hullPoint(tAtZ(2.25), 0).y + 0.035;
  const heel = V(0, deckAt + 0.06, 1.98);
  bucket.add(cylBetween(heel, SPRIT_END, 0.05, 0.036, 10), MAT.spar);
  bucket.add(cylBetween(V(0, 0, -0.02).add(SPRIT_END), V(0, 0, 0.04).add(SPRIT_END), 0.042, 0.042, 10), MAT.iron); // cranse iron
  for (const s of [1, -1]) bucket.add(xform(new THREE.BoxGeometry(0.06, 0.2, 0.06), s * 0.085, deckAt + 0.07, 2.18), MAT.varnish);
  bucket.add(xform(new THREE.CylinderGeometry(0.014, 0.014, 0.26, 6), 0, deckAt + 0.12, 2.18, 0, 0, Math.PI / 2), MAT.iron);
}

// the rig turns as one about the mast
export const rig = new THREE.Group();
rig.position.set(0, 0, MAST_Z);
hullGroup.add(rig);
{
  const rb = makeBucket();
  rb.add(cylBetween(V(0, BOOM_Y, -0.06), V(0, BOOM_Y, -BOOM_LEN), 0.042, 0.034, 10), MAT.spar);
  rb.add(xform(new THREE.BoxGeometry(0.09, 0.05, 0.12), 0, BOOM_Y, -0.04), MAT.iron);   // gooseneck
  rb.add(xform(new THREE.SphereGeometry(0.03, 8, 6), 0, BOOM_Y - 0.06, -BOOM_LEN + 0.12), MAT.varnish);  // sheet block
  rb.flush(rig);
}
// gaff: pivots at the jaws; twists off to leeward of the boom
const gaffPivot = new THREE.Group();
gaffPivot.position.set(0, THROAT_Y, 0);
rig.add(gaffPivot);
const GH = GAFF_LEN * Math.cos(GAFF_ANG), GV = GAFF_LEN * Math.sin(GAFF_ANG);
{
  const gb = makeBucket();
  gb.add(cylBetween(V(0, 0, -0.06), V(0, GV, -GH - 0.06), 0.034, 0.026, 8), MAT.spar);
  for (const s of [1, -1]) gb.add(xform(new THREE.BoxGeometry(0.018, 0.05, 0.14), s * 0.05, -0.01, -0.0), MAT.spar);  // jaws
  gb.flush(gaffPivot);
}

// ── sailcloth ───────────────────────────────────────────────────────
// Tanbark: reddish-ochre panels running up the sail, darker seams and
// tabling, reef points, reinforcing patches at the corners.
function clothTexture(seed, reefs) {
  return canvasTex(512, 512, (g, w, h) => {
    const r = rng(seed);
    const panels = 9;
    for (let i = 0; i < panels; i++) {
      const l = 47 + r() * 4;
      g.fillStyle = `hsl(20, 46%, ${l}%)`;
      g.fillRect(i * w / panels, 0, w / panels + 1, h);
    }
    g.fillStyle = 'rgba(70,28,14,0.35)';
    for (let i = 1; i < panels; i++) g.fillRect(i * w / panels - 1, 0, 2, h);
    g.fillStyle = 'rgba(255,230,200,0.06)';                // weave
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
    g.fillStyle = 'rgba(70,28,14,0.45)';                   // tabling round the edges
    g.fillRect(0, 0, 10, h); g.fillRect(w - 10, 0, 10, h);
    g.fillRect(0, 0, w, 8); g.fillRect(0, h - 10, w, 10);
    g.fillStyle = 'rgba(70,28,14,0.28)';                   // corner patches
    for (const [cx, cy] of [[0, h], [w, h], [0, 0], [w, 0]]) {
      g.beginPath(); g.arc(cx, cy, 52, 0, Math.PI * 2); g.fill();
    }
    for (const v of reefs) {                               // reef bands and points
      const y = h * (1 - v);
      g.fillStyle = 'rgba(70,28,14,0.3)';
      g.fillRect(0, y - 3, w, 6);
      g.fillStyle = 'rgba(240,225,195,0.8)';
      for (let x = 28; x < w - 20; x += 34) g.fillRect(x, y - 7, 3, 14);
    }
  });
}

// Light through the cloth: with the sun behind the sail, its lit back face
// glows through to the side you're looking at.
export const sailLight = { uSunView: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() } };
function sailMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.92, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sailLight);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunView, uSunCol;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // normal faces the viewer here, so the sun is behind the cloth when
          // it points away from that normal
          float back = max(dot(-normal, uSunView), 0.0);
          totalEmissiveRadiance += diffuseColor.rgb * uSunCol * pow(back, 1.5) * 0.6;
        }`);
  };
  return m;
}

function sheetGrid(nu, nv) {
  const pos = new Float32Array(nu * nv * 3), uv = [], idx = [];
  for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) uv.push(u / (nu - 1), v / (nv - 1));
  for (let v = 0; v < nv - 1; v++) {
    for (let u = 0; u < nu - 1; u++) {
      const a = v * nu + u, b = a + nu;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ── mainsail (rig frame) ───────────────────────────────────────────
const MU = 16, MV = 22;
const main = new THREE.Mesh(sheetGrid(MU, MV), sailMaterial(clothTexture(11, [0.13, 0.24])));
main.frustumCulled = false;
rig.add(main);

// ── jib (hull frame): hanked to the stay from masthead to bowsprit end ──
const STAY_TOP = V(0, MAST_H - 0.08, MAST_Z + 0.04);
const JHEAD = STAY_TOP.clone().lerp(SPRIT_END, 0.09);
const JTACK = STAY_TOP.clone().lerp(SPRIT_END, 0.965);
const JCLEW0 = V(0, 1.0, 1.62);
const JAXIS = JHEAD.clone().sub(JTACK).normalize();
const JU = 12, JV = 14;
const jib = new THREE.Mesh(sheetGrid(JU, JV), sailMaterial(clothTexture(23, [])));
jib.frustumCulled = false;
hullGroup.add(jib);

// ── standing rigging ───────────────────────────────────────────────
const standMat = new THREE.LineBasicMaterial({ color: 0x3a322c, transparent: true, opacity: 0.85 });
const deadeyeMat = new THREE.MeshStandardMaterial({ color: 0x4a3324, roughness: 0.6 });
const runMat = new THREE.LineBasicMaterial({ color: 0xd8c69e, transparent: true, opacity: 0.75 });
{
  const seg = [];
  const line = (a, b) => seg.push(a, b);
  const stemHead = hullPoint(1, 0).clone().add(V(0, 0.02, 0));
  line(V(0, HOUNDS_Y, MAST_Z + 0.04), stemHead);               // forestay
  line(STAY_TOP, SPRIT_END);                                   // jib stay
  line(SPRIT_END, hullPoint(1, 0.82).clone().add(V(0, 0, 0.02)));   // bobstay
  // shrouds, two a side, to deadeyes at the rail
  const dz = [MAST_Z - 0.08, MAST_Z - 0.42];
  for (const s of [1, -1]) {
    for (const z of dz) {
      const t = tAtZ(z);
      const rail = V(s * (halfBeam(t) + 0.03), sheerY(t) + 0.05, z);
      const dead = rail.clone().add(V(0, 0.22, 0));
      line(V(s * 0.045, HOUNDS_Y, MAST_Z), dead);
      // lanyard between the deadeyes
      for (const o of [-0.012, 0.012]) line(dead.clone().add(V(0, 0, o)), rail.clone().add(V(0, 0, o)));
      bucket.add(xform(new THREE.CylinderGeometry(0.021, 0.021, 0.018, 8), dead.x, dead.y, dead.z, 0, 0, Math.PI / 2), deadeyeMat);
      bucket.add(xform(new THREE.CylinderGeometry(0.021, 0.021, 0.018, 8), rail.x, rail.y + 0.02, rail.z, 0, 0, Math.PI / 2), deadeyeMat);
      bucket.add(xform(new THREE.BoxGeometry(0.012, 0.12, 0.035), rail.x, rail.y - 0.05, rail.z), MAT.iron);  // chainplate
    }
  }
  const g = new THREE.BufferGeometry().setFromPoints(seg);
  hullGroup.add(new THREE.LineSegments(g, standMat));
}

// ── running rigging (hull frame, rewritten each frame) ─────────────
const RUN_MAX = 96;
const runGeo = new THREE.BufferGeometry();
runGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RUN_MAX * 2 * 3), 3));
const runLines = new THREE.LineSegments(runGeo, runMat);
runLines.frustumCulled = false;
hullGroup.add(runLines);
let runN = 0;
function seg(a, b) {
  if (runN >= RUN_MAX) return;
  const p = runGeo.attributes.position;
  p.setXYZ(runN * 2, a.x, a.y, a.z);
  p.setXYZ(runN * 2 + 1, b.x, b.y, b.z);
  runN++;
}
const _q0 = new THREE.Vector3(), _q1 = new THREE.Vector3();
function sagLine(a, b, sag, n = 8) {
  for (let i = 0; i < n; i++) {
    const f0 = i / n, f1 = (i + 1) / n;
    _q0.lerpVectors(a, b, f0); _q0.y -= sag * 4 * f0 * (1 - f0);
    _q1.lerpVectors(a, b, f1); _q1.y -= sag * 4 * f1 * (1 - f1);
    seg(_q0, _q1);
  }
}

// fairleads for the jib sheets, and the mainsheet horse on the aft deck
const FAIRLEAD = (s) => { const t = tAtZ(-0.2); return V(s * (halfBeam(t) - 0.12), sheerY(t) + 0.06, -0.2); };
const HORSE = V(0, sheerY(-0.94) + 0.09, -2.66);
bucket.add(cylBetween(V(0.42, HORSE.y - 0.08, HORSE.z), V(0.3, HORSE.y, HORSE.z), 0.012), MAT.iron);
bucket.add(cylBetween(V(0.3, HORSE.y, HORSE.z), V(-0.3, HORSE.y, HORSE.z), 0.012), MAT.iron);
bucket.add(cylBetween(V(-0.3, HORSE.y, HORSE.z), V(-0.42, HORSE.y - 0.08, HORSE.z), 0.012), MAT.iron);
bucket.add(xform(new THREE.SphereGeometry(0.03, 8, 6), 0, HORSE.y + 0.03, HORSE.z), MAT.varnish);
for (const s of [1, -1]) {
  const f = FAIRLEAD(s);
  bucket.add(xform(new THREE.SphereGeometry(0.025, 8, 6), f.x, f.y - 0.02, f.z), MAT.varnish);
}

// ── pennant at the masthead ────────────────────────────────────────
export const pennant = new THREE.Group();
pennant.position.set(0, MAST_H + 0.12, MAST_Z);
hullGroup.add(pennant);
bucket.add(cylBetween(V(0, MAST_H, MAST_Z), V(0, MAST_H + 0.2, MAST_Z), 0.006), MAT.iron);
const PEN = 10;
const penGeo = new THREE.BufferGeometry();
{
  const idx = [];
  for (let i = 0; i < PEN - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  penGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PEN * 6), 3));
  penGeo.setIndex(idx);
  const flag = new THREE.Mesh(penGeo, new THREE.MeshBasicMaterial({ color: PAL.pennant, side: THREE.DoubleSide, fog: false }));
  flag.frustumCulled = false;
  pennant.add(flag);
}
function updatePennant(t) {
  const p = penGeo.attributes.position;
  for (let i = 0; i < PEN; i++) {
    const f = i / (PEN - 1);
    const z = -f * 0.62;
    const flut = Math.sin(f * 7.0 - t * 13.0) * 0.055 * f;
    const taper = 0.05 * (1 - f * 0.8);
    p.setXYZ(i * 2, flut, taper, z);
    p.setXYZ(i * 2 + 1, flut, -taper, z);
  }
  p.needsUpdate = true;
}

bucket.flush(hullGroup);

// ── per-frame ───────────────────────────────────────────────────────
// rig frame → hull frame
let rigA = 0, rigC = 1, rigS = 0;
function rigToHull(v, out) {
  return out.set(v.x * rigC + v.z * rigS, v.y, -v.x * rigS + v.z * rigC + MAST_Z);
}

// Sail corners in the hull frame, for the shadow on the water:
// main as two triangles (tack-throat-peak, tack-peak-clew), then the jib.
export const shadowPts = Array.from({ length: 9 }, () => new THREE.Vector3());

let bellyS = 1;                 // which side the cloth bellies, smoothed through a tack
const _L = new THREE.Vector3(), _R = new THREE.Vector3(), _P = new THREE.Vector3();
const _peak = new THREE.Vector3(), _clew = new THREE.Vector3(), _tmp = new THREE.Vector3(), _tmp2 = new THREE.Vector3();
const _jclew = new THREE.Vector3(), _jn = new THREE.Vector3(), _q = new THREE.Quaternion();

// sailAngle: signed boom angle; camber 0..~1.2; luff 0 drawing .. 1 flogging
export function updateRig(t, dt, sailAngle, camber, luff, beta) {
  rig.rotation.y = rigA = sailAngle;
  rigC = Math.cos(rigA); rigS = Math.sin(rigA);
  const target = sailAngle < 0 ? 1 : -1;      // belly to port when the boom is out to port
  bellyS += (target - bellyS) * Math.min(1, dt * 5);

  // gaff sags off to leeward a little more than the boom
  const tw = 0.12 * THREE.MathUtils.clamp(sailAngle / 0.25, -1, 1) * (1 + luff * 0.5);
  gaffPivot.rotation.y = tw;
  _peak.set(-(GH + 0.06) * Math.sin(tw), THROAT_Y + GV, -(GH + 0.06) * Math.cos(tw));
  _clew.set(0, BOOM_Y + 0.03, -BOOM_LEN + 0.1);

  // mainsail: bilinear between luff (on the hoops) and leech (clew to peak)
  const mp = main.geometry.attributes.position;
  for (let v = 0; v < MV; v++) {
    const fv = v / (MV - 1);
    _L.set(0, BOOM_Y + 0.03 + fv * (LUFF - 0.03), -0.08);
    _R.lerpVectors(_clew, _peak, fv);
    const chord = _L.distanceTo(_R);
    const along = (0.25 + 0.75 * Math.sin(Math.PI * Math.pow(fv, 0.9))) * (1 - Math.pow(fv, 4));
    for (let u = 0; u < MU; u++) {
      const fu = u / (MU - 1);
      _P.lerpVectors(_L, _R, fu);
      let x = bellyS * camber * Math.sin(Math.PI * Math.pow(fu, 0.8)) * along * chord * 0.13;
      if (luff > 0.001) {
        const rip = Math.sin(fu * 9.0 - t * 11.0 + fv * 3.2) * 0.5 + Math.sin(fu * 15.0 - t * 17.0 - fv * 2.1) * 0.25;
        x += rip * luff * chord * 0.12 * Math.pow(fu, 1.3);
        x += Math.sin(fv * 7.0 - t * 9.0) * luff * 0.04 * fu;
      }
      mp.setXYZ(v * MU + u, _P.x + x, _P.y, _P.z);
    }
  }
  mp.needsUpdate = true;
  main.geometry.computeVertexNormals();
  fixNormals(main.geometry);

  // jib: the clew swings about the stay, a little tighter than the main
  _q.setFromAxisAngle(JAXIS, sailAngle * 0.8);
  _jclew.copy(JCLEW0).sub(JTACK).applyQuaternion(_q).add(JTACK);
  _jn.crossVectors(_tmp.subVectors(JHEAD, JTACK), _tmp2.subVectors(_jclew, JTACK)).normalize();
  if (_jn.x * bellyS < 0) _jn.negate();
  const jp = jib.geometry.attributes.position;
  const jfoot = JTACK.distanceTo(_jclew);
  for (let v = 0; v < JV; v++) {
    const fv = v / (JV - 1);
    _L.lerpVectors(JTACK, JHEAD, fv);
    _R.lerpVectors(_jclew, JHEAD, fv);
    const chord = jfoot * (1 - fv);
    for (let u = 0; u < JU; u++) {
      const fu = u / (JU - 1);
      _P.lerpVectors(_L, _R, fu);
      let d = Math.abs(bellyS) * camber * Math.sin(Math.PI * Math.pow(fu, 0.75)) * (0.6 + 0.4 * Math.sin(Math.PI * fv)) * chord * 0.14;
      if (luff > 0.001) d += Math.sin(fu * 10.0 - t * 13.0 + fv * 4.0) * luff * chord * 0.1 * fu;
      jp.setXYZ(v * JU + u, _P.x + _jn.x * d, _P.y + _jn.y * d, _P.z + _jn.z * d);
    }
  }
  jp.needsUpdate = true;
  jib.geometry.computeVertexNormals();
  fixNormals(jib.geometry);

  // shadow corners
  const S = shadowPts;
  rigToHull(_tmp.set(0, BOOM_Y, -0.08), S[0]);
  rigToHull(_tmp.set(0, THROAT_Y, -0.08), S[1]);
  rigToHull(_peak, S[2]);
  S[3].copy(S[0]); S[4].copy(S[2]);
  rigToHull(_clew, S[5]);
  S[6].copy(JTACK); S[7].copy(JHEAD); S[8].copy(_jclew);

  // running rigging
  runN = 0;
  const mastTop = _tmp.set(0, MAST_H - 0.06, MAST_Z);
  const boomEnd = rigToHull(_tmp2.set(0, BOOM_Y - 0.06, -BOOM_LEN + 0.12), V(0, 0, 0));
  // mainsheet: two parts down to the horse
  for (const o of [-0.025, 0.025]) seg(V(o, 0, 0).add(boomEnd), V(o, 0.03, 0).add(HORSE));
  // topping lift
  seg(mastTop, rigToHull(_P.set(0, BOOM_Y, -BOOM_LEN + 0.04), V(0, 0, 0)));
  // peak halyard: from the masthead to two spans on the gaff
  for (const f of [0.38, 0.8]) {
    const gp = V(-(GH * f + 0.06) * Math.sin(tw), THROAT_Y + GV * f + 0.03, -(GH * f + 0.06) * Math.cos(tw));
    seg(mastTop, rigToHull(gp, gp));
  }
  // throat halyard, and both halyards' falls down the mast
  seg(V(0, HOUNDS_Y + 0.15, MAST_Z - 0.05), rigToHull(_P.set(0, THROAT_Y + 0.02, -0.06), V(0, 0, 0)));
  seg(V(0.05, MAST_H - 0.1, MAST_Z), V(0.05, cuddyRoofY(MAST_Z - 0.3) + 0.1, MAST_Z));
  seg(V(-0.05, MAST_H - 0.1, MAST_Z), V(-0.05, cuddyRoofY(MAST_Z - 0.3) + 0.1, MAST_Z));
  // jib sheets: leeward one taut to its fairlead, windward one hanging slack
  const lee = _jclew.x >= 0 ? 1 : -1;
  seg(_jclew, FAIRLEAD(lee));
  sagLine(_jclew, FAIRLEAD(-lee), 0.32 + 0.2 * (1 - Math.min(1, Math.abs(sailAngle) * 2)));
  const rp = runGeo.attributes.position;
  for (let i = runN * 2; i < RUN_MAX * 2; i++) rp.setXYZ(i, 0, 0, 0);
  rp.needsUpdate = true;
  runGeo.setDrawRange(0, runN * 2);

  updatePennant(t);
  pennant.rotation.y = -beta;        // streams downwind, in the boat's frame
}
