// ═══════════════════════════════════════════════════════════════════
//  HULL  —  clinker planking, transom, keel, deck, cockpit, cuddy
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import {
  HALF, MAST_Z, COCKPIT_AFT, CUDDY_AFT, BENCH_Y, SOLE_Y,
  hullGroup, hullPoint, halfBeam, sheerY, bottomD, halfWidthAt, deckPoint, tAtZ, ss,
  fixNormals, gridGeometry, orient, cylBetween, xform, makeBucket, MAT, canvasTex, rng, V,
} from './parts.js';

const bucket = makeBucket();

// ── planking ────────────────────────────────────────────────────────
// Each plank is its own strip of vertices, standing proud of the one below
// by LAP at its lower edge, with a narrow downward-facing face where it
// overlaps. Separate vertices at the laps keep their edges crisp.
const NP = 8;          // planks a side
const SEG = 4;         // segments across each plank
const LAP = 0.018;
const NL = 72;         // stations along the hull

// columns down one side: { g, off, plank, f, lap }
const COLS = [];
for (let k = 0; k < NP; k++) {
  for (let m = 0; m <= SEG; m++) COLS.push({ g: (k + m / SEG) / NP, off: LAP * m / SEG, plank: k, f: m / SEG });
  if (k < NP - 1) {
    const g = (k + 1) / NP;
    COLS.push({ g, off: LAP, plank: k, f: 0.99, lap: 'a' });
    COLS.push({ g, off: 0, plank: k, f: 0.99, lap: 'b' });
  }
}

const _p = new THREE.Vector3(), _pt = new THREE.Vector3(), _pg = new THREE.Vector3(), _n = new THREE.Vector3();

function outwardNormal(t, g, out) {
  const p = hullPoint(t, g, _p);
  const dt = t < 0.99 ? 0.004 : -0.004, dg = g < 0.99 ? 0.004 : -0.004;
  hullPoint(t + dt, g, _pt).sub(p).multiplyScalar(Math.sign(dt));
  hullPoint(t, g + dg, _pg).sub(p).multiplyScalar(Math.sign(dg));
  out.crossVectors(_pt, _pg);
  if (out.lengthSq() < 1e-12) return out.set(1, 0, 0);
  out.normalize();
  const yMid = (sheerY(t) - bottomD(t)) / 2;
  if (out.x * p.x + out.y * (p.y - yMid) < 0) out.negate();
  return out;
}

// The section parameter g crowds near the sheer, so planks are spaced by
// arc length down the section instead: equal widths amidships, narrowing
// toward the ends as the girth shrinks, as real planks do.
const ARC_N = 96;
function arcTable(t) {
  const cum = [0];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  hullPoint(t, 0, a);
  for (let i = 1; i <= ARC_N; i++) {
    hullPoint(t, i / ARC_N, b);
    cum.push(cum[i - 1] + a.distanceTo(b));
    a.copy(b);
  }
  return cum;
}
function gAtArc(cum, q) {
  const target = q * cum[ARC_N];
  let i = 1;
  while (i < ARC_N && cum[i] < target) i++;
  const span = cum[i] - cum[i - 1];
  return (i - 1 + (span > 1e-9 ? (target - cum[i - 1]) / span : 0)) / ARC_N;
}

