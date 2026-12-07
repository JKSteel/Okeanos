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
import { lead, nearest, siteName } from '../discovery.js';

const MIN_OFF = NO_GO + THREE.MathUtils.degToRad(22);   // ~58°: a fetch, not a pinch
const MAX_OFF = THREE.MathUtils.degToRad(155);          // short of a run: no gybing to and fro
export const CRUISE = 3.2;                              // m/s, ~6 kn: half her top speed
const LOOK_S = 25;                                      // seconds of travel the probes look ahead
const DODGES = [0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.9, -1.9];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Three modes (B.pilot): 'drift' holds the heading it was switched on at;
// 'voyage' makes for the nearest unfound place, 'orbit' for the nearest of
// any; both beat up to it if it's upwind, then circle it on waypoints until
// you take the helm.
const ORBIT_R = 700;     // m from the site's centre: clear of the hero, inside the islands
const ORBIT_N = 8;
const WP_REACHED = 140;

let course = 0;          // what was asked for
let side = 1;            // which side of the wind the course is held on
let target = null;       // voyage: { x, z, name }
let orbit = null;        // { dir, i, pts: [[x, z]] } once arrived
let dodge = 0;           // offset round an obstacle, radians
let probeAcc = 0, clearFor = 0;
let lastHeading = 0;

// Returns the place's name in voyage/orbit mode, or null if there's none to make for.
export function engagePilot(mode = 'drift') {
  target = null; orbit = null;
  if (mode !== 'drift') {
    const site = mode === 'voyage' ? lead.site : nearest.site;
    if (!site) return null;
    target = { x: site.x, z: site.z, name: siteName(site) };
  }
  B.pilot = mode;
  B.autoTrim = true;
  course = B.heading;
  dodge = 0; clearFor = 0;
  lastHeading = B.heading;
  return target ? target.name : 'drift';
}

// Voyage: the bearing to make good, switching to the orbit on arrival.
function voyageCourse() {
  const dx = target.x - B.x, dz = target.z - B.z, d = Math.hypot(dx, dz);
  if (!orbit && d < ORBIT_R + 250) {
    // go round whichever way puts the first waypoint more nearly ahead
    const a0 = Math.atan2(B.x - target.x, B.z - target.z);
    const ring = (dir) => Array.from({ length: ORBIT_N }, (_, k) => {
      const a = a0 + dir * (k + 1) * Math.PI * 2 / ORBIT_N;
      return [target.x + Math.sin(a) * ORBIT_R, target.z + Math.cos(a) * ORBIT_R];
    });
    const ahead = ([x, z]) => Math.cos(Math.atan2(x - B.x, z - B.z) - B.heading);
    const cw = ring(1), ccw = ring(-1);
    orbit = { i: 0, pts: ahead(cw[0]) >= ahead(ccw[0]) ? cw : ccw };
  }
  if (!orbit) return Math.atan2(dx, dz);
  // next waypoint; skip any that sit inside something
  for (let n = 0; n < ORBIT_N; n++) {
    const [wx, wz] = orbit.pts[orbit.i];
    if (Math.hypot(wx - B.x, wz - B.z) > WP_REACHED && !pointBlocked(wx, 0.5, wz, 40)) break;
    orbit.i = (orbit.i + 1) % ORBIT_N;
  }
  const [wx, wz] = orbit.pts[orbit.i];
  return Math.atan2(wx - B.x, wz - B.z);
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
  // course near dead up/downwind doesn't flip from tack to tack. Making for
  // a place, that margin is what spaces the tacks of a beat.
  const H = target ? 0.3 : 0.15;
  if (Math.abs(off) > H && Math.abs(off) < Math.PI - H) side = Math.sign(off);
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
  if (target) course = voyageCourse();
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
  const steerTo = dodge === Math.PI ? allowed(base + Math.PI, windFrom) : wrap(base + dodge);

  // ── steer: PD on heading; +steer turns to starboard (heading falls) ──
  const err = wrap(steerTo - B.heading);
  const rate = wrap(B.heading - lastHeading) / Math.max(dt, 1e-4);
  lastHeading = B.heading;
  ctl.steer = THREE.MathUtils.clamp(-2.2 * err + 1.4 * rate, -0.7, 0.7);

  // ── pace: reef above cruise, shake it out below ────────────────
  B.depower = THREE.MathUtils.clamp(B.depower + (B.speed - CRUISE) * 0.1 * dt, 0, 0.6);
}
