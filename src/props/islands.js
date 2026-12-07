// ═══════════════════════════════════════════════════════════════════
//  NEAR LANDMARKS  —  islands, sea stacks, small ruins
// ═══════════════════════════════════════════════════════════════════
// The catalogue the near scatter (placement.js) draws from. y = 0 is the
// waterline. Two kinds of entry:
//   unit-sized (rocks, the arch, the shard): scaled by min..max metres,
//     footprints in unit space
//   built in metres (islands, ruins): scaled by roughly ±20%, footprints
//     in metres, straight from the generator
import * as THREE from 'three';
import { PropBuilder, pMat, OCT, propMaterial } from './builder.js';
import { megaMaterial } from './mega/material.js';
import { terrainMaterial } from './terrain/material.js';
import { buildIsland, buildRock } from './terrain/island.js';
import { TerrainBuilder, makeNoise } from './terrain/builder.js';
import { mulberry32 } from './mega/builder.js';
import { RUINS } from './ruins.js';

// ── a rock arch you can sail through ──────────────────────────────
function seaArch(seed) {
  const rng = mulberry32(seed), noise = makeNoise(rng);
  const g = new THREE.TorusGeometry(1, 0.32, 10, 22, Math.PI);
  g.scale(1, 1.4, 0.6);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise(v.x * 2 + 4, v.y * 2 + v.z, 3) - 0.5;
    v.multiplyScalar(1 + n * 0.25);
    p.setXYZ(i, v.x, v.y - 0.12, v.z);
  }
  const rockC = new THREE.Color(0x857a6e), dark = new THREE.Color(0x5c554f), moss = new THREE.Color(0x5f7f3a);
  const T = new TerrainBuilder();
  T.geometry(g, new THREE.Matrix4(), (c, n) =>
    (n.y > 0.7 ? moss : (Math.sin(c.y * 9) > 0.3 ? dark : rockC)).clone().multiplyScalar(0.9 + rng() * 0.2));
  return T.build();
}

// ── the drifting shard (unchanged: it never touches the water) ────
function floatingShard() {
  const b = new PropBuilder();
  b.add(OCT, pMat(0, 1.95, 0, 0, 0.4, 0, 1.5, 2.4, 1.3), 0);
  b.add(OCT, pMat(0.92, 1.35, -0.5, 0.3, 1.0, 0.2, 0.55, 0.95, 0.5), 0);
  b.add(OCT, pMat(-0.78, 2.55, 0.42, -0.2, 2.0, 0.4, 0.42, 0.72, 0.42), 0);
  b.add(new THREE.TorusGeometry(1.18, 0.035, 5, 26),
        pMat(0, 1.88, 0, Math.PI / 2 + 0.22, 0, 0.15, 1, 1, 1), 1);
  return b.build();
}

const ROCK_COL = [{ x: 0, z: 0, hx: 0.8, hz: 0.8, round: 0.8 }];

function rockEntry(seed, tall, min, max, w) {
  return { geo: buildRock(seed, { tall }), mat: terrainMaterial, min, max, w, col: ROCK_COL, top: tall * 1.3 + 0.3 };
}

function builtEntry(res, mat, w, lodDist) {
  return {
    geo: res.hi, lo: res.lo, lodDist, mat, min: 0.85, max: 1.2, w, uniform: true, metres: true,
    col: res.colliders, top: res.height || 30,
  };
}

// small islands: a handful of variants, each a few hundred metres round trip
const ISLANDS = [];
for (let i = 0; i < 5; i++) {
  const rng = mulberry32(9000 + i);
  ISLANDS.push(buildIsland(9000 + i, 38 + rng() * 45, 7 + rng() * 14));
}
const RUIN_BUILT = Object.entries(RUINS).map(([name, fn], i) => fn(500 + i));

// Catalogue indices, for hand placement (placement.js addFixedProp).
export const PROP_ISLAND0 = 5, PROP_RUIN0 = 5 + ISLANDS.length;

// weight: how often this shows up relative to the others
export const PROPS = [
  rockEntry(101, 1.0, 9, 30, 4),
  rockEntry(102, 1.7, 8, 24, 4),
  rockEntry(103, 2.6, 7, 18, 3),
  rockEntry(104, 0.7, 12, 34, 3),
  { geo: seaArch(77), mat: terrainMaterial, min: 18, max: 40, w: 3, top: 1.4,
    col: [{ x: -1, z: 0, hx: 0.32, hz: 0.2, round: 0.18 }, { x: 1, z: 0, hx: 0.32, hz: 0.2, round: 0.18 }] },
  ...ISLANDS.map((res) => builtEntry(res, terrainMaterial, 3, 1600)),
  ...RUIN_BUILT.map((res) => builtEntry(res, megaMaterial, 3, 1800)),
  { geo: floatingShard(), mat: propMaterial, min: 16, max: 40, w: 2, uniform: true, float: true },
];
