// ═══════════════════════════════════════════════════════════════════
//  FITTINGS  —  rudder and tiller, lantern, and what's lying about
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import {
  CUDDY_AFT, SOLE_Y, MAST_Z,
  hullGroup, hullPoint, halfBeam, sheerY, deckPoint, tAtZ, cylBetween, xform, makeBucket, MAT, canvasTex, V,
} from './parts.js';
import { cuddyRoofY, portGlass } from './hull.js';

const bucket = makeBucket();

// ── rudder, hung on the transom ────────────────────────────────────
const TRANSOM_TOP = hullPoint(-1, 0).clone();
export const rudder = new THREE.Group();
rudder.position.set(0, TRANSOM_TOP.y + 0.02, TRANSOM_TOP.z - 0.05);
hullGroup.add(rudder);
const TILLER_TIP = V(0, 0.07, 1.27);          // rudder frame
{
  const rb = makeBucket();
  // blade outline in (z, y): leading edge follows the transom rake down
  // into the water, then a rounded heel and a straight trailing edge
  const sh = new THREE.Shape();
  sh.moveTo(0.02, 0.08);
  sh.lineTo(0.28, -0.62);
  sh.lineTo(0.30, -1.15);
  sh.quadraticCurveTo(0.22, -1.27, 0.02, -1.24);
  sh.lineTo(-0.22, -1.0);
  sh.lineTo(-0.16, -0.25);
  sh.lineTo(-0.06, 0.08);
  const pts = sh.getPoints(8).map((p) => new THREE.Vector2(-p.x, p.y));
  const blade = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1 });
  blade.translate(0, 0, -0.02);
  blade.rotateY(Math.PI / 2);
  rb.add(blade, MAT.varnish);
  // pintles
  for (const [z, y] of [[0.10, -0.15], [0.23, -0.48]]) rb.add(xform(new THREE.BoxGeometry(0.07, 0.03, 0.08), 0, y, z), MAT.brass);
  // tiller: rises off the rudder head, curves down into the cockpit
  const curve = new THREE.CatmullRomCurve3([V(0, 0.02, -0.02), V(0, 0.11, 0.3), V(0, 0.12, 0.75), V(0, 0.08, 1.15), TILLER_TIP]);
  const tube = new THREE.TubeGeometry(curve, 24, 0.026, 7, false);
  // taper toward the hand
  const p = tube.attributes.position;
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const seg = Math.floor(i / 8) / 24;
    curve.getPointAt(Math.min(1, seg), c);
    const k = 1 - 0.35 * seg;
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k);
  }
  tube.computeVertexNormals();
  rb.add(tube, MAT.varnish);
  rb.add(xform(new THREE.SphereGeometry(0.024, 8, 6), TILLER_TIP.x, TILLER_TIP.y, TILLER_TIP.z), MAT.varnish);
  rb.flush(rudder);
}
// where the helmsman's hand goes (hull frame)
export function tillerTip(out) {
  const a = rudder.rotation.y;
  return out.set(TILLER_TIP.z * Math.sin(a), TILLER_TIP.y, TILLER_TIP.z * Math.cos(a)).add(rudder.position);
}

// ── hurricane lantern on a post, starboard quarter ─────────────────
const LANTERN = V(-0.48, 0, -2.62);
{
  const base = sheerY(tAtZ(LANTERN.z)) + 0.02;
  LANTERN.y = base + 0.88;
  bucket.add(cylBetween(V(LANTERN.x, base, LANTERN.z), V(LANTERN.x, LANTERN.y - 0.12, LANTERN.z), 0.022, 0.018, 6), MAT.varnish);
  bucket.add(xform(new THREE.CylinderGeometry(0.06, 0.07, 0.04, 10), LANTERN.x, LANTERN.y - 0.1, LANTERN.z), MAT.iron);   // fount
  bucket.add(xform(new THREE.ConeGeometry(0.075, 0.07, 10), LANTERN.x, LANTERN.y + 0.12, LANTERN.z), MAT.iron);          // hood
  bucket.add(xform(new THREE.TorusGeometry(0.035, 0.006, 4, 10), LANTERN.x, LANTERN.y + 0.19, LANTERN.z), MAT.iron);    // bail
  for (let i = 0; i < 4; i++) {           // wire guard
    const a = i * Math.PI / 2 + Math.PI / 4;
    const x = LANTERN.x + Math.cos(a) * 0.058, z = LANTERN.z + Math.sin(a) * 0.058;
    bucket.add(cylBetween(V(x, LANTERN.y - 0.08, z), V(x, LANTERN.y + 0.09, z), 0.004, 0.004, 4), MAT.iron);
  }
}
const lanternGlass = new THREE.MeshBasicMaterial({ color: 0xffb060, toneMapped: true });
const lanternLight = new THREE.PointLight(0xffaa55, 0, 16, 2);
{
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.15, 12), lanternGlass);
  glass.position.copy(LANTERN);
  lanternLight.position.copy(LANTERN);
  hullGroup.add(glass, lanternLight);
}
const _lantern = new THREE.Color(0xffb060);
export let lanternOn = 0;
export function setLantern(k) {
  lanternOn = k;
  lanternLight.intensity = k * 6;
  lanternGlass.color.copy(_lantern).multiplyScalar(0.25 + k * 5);   // bright enough to bloom at night
  portGlass.emissiveIntensity = k * 1.6;                             // someone's lit the lamp below
}
export function lanternWorld(out) {
  return out.copy(LANTERN).applyMatrix4(hullGroup.matrixWorld);
}

