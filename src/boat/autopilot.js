// ═══════════════════════════════════════════════════════════════════
//  AUTO DRIFT  —  holds a course, keeps off the wind's extremes, slows
//  to an easy pace, and steers round anything in the way
// ═══════════════════════════════════════════════════════════════════
// The course is the heading when it was switched on. It's kept between
// MIN_OFF and MAX_OFF of the true wind: as the wind shifts, the boat bears
// away (or comes up) on the same tack, and goes back to the course when the
// wind lets it. Speed above CRUISE is taken off with a reef (less sail
// force; easing can't spill wind on a run, the sheet is already out).
// A fan of probes ahead steers it round rocks and walls.
import * as THREE from 'three';
import { B, NO_GO } from './physics.js';
import { localWind } from '../windshadow.js';
import { pointBlocked } from '../collision.js';
import { S } from '../config.js';

const MIN_OFF = NO_GO + THREE.MathUtils.degToRad(22);   // ~58°: a fetch, not a pinch
const MAX_OFF = THREE.MathUtils.degToRad(155);          // short of a run: no gybing to and fro
export const CRUISE = 3.2;                              // m/s, ~6 kn: half her top speed
const LOOK_S = 25;                                      // seconds of travel the probes look ahead
const DODGES = [0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.9, -1.9];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

let course = 0;          // what was asked for
let side = 1;            // which side of the wind the course is held on
let dodge = 0;           // offset round an obstacle, radians
let probeAcc = 0, clearFor = 0;
let lastHeading = 0;

export function engagePilot() {
  B.pilot = true;
  B.autoTrim = true;
  course = B.heading;
  dodge = 0; clearFor = 0;
  lastHeading = B.heading;
}
export function disengagePilot() {
  B.pilot = false;
  B.depower = 0;
}

// The course after the wind's limits: windFrom is the world angle the wind
// comes from, in the same convention as the heading.
function allowed(c, windFrom) {
  const off = wrap(c - windFrom);
  // keep the side unless the course is well clear on the other one, so a
  // course near dead up/downwind doesn't flip from tack to tack
  if (Math.abs(off) > 0.15 && Math.abs(off) < Math.PI - 0.15) side = Math.sign(off);
  const a = THREE.MathUtils.clamp(Math.abs(off), MIN_OFF, MAX_OFF);
  return windFrom + side * a;
}

function clearAlong(h, dist) {
  const sx = Math.sin(h), sz = Math.cos(h);
  for (const k of [0.25, 0.5, 0.75, 1]) {
    if (pointBlocked(B.x + sx * dist * k, 0.5, B.z + sz * dist * k, 6)) return false;
  }
  return true;
}

// Writes ctl.steer. Runs in the physics substeps.
export function stepPilot(ctl, dt) {
  const windFrom = Math.atan2(-localWind.vec.x, -localWind.vec.y);
  const base = allowed(course, windFrom);

  // ── obstacles: a few probes a second ────────────────────────────
  probeAcc += dt;
  if (probeAcc > 0.25) {
    const dist = Math.max(110, Math.max(B.speed, 1.5) * S.boatSpeed * LOOK_S);
    if (clearAlong(base, dist)) {
      // drop the dodge once the course itself has been clear a while
      clearFor += probeAcc;
      if (clearFor > 3) dodge = 0;
    } else {
      clearFor = 0;
      if (!clearAlong(wrap(base + dodge), dist)) {
        // nearest clear heading that's still sailable; failing that, turn back
        dodge = Math.PI;
        for (const d of DODGES) {
          const h = base + d;
          if (Math.abs(wrap(h - windFrom)) < MIN_OFF) continue;
          if (clearAlong(h, dist)) { dodge = d; break; }
        }
      }
    }
    probeAcc = 0;
  }
  const target = dodge === Math.PI ? allowed(base + Math.PI, windFrom) : wrap(base + dodge);

  // ── steer: PD on heading; +steer turns to starboard (heading falls) ──
  const err = wrap(target - B.heading);
  const rate = wrap(B.heading - lastHeading) / Math.max(dt, 1e-4);
  lastHeading = B.heading;
  ctl.steer = THREE.MathUtils.clamp(-2.2 * err + 1.4 * rate, -0.7, 0.7);

  // ── pace: reef above cruise, shake it out below ────────────────
  B.depower = THREE.MathUtils.clamp(B.depower + (B.speed - CRUISE) * 0.1 * dt, 0, 0.6);
}
