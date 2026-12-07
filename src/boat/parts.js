// ═══════════════════════════════════════════════════════════════════
//  BOAT PARTS  —  dimensions, hull lines, shared materials and helpers
// ═══════════════════════════════════════════════════════════════════
// Boat frame: +z to the bow, +x to port, +y up. The origin is amidships,
// about 0.14 m above the waterline (physics.js seats it there).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scene } from '../core.js';

export const BOAT_LEN = 5.4;       // length on deck, without the bowsprit
export const BOAT_BEAM = 1.85;
export const HALF = BOAT_LEN / 2;

// rig
export const MAST_Z = 0.95;
export const MAST_H = 5.55;
export const HOUNDS_Y = 4.95;      // where the shrouds and forestay meet the mast
export const BOOM_Y = 1.30;
export const BOOM_LEN = 3.0;
export const LUFF = 3.75;          // mainsail luff, boom to gaff jaws
export const THROAT_Y = BOOM_Y + LUFF;
export const GAFF_LEN = 2.2;
export const GAFF_ANG = THREE.MathUtils.degToRad(38);   // above horizontal
export const SPRIT_END = new THREE.Vector3(0, 0.70, 3.62);

// cockpit and cuddy
export const COCKPIT_AFT = -2.45;
export const CUDDY_AFT = 0.30;
export const BENCH_Y = 0.12;
export const SOLE_Y = -0.04;

export const boat = new THREE.Group();
scene.add(boat);
export const hullGroup = new THREE.Group();   // everything that heels with the hull
boat.add(hullGroup);

// ── hull lines ──────────────────────────────────────────────────────
// t runs -1 (transom) .. +1 (stem). g runs 0 (sheer) .. 1 (keel) down one side.

// GLSL-style smoothstep; works with e0 > e1 too
export function ss(e0, e1, x) {
  const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return k * k * (3 - 2 * k);
}

// the sheer dips just aft of amidships and sweeps up to the bow
export function sheerY(t) {
  const u = t + 0.25;
  return u > 0 ? 0.32 + 0.30 * (u / 1.25) ** 2 : 0.32 + 0.15 * (-u / 0.75) ** 2;
}

// half-beam at the sheer: fine entry, a transom about 2/3 of full beam
export function halfBeam(t) {
  if (t >= -0.1) {
    const u = (t + 0.1) / 1.1;
    return (BOAT_BEAM / 2) * Math.pow(Math.max(0, 1 - Math.pow(u, 2.1)), 0.62);
  }
  const u = (-0.1 - t) / 0.9;
  return (BOAT_BEAM / 2) * (1 - 0.36 * u * u);
}

// depth of the canoe body below the origin; rises into the forefoot and
// up to a transom that just clears the water
export function bottomD(t) {
  if (t >= 0) return 0.40 * (1 - 0.78 * Math.pow(ss(0.35, 1, t), 1.4));
  return 0.40 * (1 - 0.72 * Math.pow(ss(-0.15, -1, t), 1.2));
}

// section exponent: V-shaped forward, slack and round amidships, flatter aft
function secN(t) {
  return 0.95 - 0.45 * ss(0.15, 1, t) + 0.25 * ss(-0.2, -1, t);
}

export function hullPoint(t, g, out = new THREE.Vector3()) {
  const b = halfBeam(t), s = sheerY(t), d = bottomD(t);
  const phi = g * Math.PI / 2;
  const x = b * Math.pow(Math.cos(phi), 0.8);
  const y = -d + (s + d) * Math.pow(Math.max(0, 1 - Math.sin(phi)), secN(t));
  let z = t * HALF;
  const fromTop = Math.min(1, Math.max(0, (s - y) / (s + d)));   // rounding can push it a hair below 0: NaN under pow
  z -= 0.16 * ss(0.75, 1, t) * Math.pow(fromTop, 1.5);   // curved forefoot
  z -= 0.26 * ss(-0.8, -1, t) * (1 - fromTop);           // raked transom, top furthest aft
  return out.set(x, y, z);
}

export const tAtZ = (z) => THREE.MathUtils.clamp(z / HALF, -1, 1);

// inside half-width of the hull at height y (bisection down the section)
export function halfWidthAt(t, y) {
  const p = new THREE.Vector3();
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    hullPoint(t, mid, p);
    if (p.y > y) lo = mid; else hi = mid;
  }
  return hullPoint(t, (lo + hi) / 2, p).x;
}