// ── lifebuoy, standing in its bracket on the port quarter ──────────
{
  const tex = canvasTex(256, 32, (g, w, h) => {
    g.fillStyle = '#ece3cf'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c4452e';
    for (let i = 0; i < 4; i++) g.fillRect(i * w / 4, 0, w / 8, h);
  });
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
  const z = -2.74, base = sheerY(tAtZ(z)) + 0.02;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.045, 8, 24), m);
  ring.position.set(0.45, base + 0.22, z);
  hullGroup.add(ring);
  bucket.add(xform(new THREE.BoxGeometry(0.08, 0.06, 0.12), 0.45, base + 0.03, z), MAT.varnish);
}

// ── oars, lashed on the starboard side of the cuddy roof ───────────
// lying along the roof, which rises gently toward the bow
const roofAt = (z) => cuddyRoofY(z - CUDDY_AFT) + 0.03;
const ROOF_TILT = -0.06;
function oar(x, z0, z1, lift) {
  const y = (z) => roofAt(Math.min(z, CUDDY_AFT + 1.5)) + lift;
  bucket.add(cylBetween(V(x, y(z0), z0), V(x, y(z1 - 0.45), z1 - 0.45), 0.022, 0.024, 7), MAT.spar);
  bucket.add(xform(new THREE.BoxGeometry(0.12, 0.012, 0.5), x, y(z1 - 0.22), z1 - 0.22, ROOF_TILT), MAT.spar);
  bucket.add(xform(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 6), x, y(z0 + 0.06), z0 + 0.06, Math.PI / 2 + ROOF_TILT, 0, 0), MAT.varnish);  // grip
  bucket.add(xform(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 7), x, y(z0 + 0.62), z0 + 0.62, Math.PI / 2 + ROOF_TILT, 0, 0), MAT.rope);       // leather
}
{
  oar(-0.24, CUDDY_AFT + 0.02, CUDDY_AFT + 1.87, 0);
  oar(-0.37, CUDDY_AFT + 0.10, CUDDY_AFT + 1.74, 0.005);
  for (const zl of [0.35, 1.2]) bucket.add(xform(new THREE.TorusGeometry(0.11, 0.008, 4, 10, Math.PI), -0.305, roofAt(CUDDY_AFT + zl) - 0.03, CUDDY_AFT + zl), MAT.rope);
}

// ── rope coils ─────────────────────────────────────────────────────
function coil(x, y, z, r, turns = 4, upright = false, yaw = 0) {
  for (let i = 0; i < turns; i++) {
    const rr = r * (1 - i * 0.06);
    const g = new THREE.TorusGeometry(rr, 0.011, 5, 18);
    if (upright) xform(g, x + i * 0.004, y - (r - rr), z, 0, yaw + Math.PI / 2, 0);
    else xform(g, x + i * 0.008, y + i * 0.016, z - i * 0.006, Math.PI / 2, 0, 0);
    bucket.add(g, MAT.rope);
  }
}
{
  const fd = (x, z) => deckPoint(tAtZ(z), x / halfBeam(tAtZ(z))).y + 0.012;
  coil(-0.2, fd(-0.2, 2.15), 2.15, 0.11, 5);              // jib halyard, on the foredeck
  coil(0.1, SOLE_Y + 0.012, -2.0, 0.14, 5);               // mainsheet tail, in the cockpit
  coil(0.1, 1.25, MAST_Z, 0.09, 4, true, 0);              // halyard coil hung on the mast
  bucket.add(xform(new THREE.BoxGeometry(0.03, 0.025, 0.1), 0.065, 1.32, MAST_Z), MAT.varnish);   // mast cleat
}

