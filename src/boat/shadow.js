// ═══════════════════════════════════════════════════════════════════
//  BOAT SHADOW  —  hull and sails projected onto the water along the sun
// ═══════════════════════════════════════════════════════════════════
// No shadow map: the CPU projects the sails' corners (main as two
// triangles, jib as one) and the hull's centre onto the sea each frame,
// and the ocean shader tests against them.
import * as THREE from 'three';
import { oceanUniforms } from '../ocean.js';
import { sunDir } from '../sky.js';
import { boat, hullGroup, shadowPts, BOAT_LEN } from './model.js';
import { B } from './physics.js';

const _p = new THREE.Vector3();
function project(v, waterY, out) {
  _p.copy(v);
  hullGroup.localToWorld(_p);
  const k = (_p.y - waterY) / Math.max(sunDir.y, 0.05);
  out.set(_p.x - sunDir.x * k, _p.z - sunDir.z * k);
}

export function updateBoatShadow() {
  boat.updateMatrixWorld(true);
  const waterY = B.y - 0.14;
  const tri = oceanUniforms.uShTri.value;
  for (let i = 0; i < tri.length; i++) project(shadowPts[i], waterY, tri[i]);
  // the hull barely lifts off the water, so its shadow sits right under it
  _p.set(0, 0.4, 0);
  hullGroup.localToWorld(_p);
  const k = (_p.y - waterY) / Math.max(sunDir.y, 0.05);
  oceanUniforms.uShHull.value.set(_p.x - sunDir.x * k, _p.z - sunDir.z * k, B.heading, BOAT_LEN * 0.5);
}
