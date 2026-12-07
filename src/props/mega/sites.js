// ═══════════════════════════════════════════════════════════════════
//  MEGASTRUCTURE SITES
// ═══════════════════════════════════════════════════════════════════
// The sea is divided into 7 km cells. Some hold a site: one hero structure
// with a few satellites around it, composed rather than scattered. Sites
// are deterministic, generated on demand when they come into range, cached,
// and drawn at full detail nearby and as massing only far away.
import * as THREE from 'three';
import { scene } from '../../core.js';
import { hash2i } from '../builder.js';
import { ARCHETYPES } from './archetypes.js';
import { megaMaterial, megaUniforms } from './material.js';
import { terrainMaterial } from '../terrain/material.js';
import { buildIsland } from '../terrain/island.js';
import { mulberry32 } from './builder.js';
import { addShoreSource, markShoreDirty } from '../../shore.js';
import { castsSunShadow } from '../../sunshadow.js';

const CELL = 7000;
const RANGE = 3;
const CHANCE = 0.26;
const VIS = 26000;            // past this the haze has them
const LOD_DIST = 7000;        // beyond this, massing only
const CACHE_MAX = 14;

const HEROES = ['spire', 'spire', 'gate', 'array', 'shard', 'causeway', 'dome', 'collapsed'];
const SATS = ['array', 'spire', 'shard', 'collapsed'];

// ── site layout (cheap — no geometry yet) ─────────────────────────
function layoutSite(key, x, z, seed, heroType) {
  const r = (k) => hash2i(seed, k, 77);
  const hero = heroType || HEROES[Math.floor(r(1) * HEROES.length) % HEROES.length];
  const parts = [{ type: hero, seed: seed * 7 + 1, scale: 1, dx: 0, dz: 0, yaw: r(2) * Math.PI * 2 }];
  const n = Math.floor(r(3) * 3);           // 0–2 satellites
  for (let i = 0; i < n; i++) {
    const a = r(10 + i) * Math.PI * 2, d = 700 + r(20 + i) * 900;
    parts.push({
      type: SATS[Math.floor(r(30 + i) * SATS.length) % SATS.length],
      seed: seed * 7 + 2 + i, scale: 0.4 + r(40 + i) * 0.25,
      dx: Math.cos(a) * d, dz: Math.sin(a) * d, yaw: r(50 + i) * Math.PI * 2,
    });
  }
  // One to three islands: the beaches and palms that give the eye a step
  // between the boat and the giant. Kept clear of everything else.
  const nIsl = 1 + Math.floor(r(60) * 3);
  for (let i = 0; i < nIsl; i++) {
    let a = r(70 + i) * Math.PI * 2;
    const d = 900 + r(80 + i) * 900;
    for (let tries = 0; tries < 8; tries++) {
      const ok = parts.every((q) => Math.hypot(Math.cos(a) * d - q.dx, Math.sin(a) * d - q.dz) > 650);
      if (ok) break;
      a += 0.8;
    }
    parts.push({ type: 'island', seed: seed * 7 + 20 + i, scale: 1,
      dx: Math.cos(a) * d, dz: Math.sin(a) * d, yaw: r(90 + i) * Math.PI * 2 });
  }
  return { key, x, z, parts };
}

// Island parts: size from their own seed. Generated in metres, like the rest.
function siteIsland(seed) {
  const rng = mulberry32(seed);
  return buildIsland(seed, 90 + rng() * 150, 14 + rng() * 34);
}
const PART_BUILDERS = Object.assign({ island: siteIsland }, ARCHETYPES);

const fixedSites = [];
export function addFixedSite(x, z, seed, heroType) {
  fixedSites.push(layoutSite(`fixed:${seed}`, x, z, seed, heroType));
}

function sitesNear(px, pz, range = RANGE, vis = VIS) {
  const cx = Math.round(px / CELL), cz = Math.round(pz / CELL);
  const out = [];
  for (let i = -range; i <= range; i++) {
    for (let j = -range; j <= range; j++) {
      const gx = cx + i, gz = cz + j;
      if (gx === 0 && gz === 0) continue;   // the start cell is authored
      if (hash2i(gx, gz, 301) > CHANCE) continue;
      const x = (gx + (hash2i(gx, gz, 302) - 0.5) * 0.6) * CELL;
      const z = (gz + (hash2i(gx, gz, 303) - 0.5) * 0.6) * CELL;
      if (Math.hypot(x - px, z - pz) > vis) continue;
      const seed = (Math.floor(hash2i(gx, gz, 304) * 1e9) ^ (gx * 73856093) ^ (gz * 19349663)) >>> 0;
      out.push(layoutSite(`${gx},${gz}`, x, z, seed));
    }
  }
  for (const s of fixedSites) if (Math.hypot(s.x - px, s.z - pz) <= vis) out.push(s);
  return out;
}

// Sites within a radius, as layouts only (no geometry): for the chart and
// discovery. { key, x, z, hero, seed }
export function siteDirectory(px, pz, radius) {
  return sitesNear(px, pz, Math.ceil(radius / CELL) + 1, radius).map((s) => ({
    key: s.key, x: s.x, z: s.z, hero: s.parts[0].type, seed: s.parts[0].seed,
  }));
}

