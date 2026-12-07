// ═══════════════════════════════════════════════════════════════════
//  BOAT STATE + SAILING PHYSICS
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { localWind } from '../windshadow.js';
import { sampleOcean, oceanHeightAt } from '../waves.js';
import { boat, BOAT_LEN, BOAT_BEAM } from './model.js';
import { S } from '../config.js';

export const B = {
  x: 0, z: 0, y: 0,
  heading: 0.0,          // forward = (sin h, cos h)
  speed: 0,              // along heading
  lateral: 0,            // along starboard
  rudder: 0,
  sheet: 0.55,           // 0 = hard in, 1 = fully eased
  sailAngle: 0,          // signed, radians
  tack: 0,               // +1 wind over starboard, -1 over port; held through a run (see GYBE_BY_LEE)
  heel: 0,
  pitch: 0,
  roll: 0,
  vy: 0, vPitch: 0, vRoll: 0,   // the hull has momentum: it rides the swell, not traces it
  luff: 0,
  autoTrim: true,
  pilot: false,          // auto drift (autopilot.js) is steering
  depower: 0,            // auto drift's reef: fraction of sail force taken off, 0..0.6
  drive: 0,
  carryX: 0, carryZ: 0,  // boosted travel not yet handed to the camera
};

export const MAX_SHEET = THREE.MathUtils.degToRad(84);
export const NO_GO = THREE.MathUtils.degToRad(36);
// Dead downwind the wind's side flickers. The boom stays put until the wind
// is this far onto the other quarter (sailing a little by the lee), then gybes.
const GYBE_BY_LEE = THREE.MathUtils.degToRad(12);
const BOOM_SWING = 2.6;   // rad/s: how fast the boom crosses in a gybe
const SAIL_AREA = 11.0;   // m²
const MASS = 260;         // kg, boat + crew

const _fwd = new THREE.Vector2();
const _right = new THREE.Vector2();
const _app = new THREE.Vector2();
const _boatVel = new THREE.Vector2();

// ctl: { steer: -1..1 (+ = starboard), trim: -1..1 (+ = ease) }
export function stepBoat(dt, t, ctl) {
  // ── inputs ──────────────────────────────────────────────────────
  B.rudder += (ctl.steer - B.rudder) * Math.min(1, dt * 5.0);

  // ── frames ──────────────────────────────────────────────────────
  _fwd.set(Math.sin(B.heading), Math.cos(B.heading));
  _right.set(-Math.cos(B.heading), Math.sin(B.heading));   // starboard

  _boatVel.set(_fwd.x * B.speed + _right.x * B.lateral,
               _fwd.y * B.speed + _right.y * B.lateral);

  // apparent wind = true wind - boat velocity
  _app.set(localWind.vec.x - _boatVel.x, localWind.vec.y - _boatVel.y);
  const appSpeed = _app.length();

  // where the apparent wind comes FROM, in boat frame
  const fromX = -_app.x / (appSpeed || 1), fromY = -_app.y / (appSpeed || 1);
  const cosB = _fwd.x * fromX + _fwd.y * fromY;
  const sinB = _right.x * fromX + _right.y * fromY;
  const beta = Math.atan2(sinB, cosB);       // 0 = dead upwind, ±π = dead downwind
  const absB = Math.abs(beta);
  const windSide = beta >= 0 ? 1 : -1;       // +1: wind from starboard

  // ── sail trim ───────────────────────────────────────────────────
  if (B.autoTrim) {
    // 32° of attack is the measured optimum for the CL/CD curve below
    const ideal = Math.max(0, absB - THREE.MathUtils.degToRad(32));
    const target = THREE.MathUtils.clamp(ideal / MAX_SHEET, 0, 1);
    B.sheet += (target - B.sheet) * Math.min(1, dt * 1.6);
  } else {
    B.sheet = THREE.MathUtils.clamp(B.sheet + ctl.trim * dt * 0.55, 0, 1);
  }
  const sheetAngle = B.sheet * MAX_SHEET;
  if (B.tack === 0) B.tack = windSide;
  if (windSide !== B.tack && absB < Math.PI - GYBE_BY_LEE) B.tack = windSide;
  // the sail falls to leeward, swinging across rather than jumping
  const sailTarget = -B.tack * sheetAngle;
  B.sailAngle += THREE.MathUtils.clamp(sailTarget - B.sailAngle, -BOOM_SWING * dt, BOOM_SWING * dt);

  // ── aerodynamics ────────────────────────────────────────────────
  const aoa = absB - sheetAngle;             // angle of attack on the sail

  if (aoa < 0) {
    // over-eased: the sail is flogging
    B.luff = Math.min(1, B.luff + dt * 4.0);
  } else {
    B.luff += (0 - B.luff) * Math.min(1, dt * 3.0);
  }
  // pinching too close to the wind kills the sail regardless of trim
  const pointing = THREE.MathUtils.smoothstep(absB, NO_GO * 0.55, NO_GO);
  if (pointing < 0.35) B.luff = Math.max(B.luff, 1 - pointing / 0.35);

  const a = Math.max(0, aoa);
  const CL = Math.sin(2 * Math.min(a, Math.PI / 2)) * 1.35;
  const CD = 0.10 + (1 - Math.cos(2 * Math.min(a, Math.PI / 2))) * 0.65;

  const q = 0.5 * 1.225 * appSpeed * appSpeed * SAIL_AREA;   // dynamic pressure × sail area
  const reef = B.pilot ? 1 - B.depower : 1;
  const liftMag = q * CL * pointing * reef;
  const dragMag = q * CD * pointing * reef;

  // lift ⟂ apparent wind, drag ∥ apparent wind
  const ax = appSpeed > 0.001 ? _app.x / appSpeed : 0;
  const ay = appSpeed > 0.001 ? _app.y / appSpeed : 0;
  const perpX = -ay * windSide, perpY = ax * windSide;

  const Fx = liftMag * perpX + dragMag * ax;
  const Fy = liftMag * perpY + dragMag * ay;

  const drive = Fx * _fwd.x + Fy * _fwd.y;
  const side  = Fx * _right.x + Fy * _right.y;
  B.drive = drive;

  // ── hull ────────────────────────────────────────────────────────
  // Resistance is quadratic with a linear (viscous) term; the constants
  // put a well-trimmed beam reach near 5 m/s in 7.5 m/s of wind.
  const hullDrag = 12.0 * B.speed * Math.abs(B.speed) + 15.0 * B.speed;

  // wave slope: gravity nudges the boat down the face of a wave
  const s = sampleOcean(B.x, B.z, t);
  const slopeAccel = -(s.nx * _fwd.x + s.nz * _fwd.y) * 9.81 * 0.45;

  B.speed += ((drive - hullDrag) / MASS + slopeAccel) * dt;
  B.speed = Math.max(-1.4, B.speed);

  // keel: most side force becomes heel, a little becomes leeway
  B.lateral += (side / MASS * 0.9 - B.lateral * 3.4) * dt;

  const heelTarget = THREE.MathUtils.clamp(side * 0.00045, -0.45, 0.45);
  B.heel += (heelTarget - B.heel) * Math.min(1, dt * 2.2);

  // ── steering ────────────────────────────────────────────────────
  // Authority grows with flow over the blade, but never falls to zero —
  // otherwise a boat that pinches to a stop can never bear away again.
  const rudderAuth = 0.15 + 0.85 * Math.min(Math.abs(B.speed) / 3.0, 1.0);
  B.heading += -B.rudder * 0.70 * rudderAuth * dt;
  // Weather helm: pressure in the sail nudges the boat up into the wind.
  // Kept deliberately gentle — measured, anything stronger sails you into
  // irons within a minute of letting go of the tiller.
  B.heading += -windSide * Math.abs(B.heel) * 0.02 * rudderAuth * dt;

  // ── integrate position ──────────────────────────────────────────
  _fwd.set(Math.sin(B.heading), Math.cos(B.heading));
  _right.set(-Math.cos(B.heading), Math.sin(B.heading));
  // The boat-speed setting stretches the distance covered, not the physics:
  // the hull still feels its real speed. The stretched part is passed to the
  // camera (carryX/Z), which would otherwise trail far behind.
  const mx = (_fwd.x * B.speed + _right.x * B.lateral) * dt;
  const mz = (_fwd.y * B.speed + _right.y * B.lateral) * dt;
  B.x += mx * S.boatSpeed; B.z += mz * S.boatSpeed;
  B.carryX += mx * (S.boatSpeed - 1); B.carryZ += mz * (S.boatSpeed - 1);

  return { beta, absB, appSpeed, windSide };
}

