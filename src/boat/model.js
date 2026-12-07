// ═══════════════════════════════════════════════════════════════════
//  BOAT  —  a small gaff cutter: assembles the parts, animates them
// ═══════════════════════════════════════════════════════════════════
//   parts.js     dimensions, hull lines, shared materials and helpers
//   hull.js      planking, transom, keel, deck, cockpit, cuddy
//   rig.js       spars, main and jib, standing and running rigging, pennant
//   fittings.js  rudder and tiller, lantern, lifebuoy, oars, anchor, stores
//   crew.js      helmsman and passenger
import * as THREE from 'three';
import { boat, hullGroup } from './parts.js';
import './hull.js';
import { rig, updateRig, sailLight, shadowPts, pennant } from './rig.js';
import { rudder, setLantern, lanternWorld, lanternOn } from './fittings.js';
import { updateCrew, crewDebug } from './crew.js';

export { BOAT_LEN, BOAT_BEAM, MAST_H, BOOM_LEN, BOOM_Y } from './parts.js';
export { boat, hullGroup, rig, rudder, pennant, sailLight, shadowPts, setLantern, lanternWorld, crewDebug };
export function getLanternOn() { return lanternOn; }

// info: stepBoat's result; B: boat state
export function updateBoatModel(t, dt, info, B) {
  const camber = THREE.MathUtils.clamp(0.55 + info.appSpeed * 0.035, 0.4, 1.15) * (1 - B.luff * 0.75);
  updateRig(t, dt, B.sailAngle, camber, B.luff, info.beta);
  rudder.rotation.y = -B.rudder * 0.42;
  updateCrew(t, dt, info, B.roll + B.heel, B.tack);
}