// Discs around every part of the sites within a radius, for the near
// scatter to keep out of: { x, z, r }. Layout only, no geometry.
export function siteKeepouts(px, pz, radius) {
  const out = [];
  for (const s of sitesNear(px, pz, Math.ceil(radius / CELL) + 1, radius)) {
    for (const p of s.parts) out.push({ x: s.x + p.dx, z: s.z + p.dz, r: p.type === 'island' ? 420 : 650 * p.scale + 150 });
  }
  return out;
}

// ── geometry cache ────────────────────────────────────────────────
const cache = new Map();       // part key -> { hi, lo, colliders, float, height }
function partKey(p) { return `${p.type}:${p.seed}:${p.scale.toFixed(3)}`; }

function getPart(p) {
  const k = partKey(p);
  let g = cache.get(k);
  if (g) { cache.delete(k); cache.set(k, g); return g; }      // LRU touch
  g = PART_BUILDERS[p.type](p.seed, p.scale);
  cache.set(k, g);
  return g;
}
function evict(keep) {
  for (const [k, g] of cache) {
    if (cache.size <= CACHE_MAX) break;
    if (keep.has(k)) continue;
    g.hi.dispose(); g.lo.dispose();
    cache.delete(k);
  }
}

// ── live meshes ───────────────────────────────────────────────────
const live = new Map();        // "siteKey/i" -> { mesh, part, geo, site }
export const colliders = [];   // world-space footprints, for the boat
export const casters = [];     // world-space wind blockers { x, z, r, top }

let pendingBuilds = [];

export function refreshSites(px, pz) {
  const sites = sitesNear(px, pz);
  const want = new Set();
  pendingBuilds = [];
  for (const s of sites) {
    s.parts.forEach((p, i) => {
      const id = `${s.key}/${i}`;
      want.add(id);
      if (!live.has(id)) {
        if (cache.has(partKey(p))) spawn(id, s, p);
        else pendingBuilds.push({ id, s, p, d: Math.hypot(s.x + p.dx - px, s.z + p.dz - pz) });
      }
    });
  }
  pendingBuilds.sort((a, b) => a.d - b.d);
  for (const [id, L] of live) {
    if (!want.has(id)) { scene.remove(L.mesh); live.delete(id); }
  }
  rebuildColliders();
}

function spawn(id, s, p) {
  const g = getPart(p);
  const mesh = new THREE.Mesh(g.lo, g.terrain ? terrainMaterial : megaMaterial);
  mesh.position.set(s.x + p.dx, 0, s.z + p.dz);
  mesh.rotation.y = p.yaw;
  mesh.userData.ph = (p.seed % 1000) / 1000 * Math.PI * 2;
  mesh.frustumCulled = true;
  castsSunShadow(mesh);
  scene.add(mesh);
  live.set(id, { mesh, g, p });
}

// structures stand on wide shallow shelves
const shoreShapes = [];
addShoreSource(() => shoreShapes);

function rebuildColliders() {
  colliders.length = 0;
  casters.length = 0;
  for (const L of live.values()) {
    if (L.g.float) continue;
    const m = L.mesh, c = Math.cos(m.rotation.y), sn = Math.sin(m.rotation.y);
    for (const k of L.g.casters) {
      casters.push({ x: m.position.x + k.x * c + k.z * sn, z: m.position.z - k.x * sn + k.z * c, r: k.r, top: k.top });
    }
    for (const k of L.g.colliders) {
      colliders.push({
        x: m.position.x + k.x * c + k.z * sn,
        z: m.position.z - k.x * sn + k.z * c,
        hx: k.hx, hz: k.hz, yaw: m.rotation.y + k.yaw, round: k.round || 0, top: k.top,
      });
    }
  }
  shoreShapes.length = 0;
  for (const c of colliders) {
    shoreShapes.push({ x: c.x, z: c.z, hx: c.hx, hz: c.hz, yaw: c.yaw, round: Math.max(6, c.round),
      margin: 140 + Math.min(c.hx, c.hz) * 0.8 });
  }
  markShoreDirty();
}

// Called every frame: at most one structure is generated per frame so a
// site coming into range never causes a long hitch; LOD swaps by distance.
export function updateSites(t, dt, eye) {
  if (pendingBuilds.length) {
    const b = pendingBuilds.shift();
    spawn(b.id, b.s, b.p);
    evict(new Set([...live.values()].map((L) => partKey(L.p))));
    if (!pendingBuilds.length) rebuildColliders();
  }
  megaUniforms.uEye.value.copy(eye);
  megaUniforms.uTime.value = t;
  for (const L of live.values()) {
    const m = L.mesh;
    const d = Math.hypot(m.position.x - eye.x, m.position.z - eye.z);
    const geo = d < LOD_DIST ? L.g.hi : L.g.lo;
    if (m.geometry !== geo) m.geometry = geo;
    if (L.g.float) {
      m.position.y = Math.sin(t * 0.07 + m.userData.ph) * 6;
      m.rotation.y += dt * 0.004;
    }
  }
}

// Debug: what's live and where.
export function siteParts() {
  return [...live.values()].map((L) => ({ type: L.p.type, x: Math.round(L.mesh.position.x), z: Math.round(L.mesh.position.z) }));
}

// Debug/inspection: triangle counts of what is live.
export function siteStats() {
  let tris = 0;
  for (const L of live.values()) tris += L.mesh.geometry.attributes.position.count / 3;
  return { live: live.size, cached: cache.size, pending: pendingBuilds.length, tris };
}