function makePlanking() {
  const nc = COLS.length;
  const pos = [], plank = [], idx = [];
  for (let i = 0; i < NL; i++) {
    const t = -1 + 2 * (i / (NL - 1));
    const cum = arcTable(t);
    for (const c of COLS) {
      const g = gAtArc(cum, c.g);
      hullPoint(t, g, _p);
      outwardNormal(t, g, _n);
      pos.push(_p.x + _n.x * c.off, _p.y + _n.y * c.off, _p.z + _n.z * c.off);
      plank.push(c.plank + c.f * 0.98);
    }
  }
  for (let i = 0; i < NL - 1; i++) {
    for (let j = 0; j < nc - 1; j++) {
      const A = COLS[j], Bc = COLS[j + 1];
      const joined = (A.plank === Bc.plank && !A.lap && !Bc.lap) || (A.lap === 'a' && Bc.lap === 'b');
      if (!joined) continue;
      const a = i * nc + j, b = a + nc;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  // port side, then mirror for starboard with the winding reversed
  const n = pos.length / 3;
  const pos2 = pos.slice(), idx2 = idx.slice();
  for (let i = 0; i < n; i++) pos2.push(-pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  for (let k = 0; k < idx.length; k += 3) idx2.push(idx[k] + n, idx[k + 2] + n, idx[k + 1] + n);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
  g.setAttribute('aPlank', new THREE.Float32BufferAttribute(plank.concat(plank), 1));
  g.setIndex(idx2);
  g.computeVertexNormals();
  // the outside must be the front face: the shader paints the inside by gl_FrontFacing
  const probe = Math.floor(NL / 2) * nc + 7;
  orient(g, probe, V(1, 0, 0));
  return fixNormals(g);
}

// Paint by height and plank: red bottom, cream boot stripe sweeping up at
// the ends, teal topsides with a gilt cove line under the sheer strake;
// buff paint inside.
export const hullColors = {
  uTopside: { value: new THREE.Color(0x2b5853) },
  uBoot:    { value: new THREE.Color(0xe8dcbf) },
  uBottom:  { value: new THREE.Color(0x7b3326) },
  uCove:    { value: new THREE.Color(0xc9a253) },
  uInside:  { value: new THREE.Color(0xc8b391) },
};
const hullMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, side: THREE.DoubleSide });
hullMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, hullColors);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aPlank;\nvarying float vPlank;\nvarying vec3 vObj;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlank = aPlank; vObj = position;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vPlank;
      varying vec3 vObj;
      uniform vec3 uTopside, uBoot, uBottom, uCove, uInside;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float k = floor(vPlank), f = fract(vPlank);
        vec3 c;
        if (gl_FrontFacing) {
          float aa = fwidth(vObj.y) * 1.2 + 1e-4;
          float e = vObj.z / ${HALF.toFixed(2)};
          float wl = -0.085 + 0.05 * e * e;
          c = mix(uBottom, uBoot, smoothstep(wl - aa, wl + aa, vObj.y));
          c = mix(c, uTopside, smoothstep(wl + 0.065 - aa, wl + 0.065 + aa, vObj.y));
          float fa = fwidth(f) * 1.2 + 1e-4;
          float cove = (k < 0.5) ? smoothstep(0.62 - fa, 0.62 + fa, f) * (1.0 - smoothstep(0.70 - fa, 0.70 + fa, f)) : 0.0;
          c = mix(c, uCove, cove);
          // each plank sits in the shadow of the one lapped over it, and
          // catches a little light along its own lower edge
          c *= (0.72 + 0.28 * smoothstep(0.0, 0.2, f)) * (1.0 + 0.07 * smoothstep(0.82, 0.97, f));
        } else {
          c = uInside * (0.86 + 0.14 * smoothstep(0.0, 0.12, f));
        }
        diffuseColor.rgb *= c;
      }`);
};
hullGroup.add(new THREE.Mesh(makePlanking(), hullMat));

// ── transom, with her name ─────────────────────────────────────────
export const BOAT_NAME = 'HALCYON';
const transomTex = canvasTex(512, 256, (g, w, h) => {
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, '#7e4527'); grd.addColorStop(1, '#5e3019');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  const r = rng(7);
  for (let i = 0; i < 70; i++) {                 // grain
    g.strokeStyle = `rgba(${r() < 0.5 ? '40,18,8' : '150,90,50'},${0.08 + r() * 0.1})`;
    g.lineWidth = 1 + r() * 2;
    const y = r() * h;
    g.beginPath(); g.moveTo(0, y);
    g.bezierCurveTo(w * 0.3, y + (r() - 0.5) * 12, w * 0.7, y + (r() - 0.5) * 12, w, y + (r() - 0.5) * 8);
    g.stroke();
  }
  g.font = 'italic 600 74px Georgia, "Times New Roman", serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(30,12,4,0.55)';
  g.fillText(BOAT_NAME, w / 2 + 2, h * 0.36 + 3);
  g.fillStyle = '#e2bd6a';
  g.fillText(BOAT_NAME, w / 2, h * 0.36);
  g.fillRect(w * 0.32, h * 0.58, w * 0.36, 3);
});
{
  // the stern station's outline, sheer to keel to sheer, fanned from its centre
  const ring = [];
  const N = 24;
  for (let i = 0; i <= N; i++) ring.push(hullPoint(-1, i / N).clone());
  for (let i = N - 1; i >= 0; i--) { const p = hullPoint(-1, i / N); ring.push(V(-p.x, p.y, p.z)); }
  const c = ring.reduce((a, p) => a.add(p), V(0, 0, 0)).multiplyScalar(1 / ring.length);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of ring) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const pos = [c.x, c.y, c.z - 0.004], uv = [], idx = [];
  const uvOf = (p) => [1 - (p.x - minX) / (maxX - minX), (p.y - minY) / (maxY - minY)];   // seen from astern
  uv.push(...uvOf(c));
  // pushed a hair aft of the plank ends, so it doesn't z-fight them
  for (const p of ring) { pos.push(p.x, p.y, p.z - 0.004); uv.push(...uvOf(p)); }
  for (let i = 1; i < ring.length; i++) idx.push(0, i, i + 1);
  idx.push(0, ring.length, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  orient(g, 0, V(0, 0, -1));
  hullGroup.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: transomTex, roughness: 0.4, side: THREE.DoubleSide })));
}

// ── rubbing strake, stem and keel ──────────────────────────────────
{
  const pts = [];
  for (let i = 0; i <= 80; i++) {
    const t = -1 + 1.995 * (i / 80);
    const p = hullPoint(t, 0).clone();
    outwardNormal(t, 0.02, _n);
    pts.push(p.addScaledVector(_n, 0.012).add(V(0, -0.025, 0)));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const rail = new THREE.TubeGeometry(curve, 120, 0.028, 6, false);
  bucket.add(rail, MAT.varnish);
  bucket.add(rail.clone().scale(-1, 1, 1), MAT.varnish);
  // capping rail across the top of the transom
  const s = hullPoint(-1, 0);
  bucket.add(cylBetween(V(s.x, s.y + 0.005, s.z), V(-s.x, s.y + 0.005, s.z), 0.026, 0.026, 6), MAT.varnish);
}
{
  // stem: down the cutwater and aft along the forefoot
  const pts = [];
  for (let i = 0; i <= 10; i++) pts.push(hullPoint(1, i / 10).clone().add(V(0, 0, 0.012)));
  for (let i = 1; i <= 8; i++) pts.push(hullPoint(1 - i * 0.06, 1).clone().add(V(0, -0.01, 0)));
  bucket.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.03, 6, false), MAT.varnish);
}
{
  // long keel, a slab under the canoe body; shape x = -z, y = y, extruded across
  const top = (z) => -bottomD(tAtZ(z)) + 0.05;
  const sh = new THREE.Shape();
  sh.moveTo(2.30, top(2.30) + 0.03);
  sh.bezierCurveTo(2.0, -0.35, 1.4, -0.66, 0.5, -0.74);
  sh.lineTo(-2.40, -0.77);
  sh.quadraticCurveTo(-2.55, -0.77, -2.56, -0.66);
  sh.lineTo(-2.56, top(-2.56));
  for (let z = -2.4; z < 2.3; z += 0.2) sh.lineTo(z, top(z));
  const pts = sh.getPoints(16).map((p) => new THREE.Vector2(-p.x, p.y));
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.11, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 });
  g.translate(0, 0, -0.055);
  g.rotateY(Math.PI / 2);
  bucket.add(g, MAT.antifoul);
}

// ── deck ────────────────────────────────────────────────────────────
const deckTex = canvasTex(256, 512, (g, w, h) => {
  const r = rng(3);
  const planks = 8;
  for (let i = 0; i < planks; i++) {
    const l = 52 + r() * 14;
    g.fillStyle = `hsl(32, 38%, ${l}%)`;
    g.fillRect(i * w / planks, 0, w / planks, h);
    for (let k = 0; k < 12; k++) {      // grain
      g.fillStyle = `rgba(90,55,25,${0.05 + r() * 0.08})`;
      g.fillRect(i * w / planks + r() * w / planks, 0, 1, h);
    }
    // butt joints, staggered
    g.fillStyle = 'rgba(30,20,12,0.7)';
    g.fillRect(i * w / planks, (r() * h) | 0, w / planks, 2);
  }
  g.fillStyle = '#2a1e14';                 // caulking seams
  for (let i = 0; i <= planks; i++) g.fillRect(i * w / planks - 1, 0, 2, h);
}, true);
const deckMat = new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.8, side: THREE.DoubleSide });
const deckUV = (i, j, v) => [v.x / 0.62, v.z / 2.4];

const tCockAft = tAtZ(COCKPIT_AFT), tCockFwd = tAtZ(CUDDY_AFT);
const SIDE_DECK = 0.19;
{
  const strip = (t0, t1, rows, xf0, xf1, cols) => gridGeometry(rows, cols, (i, j, v) => {
    const t = t0 + (t1 - t0) * i / (rows - 1);
    const xf = typeof xf0 === 'function' ? xf0(t) + (xf1(t) - xf0(t)) * j / (cols - 1) : xf0 + (xf1 - xf0) * j / (cols - 1);
    deckPoint(t, xf, v);
  }, deckUV);
  const inner = (t) => 1 - SIDE_DECK / Math.max(halfBeam(t), 0.3);
  const parts = [
    strip(-1, tCockAft, 4, -1, 1, 9),                 // aft deck
    strip(tCockFwd, 0.995, 24, -1, 1, 9),             // foredeck
    strip(tCockAft, tCockFwd, 28, inner, () => 1, 3), // port side deck
    strip(tCockAft, tCockFwd, 28, () => -1, (t) => -inner(t), 3),
  ];
  for (const g of parts) { orient(g, 0, V(0, 1, 0)); hullGroup.add(new THREE.Mesh(fixNormals(g), deckMat)); }
}

// cockpit coaming: a varnished board around the opening, with a capping
{
  const path = [];
  const N = 30;
  const xIn = (t) => halfBeam(t) * 0.99 - SIDE_DECK;
  for (let i = 0; i <= N; i++) {
    const t = tCockFwd - (tCockFwd - tCockAft) * i / N;
    path.push([xIn(t), t]);
  }
  for (let i = 1; i < 8; i++) path.push([xIn(tCockAft) * (1 - 2 * i / 8), tCockAft]);
  for (let i = N; i >= 0; i--) { const t = tCockFwd - (tCockFwd - tCockAft) * i / N; path.push([-xIn(t), t]); }
  const H = 0.13;
  const base = path.map(([x, t]) => {
    const d = deckPoint(t, x / (halfBeam(t) * 0.99));
    return V(x, d.y - 0.01, hullPoint(t, 0).z);
  });
  const board = gridGeometry(base.length, 2, (i, j, v) => v.copy(base[i]).add(V(0, j * H, 0)));
  bucket.add(board, MAT.varnish);
  const cap = gridGeometry(base.length, 2, (i, j, v) => {
    const p = base[i];
    const out = Math.sign(p.x) * (j === 0 ? 0.012 : -0.022) * (Math.abs(p.x) > 0.05 ? 1 : 0);
    const zo = (i > N && i < N + 8) ? (j === 0 ? -0.012 : 0.022) : 0;
    v.set(p.x + out, p.y + H, p.z + zo);
  });
  orient(cap, 0, V(0, 1, 0));
  bucket.add(cap, MAT.varnish);
}

// ── water seal ──────────────────────────────────────────────────────
// An invisible lid over the cockpit opening that writes depth only. It's
// drawn after the boat (renderOrder 1) and before the sea (renderOrder 2,
// ocean.js), so a crest rising above the floorboards is hidden behind it
// while the cockpit itself, already drawn, shows through. A ray can only
// reach water inside the hull through this opening, so it's the only lid needed.
{
  const xIn = (t) => halfBeam(t) * 0.99 - SIDE_DECK + 0.01;
  const lid = gridGeometry(24, 2, (i, j, v) => {
    const t = tCockAft + (tCockFwd - tCockAft) * i / 23;
    const x = xIn(t) * (j === 0 ? -1 : 1);
    const d = deckPoint(t, x / (halfBeam(t) * 0.99));
    v.set(x, d.y + 0.01, hullPoint(t, 0).z);
  });
  const seal = new THREE.Mesh(lid, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
  seal.renderOrder = 1;
  hullGroup.add(seal);
}

// ── cockpit: floorboards and benches ───────────────────────────────
const floorMat = new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.85, color: 0xd9c2a0 });
{
  const t0 = tAtZ(-2.15), t1 = tCockFwd - 0.005;
  const sole = gridGeometry(16, 7, (i, j, v) => {
    const t = t0 + (t1 - t0) * i / 15;
    const w = halfWidthAt(t, SOLE_Y) - 0.01;
    v.set(w * (-1 + 2 * j / 6), SOLE_Y, t * HALF);
  }, (i, j, v) => [v.x / 0.62, v.z / 2.4]);
  orient(sole, 0, V(0, 1, 0));
  hullGroup.add(new THREE.Mesh(sole, floorMat));
}
export const BENCH_DEPTH = 0.38;
export const benchOuter = (z) => halfWidthAt(tAtZ(z), BENCH_Y) - 0.015;
{
  const z0 = -2.25, z1 = CUDDY_AFT - 0.01, R = 22;
  for (const side of [1, -1]) {
    const tz = (i) => z0 + (z1 - z0) * i / (R - 1);
    const top = gridGeometry(R, 2, (i, j, v) => {
      const z = tz(i), o = benchOuter(z);
      v.set(side * (j === 0 ? o : o - BENCH_DEPTH), BENCH_Y, z);
    }, (i, j, v) => [v.x / 0.62 + 0.3, v.z / 2.4]);
    orient(top, 0, V(0, 1, 0));
    hullGroup.add(new THREE.Mesh(top, floorMat));
    const front = gridGeometry(R, 2, (i, j, v) => {
      const z = tz(i), x = side * (benchOuter(z) - BENCH_DEPTH);
      v.set(x, j === 0 ? BENCH_Y : SOLE_Y, z);
    });
    bucket.add(front, MAT.varnish);
    // a rounded front edge to the seat
    const pts = [];
    for (let i = 0; i < R; i++) { const z = tz(i); pts.push(V(side * (benchOuter(z) - BENCH_DEPTH), BENCH_Y - 0.008, z)); }
    bucket.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 30, 0.016, 5, false), MAT.varnish);
    // aft end of the bench
    const zA = z0, o = benchOuter(zA);
    const endG = new THREE.PlaneGeometry(BENCH_DEPTH, BENCH_Y - SOLE_Y);
    bucket.add(xform(endG, side * (o - BENCH_DEPTH / 2), (BENCH_Y + SOLE_Y) / 2, zA, 0, Math.PI, 0), MAT.varnish);
  }
}

// ── cuddy ───────────────────────────────────────────────────────────
// Built in its own frame (origin at the aft wall, on the centreline, at the
// base of the walls) and tilted so the roof rises a little toward the bow.
export const cuddy = new THREE.Group();
export const CUDDY_BASE = 0.26;
export const CUDDY_H = 0.48;
export const CUDDY_LEN = 1.62;
cuddy.position.set(0, CUDDY_BASE, CUDDY_AFT);
cuddy.rotation.x = -0.06;
hullGroup.add(cuddy);
export const cuddyHalfW = (zl) => zl < 1.25 ? 0.66 - 0.176 * zl : 0.44 * Math.sqrt(Math.max(0, 1 - ((zl - 1.25) / (CUDDY_LEN - 1.25)) ** 2));

export const portGlass = new THREE.MeshStandardMaterial({
  color: 0x1c2a33, roughness: 0.15, metalness: 0.4, emissive: 0xffa04a, emissiveIntensity: 0,
});
{
  const cb = makeBucket();
  // plan outline in (x, -z) so the extrusion stands up after rotating
  const sh = new THREE.Shape();
  const N = 20;
  sh.moveTo(cuddyHalfW(0), 0);
  for (let i = 1; i <= N; i++) { const zl = 1.25 * i / N; sh.lineTo(cuddyHalfW(zl), -zl); }
  for (let i = 1; i < N; i++) {
    const a = (i / N) * Math.PI;
    sh.lineTo(0.44 * Math.cos(a), -(1.25 + (CUDDY_LEN - 1.25) * Math.sin(a)));
  }
  for (let i = N; i >= 0; i--) { const zl = 1.25 * i / N; sh.lineTo(-cuddyHalfW(zl), -zl); }
  const BEV = 0.02;
  const g = new THREE.ExtrudeGeometry(sh, { depth: CUDDY_H - 2 * BEV, bevelEnabled: true, bevelThickness: BEV, bevelSize: BEV, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, BEV);
  g.rotateX(-Math.PI / 2);
  // caps (roof and floor) painted, walls and their rounded edge varnished
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xe2d5b8, roughness: 0.85 });
  cuddy.add(new THREE.Mesh(g, [roofMat, MAT.varnish]));

  const wallX = (zl) => cuddyHalfW(zl) + BEV;
  // portholes, two a side
  const ringG = new THREE.TorusGeometry(0.055, 0.012, 6, 16);
  const glassG = new THREE.CircleGeometry(0.052, 16);
  for (const side of [1, -1]) {
    for (const zl of [0.42, 0.92]) {
      const x = side * (wallX(zl) + 0.004);
      const yaw = side * (Math.PI / 2 - Math.atan(0.176));   // square to the tapering wall
      cb.add(xform(ringG.clone(), x, 0.34, zl, 0, yaw, 0), MAT.brass);
      cb.add(xform(glassG.clone(), x + side * 0.002, 0.34, zl, 0, yaw, 0), portGlass);
    }
  }
  // companionway: dark slot over washboards, on the aft face
  cb.add(xform(new THREE.PlaneGeometry(0.42, 0.16), 0, CUDDY_H - 0.11, -BEV - 0.004, 0, Math.PI, 0), MAT.dark);
  for (let i = 0; i < 2; i++) {
    cb.add(xform(new THREE.BoxGeometry(0.44, 0.105, 0.025), 0, 0.17 + i * 0.105, -BEV - 0.012), MAT.varnish);
  }
  cb.add(xform(new THREE.BoxGeometry(0.05, CUDDY_H - 0.06, 0.04), 0.245, CUDDY_H / 2 + 0.02, -BEV - 0.012), MAT.varnish);
  cb.add(xform(new THREE.BoxGeometry(0.05, CUDDY_H - 0.06, 0.04), -0.245, CUDDY_H / 2 + 0.02, -BEV - 0.012), MAT.varnish);
  // sliding hatch on runners
  cb.add(xform(new THREE.BoxGeometry(0.50, 0.045, 0.52), 0, CUDDY_H + 0.045, 0.27), MAT.varnish);
  for (const s of [1, -1]) cb.add(xform(new THREE.BoxGeometry(0.03, 0.03, 0.95), s * 0.27, CUDDY_H + 0.015, 0.47), MAT.varnish);
  // handrail along the port side of the roof
  cb.add(xform(new THREE.BoxGeometry(0.025, 0.028, 1.0), 0.46, CUDDY_H + 0.06, 0.62), MAT.varnish);
  for (const zl of [0.16, 0.62, 1.08]) cb.add(xform(new THREE.BoxGeometry(0.025, 0.05, 0.04), 0.46, CUDDY_H + 0.03, zl), MAT.varnish);
  // mast collar where it passes through the roof
  cb.add(xform(new THREE.CylinderGeometry(0.085, 0.10, 0.06, 14), 0, CUDDY_H + 0.03, MAST_Z - CUDDY_AFT), MAT.varnish);
  cb.flush(cuddy);
}

// roof height (hull frame) above a point on the cuddy, for things lying on it
export function cuddyRoofY(zl) { return CUDDY_BASE + CUDDY_H + Math.tan(0.06) * zl; }

bucket.flush(hullGroup);