// ── anchor on the foredeck ─────────────────────────────────────────
{
  const t = tAtZ(2.1);
  const y = deckPoint(t, 0.2 / halfBeam(t)).y + 0.03;
  const x = 0.2, z0 = 1.95, z1 = 2.42;
  bucket.add(cylBetween(V(x, y, z0), V(x, y, z1), 0.014), MAT.iron);                         // shank
  bucket.add(cylBetween(V(x - 0.2, y + 0.015, z1 - 0.03), V(x + 0.2, y + 0.015, z1 - 0.03), 0.011), MAT.iron); // stock
  for (const s of [1, -1]) {                                                                  // arms and flukes
    const tip = V(x + s * 0.16, y, z0 + 0.12);
    bucket.add(cylBetween(V(x, y, z0), tip, 0.013), MAT.iron);
    bucket.add(xform(new THREE.ConeGeometry(0.04, 0.08, 3), tip.x, tip.y, tip.z, -Math.PI / 2, 0, s * 0.6, 1, 1, 0.3), MAT.iron);
  }
  bucket.add(xform(new THREE.TorusGeometry(0.025, 0.006, 4, 10), x, y, z1 + 0.02, Math.PI / 2, 0, 0), MAT.iron);
}

// ── water jar and basket, forward in the cockpit ───────────────────
{
  const prof = [[0.001, 0], [0.06, 0.01], [0.11, 0.09], [0.13, 0.2], [0.11, 0.3], [0.06, 0.36], [0.04, 0.4], [0.055, 0.42], [0.001, 0.42]];
  const jar = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  bucket.add(xform(jar, -0.2, SOLE_Y, CUDDY_AFT - 0.2), MAT.terracotta);
  // handles
  for (const s of [1, -1]) bucket.add(xform(new THREE.TorusGeometry(0.035, 0.008, 4, 8, Math.PI), -0.2 + s * 0.06, SOLE_Y + 0.37, CUDDY_AFT - 0.2, 0, Math.PI / 2, s * -1.2), MAT.terracotta);
  // a rope lashing round its belly
  bucket.add(xform(new THREE.TorusGeometry(0.13, 0.008, 4, 16), -0.2, SOLE_Y + 0.2, CUDDY_AFT - 0.2, Math.PI / 2, 0, 0), MAT.rope);

  const wickerTex = canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#a07a46'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6) {
      for (let x = 0; x < w; x += 8) {
        g.fillStyle = ((x / 8 + y / 6) % 2) ? 'rgba(60,35,10,0.35)' : 'rgba(255,230,180,0.15)';
        g.fillRect(x, y, 8, 6);
      }
    }
  }, true);
  const wm = new THREE.MeshStandardMaterial({ map: wickerTex, roughness: 0.95 });
  const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.2, 14, 1, true), wm);
  basket.position.set(0.12, SOLE_Y + 0.1, CUDDY_AFT - 0.22);
  hullGroup.add(basket);
  bucket.add(xform(new THREE.CircleGeometry(0.12, 14), 0.12, SOLE_Y + 0.005, CUDDY_AFT - 0.22, -Math.PI / 2, 0, 0), MAT.wicker);
  bucket.add(xform(new THREE.TorusGeometry(0.15, 0.012, 4, 16), 0.12, SOLE_Y + 0.2, CUDDY_AFT - 0.22, Math.PI / 2, 0, 0), MAT.wicker);
  bucket.add(xform(new THREE.TorusGeometry(0.12, 0.01, 4, 12, Math.PI), 0.12, SOLE_Y + 0.2, CUDDY_AFT - 0.22, 0, 0, 0), MAT.wicker);  // handle
  // bread and a bottle peeking out
  bucket.add(xform(new THREE.CapsuleGeometry(0.035, 0.12, 3, 8), 0.08, SOLE_Y + 0.2, CUDDY_AFT - 0.22, 0.3, 0, 0.5), MAT.wicker);
  const bottle = new THREE.MeshStandardMaterial({ color: 0x2f5a3c, roughness: 0.2, metalness: 0.1 });
  bucket.add(xform(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8), 0.17, SOLE_Y + 0.2, CUDDY_AFT - 0.2, 0, 0, -0.25), bottle);
  bucket.add(xform(new THREE.CylinderGeometry(0.011, 0.016, 0.08, 6), 0.205, SOLE_Y + 0.33, CUDDY_AFT - 0.2, 0, 0, -0.25), bottle);
}

bucket.flush(hullGroup);