// deck surface: xf -1..1 across the beam, with a little camber
export function deckPoint(t, xf, out = new THREE.Vector3()) {
  hullPoint(t, 0, out);
  const y = out.y - 0.005 + 0.035 * (1 - xf * xf);
  return out.set(out.x * 0.99 * xf, y, out.z);
}

// ── geometry helpers ────────────────────────────────────────────────

// A zero-length normal turns into NaN inside the shader's normalize(), and the
// bloom pass then smears that one NaN texel across a whole mip block — which
// reads on screen as a big black square drifting over the scene. Never ship one.
export function fixNormals(geo) {
  const n = geo.attributes.normal;
  const p = geo.attributes.position;
  if (!n) return geo;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i), z = n.getZ(i);
    if (x * x + y * y + z * z > 1e-10) continue;
    const fx = p.getX(i), fy = p.getY(i), fz = p.getZ(i);
    const l = Math.hypot(fx, fy, fz);
    if (l > 1e-6) n.setXYZ(i, fx / l, fy / l, fz / l);   // point away from centre
    else n.setXYZ(i, 0, 1, 0);
  }
  n.needsUpdate = true;
  return geo;
}

// Grid surface from fn(i, j, out) over rows × cols vertices. uvFn optional.
export function gridGeometry(rows, cols, fn, uvFn) {
  const pos = [], uv = [], idx = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      fn(i, j, v);
      pos.push(v.x, v.y, v.z);
      if (uvFn) uv.push(...uvFn(i, j, v));
    }
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j, b = a + cols;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uvFn) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Flip winding (and normals) so vertex i's normal points along dir.
export function orient(geo, i, dir) {
  const n = geo.attributes.normal;
  if (n.getX(i) * dir.x + n.getY(i) * dir.y + n.getZ(i) * dir.z >= 0) return geo;
  const idx = geo.index.array;
  for (let k = 0; k < idx.length; k += 3) { const tmp = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = tmp; }
  geo.index.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

const _up = new THREE.Vector3(0, 1, 0);
// a cylinder from a to b (radius r0 at a, r1 at b)
export function cylBetween(a, b, r0, r1 = r0, seg = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize());
  const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(m);
}

// place a unit cylinder (height 1, along y) so it spans a → b
export function placeSeg(mesh, a, b) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(_up, dir.divideScalar(len));
  mesh.scale.set(1, len, 1);
}

export const V = (x, y, z) => new THREE.Vector3(x, y, z);

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export function xform(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  return geo.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)));
}

// Static parts are collected per material and merged into one mesh each,
// so the whole boat costs a few dozen draw calls rather than hundreds.
export function makeBucket() {
  const lists = new Map();
  return {
    add(geo, mat) {
      if (!lists.has(mat)) lists.set(mat, []);
      lists.get(mat).push(geo);
      return geo;
    },
    flush(parent) {
      for (const [mat, geos] of lists) {
        const keepUV = !!mat.map;
        const norm = geos.map((g0) => {
          const g = g0.index ? g0.toNonIndexed() : g0;
          for (const k of Object.keys(g.attributes)) {
            if (k !== 'position' && k !== 'normal' && !(keepUV && k === 'uv')) g.deleteAttribute(k);
          }
          if (!g.attributes.normal) g.computeVertexNormals();
          return g;
        });
        const merged = fixNormals(mergeGeometries(norm, false));
        parent.add(new THREE.Mesh(merged, mat));
      }
      lists.clear();
    },
  };
}

// ── shared materials ───────────────────────────────────────────────
const std = (color, roughness, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });

export const MAT = {
  varnish:  std(0x7a4526, 0.40, { side: THREE.DoubleSide }),   // mahogany trim
  spar:     std(0xb07a44, 0.48),                               // varnished spruce
  cream:    std(0xe6dac0, 0.72),
  iron:     std(0x34302d, 0.55, { metalness: 0.5 }),
  brass:    std(0xb38b4a, 0.35, { metalness: 0.85 }),
  rope:     std(0xcdb68a, 0.95),
  antifoul: std(0x7b3326, 0.80),
  dark:     std(0x15100d, 0.90),
  terracotta: std(0xb5653f, 0.85),
  wicker:   std(0xb08a56, 0.95),
};

// ── canvas textures ────────────────────────────────────────────────
export function canvasTex(w, h, draw, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// small deterministic random, so the planks look the same every load
export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