// ── place the hull on the water, matching the surface it sits in ──
// spring constants (1/s²) and damping (1/s): roughly 1.2 s heave period,
// slightly under-damped so it settles with one soft bob
const HEAVE_K = 28, HEAVE_C = 4.2;
const PITCH_K = 38, PITCH_C = 5.5;
const ROLL_K = 20, ROLL_C = 2.6;
let seated = false;
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);

export function seatBoat(t, dt) {
  if (!seated) { B.y = oceanHeightAt(B.x, B.z, t).y + 0.14; seated = true; }
  const c = Math.cos(B.heading), sn = Math.sin(B.heading);
  const L = BOAT_LEN * 0.42, W = BOAT_BEAM * 0.55;

  // sample bow, stern, port, starboard in world space
  const bx = B.x + sn * L, bz = B.z + c * L;
  const stx = B.x - sn * L, stz = B.z - c * L;
  const px = B.x + c * W,  pz = B.z - sn * W;     // port (local +x)
  const sx = B.x - c * W,  sz = B.z + sn * W;     // starboard

  const yb = oceanHeightAt(bx, bz, t).y;
  const ys = oceanHeightAt(stx, stz, t).y;
  const yp = oceanHeightAt(px, pz, t).y;
  const yst = oceanHeightAt(sx, sz, t).y;

  const yAvg = (yb + ys + yp + yst) * 0.25;

  // Buoyancy as springs: the water pulls the hull toward where it would
  // float, the hull's mass makes it lag and overshoot a little. Roll is the
  // softest axis, so a beam sea rocks the boat more than it pitches.
  const yT = yAvg + 0.14;
  // bow lifts a touch as speed builds
  const pitchT = Math.atan2(yb - ys, L * 2) + THREE.MathUtils.clamp(B.speed, 0, 7) * 0.007;
  // positive roll about +z lifts port; starboard higher ⇒ heel to port ⇒ negative
  const rollT = Math.atan2(yp - yst, W * 2);

  B.vy     += (HEAVE_K * (yT - B.y) - HEAVE_C * B.vy) * dt;
  B.vPitch += (PITCH_K * (pitchT - B.pitch) - PITCH_C * B.vPitch) * dt;
  B.vRoll  += (ROLL_K * (rollT - B.roll) - ROLL_C * B.vRoll) * dt;
  B.y     += B.vy * dt;
  B.pitch += B.vPitch * dt;
  B.roll  += B.vRoll * dt;

  boat.position.set(B.x, B.y, B.z);
  boat.quaternion.setFromAxisAngle(_yAxis, B.heading);
  _q1.setFromAxisAngle(_xAxis, -B.pitch);
  boat.quaternion.multiply(_q1);
  _q2.setFromAxisAngle(_zAxis, B.roll + B.heel);
  boat.quaternion.multiply(_q2);

  return { yb, bx, bz };
}
