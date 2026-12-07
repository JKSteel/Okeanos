// ═══════════════════════════════════════════════════════════════════
//  LANDMARKS  —  endless, deterministic, recycled from a pool
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { scene } from '../core.js';
import { hash2i, propMaterial, propUniforms } from './builder.js';
import { PROPS } from './islands.js';
import { addShoreSource, markShoreDirty } from '../shore.js';
import { terrainUniforms } from './terrain/material.js';
import { castsSunShadow } from '../sunshadow.js';
import { wind } from '../wind.js';
import { siteKeepouts } from './mega/sites.js';

function pickTable(props) {
  const t = [];
  props.forEach((p, i) => { for (let k = 0; k < p.w; k++) t.push(i); });
  return t;
}

function makePool(n, mat, geo) {
  const pool = [];
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.visible = false;
    castsSunShadow(m);
    scene.add(m);
    pool.push(m);
  }
  return pool;
}

// The megastructures live in mega/sites.js; this is the near scatter.
// One piece per ~1.2 km² on average: the nearest is usually 400-700 m off,
// a few minutes' sail. The pool holds the closest ones; the rest wait.
const ISLAND_CFG = {
  cell: 480, range: 8, chance: 0.2, vis: 3800,
  salt: 1, props: PROPS, pick: pickTable(PROPS),
  pool: makePool(36, propMaterial, PROPS[0].geo),
  shapes: [],
  sig: '',
};
addShoreSource(() => ISLAND_CFG.shapes);

// world-space footprints of the near props, for collision and the shore map
export const islandColliders = ISLAND_CFG.shapes;

// Hand-placed pieces (the start), on top of the scatter: { x, z, pick, gx, gz }.
// gx/gz are just a unique key for the per-piece hashes (scale, yaw, ...).
const fixedProps = [];
export function addFixedProp(x, z, pick, yaw) {
  const k = 100000 + fixedProps.length;
  fixedProps.push({ x, z, pick, yaw, gx: k, gz: k });
}
const START_CLEAR = 260;     // the scatter keeps clear of where the boat starts

function placeProps(cfg, px, pz) {
  const cx = Math.round(px / cfg.cell), cz = Math.round(pz / cfg.cell);
  const found = [];
  const keep = siteKeepouts(px, pz, cfg.vis + 2000);    // don't crowd the big structures
  for (let i = -cfg.range; i <= cfg.range; i++) {
    for (let j = -cfg.range; j <= cfg.range; j++) {
      const gx = cx + i, gz = cz + j;
      if (hash2i(gx, gz, cfg.salt) > cfg.chance) continue;     // most cells stay open water
      const x = (gx + (hash2i(gx, gz, cfg.salt + 1) - 0.5) * 0.8) * cfg.cell;
      const z = (gz + (hash2i(gx, gz, cfg.salt + 2) - 0.5) * 0.8) * cfg.cell;
      const d = Math.hypot(x - px, z - pz);
      if (d > cfg.vis) continue;
      if (Math.hypot(x, z) < START_CLEAR) continue;
      if (keep.some((k) => Math.hypot(x - k.x, z - k.z) < k.r)) continue;
      found.push({ x, z, d, gx, gz });
    }
  }
  for (const f of fixedProps) {
    const d = Math.hypot(f.x - px, f.z - pz);
    if (d <= cfg.vis) found.push({ ...f, d });
  }
  found.sort((a, b) => a.d - b.d);
  // nothing changed since last time: skip the rebuild and the shore re-render
  const sig = found.slice(0, cfg.pool.length).map((f) => f.gx + ',' + f.gz).join(';');
  if (sig === cfg.sig) return;
  cfg.sig = sig;
  cfg.shapes.length = 0;
  for (let k = 0; k < cfg.pool.length; k++) {
    const m = cfg.pool[k];
    if (k >= found.length) { m.visible = false; continue; }
    const f = found[k];
    const pick = f.pick ?? cfg.pick[Math.floor(hash2i(f.gx, f.gz, cfg.salt + 3) * cfg.pick.length) % cfg.pick.length];
    const p = cfg.props[pick];
    const s = p.min + hash2i(f.gx, f.gz, cfg.salt + 4) * (p.max - p.min);

    m.geometry = p.geo;
    m.material = p.mat || propMaterial;
    m.userData.prop = p;
    m.userData.ph = hash2i(f.gx, f.gz, cfg.salt + 5) * 6.283;
    m.position.set(f.x, 0, f.z);
    m.rotation.set(0, f.yaw ?? hash2i(f.gx, f.gz, cfg.salt + 6) * 6.283, 0);
    if (p.uniform) m.scale.setScalar(s);
    else m.scale.set(s * (0.7 + hash2i(f.gx, f.gz, cfg.salt + 7) * 0.7), s,
                     s * (0.7 + hash2i(f.gx, f.gz, cfg.salt + 8) * 0.7));
    m.visible = true;
    if (p.col) {
      const c = Math.cos(m.rotation.y), sn = Math.sin(m.rotation.y);
      const kx = m.scale.x, kz = m.scale.z;
      for (const k of p.col) {
        const lx = k.x * kx, lz = k.z * kz;
        const hx = k.hx * kx, hz = k.hz * kz;
        cfg.shapes.push({
          x: f.x + lx * c + lz * sn, z: f.z - lx * sn + lz * c,
          hx, hz, yaw: m.rotation.y + (k.yaw || 0),
          round: (k.round || 0) * Math.min(kx, kz), top: (k.top ?? p.top ?? 2) * m.scale.y,
          margin: Math.max(hx, hz) * 1.6 + 10,
        });
      }
    }
  }
  markShoreDirty();
}

export function refreshIslands(px, pz) { placeProps(ISLAND_CFG, px, pz); }

// Debug: what's placed nearby — catalogue index, position, scale.
export function nearProps() {
  return ISLAND_CFG.pool.filter((m) => m.visible).map((m) => ({
    i: ISLAND_CFG.props.indexOf(m.userData.prop), x: Math.round(m.position.x), z: Math.round(m.position.z), s: +m.scale.y.toFixed(2),
  }));
}

// drifting props hover and turn very slowly
export function updateProps(t, dt, eye) {
  propUniforms.uEye.value.copy(eye);
  terrainUniforms.uEye.value.copy(eye);
  terrainUniforms.uTime.value = t;
  terrainUniforms.uWind.value.copy(wind.vec);
  for (const pool of [ISLAND_CFG.pool]) {
    for (const m of pool) {
      if (!m.visible) continue;
      const p = m.userData.prop;
      if (!p) continue;
      if (p.lo) {
        const geo = Math.hypot(m.position.x - eye.x, m.position.z - eye.z) < p.lodDist ? p.geo : p.lo;
        if (m.geometry !== geo) m.geometry = geo;
      }
      if (!p.float) continue;
      m.position.y = Math.sin(t * 0.28 + m.userData.ph) * (p.bob || 0.022) * m.scale.y;
      m.rotation.y += dt * (p.spin === undefined ? 0.014 : p.spin);
    }
  }
}
