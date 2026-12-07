// ═══════════════════════════════════════════════════════════════════
//  WAKE  —  top-down maps the ocean shader samples
// ═══════════════════════════════════════════════════════════════════
// Two maps:
//
// TRAIL (persistent). A 640 m texture fixed to the sea, not the boat: it only
// ever shifts by whole texels as the window follows her, so what's laid down
// stays where it was laid. Each frame keeps last frame's map, fades it, lets
// it spread a little (diffusion, so the trail widens with age), then stamps
// the stern's path since last frame.
//   R  churned foam behind the stern: bright, gone in seconds
//   B  the slick: flattened water that lingers for a minute or more and is
//      what makes a real wake visible from far off
//
// ARMS (redrawn each frame). The Kelvin V from the bow shoulders, rebuilt
// from the recent track. Each point's arms travel outward square to the
// direction she was actually moving there (not her heading), at tan(19.5°)
// of her speed over the ground, which is what opens the V.
import * as THREE from 'three';
import { renderer } from './core.js';
import { oceanUniforms } from './ocean.js';
import { B } from './boat/physics.js';
import { BOAT_LEN, BOAT_BEAM } from './boat/model.js';
import { S } from './config.js';

const KELVIN = Math.tan(THREE.MathUtils.degToRad(19.5));

// ── persistent trail map ──────────────────────────────────────────
const T_RES = 1024;
const T_SIZE = 640;                    // metres
const T_TEXEL = T_SIZE / T_RES;
const FOAM_LIFE = 7, SLICK_LIFE = 80;  // e-folding times, seconds
const FOAM_DIFF = 0.5, SLICK_DIFF = 0.9;   // spreading, m²/s

// 32-bit float: a slow fade (×0.9998 a frame) is below half-float precision.
// Blending into a float32 target needs EXT_float_blend, which three doesn't
// switch on by itself; without it, fall back to half float (the slick then
// fades in coarser steps).
const FLOAT_BLEND = !!renderer.getContext().getExtension('EXT_float_blend');
const trailRT = () => new THREE.WebGLRenderTarget(T_RES, T_RES, {
  type: FLOAT_BLEND ? THREE.FloatType : THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  depthBuffer: false, stencilBuffer: false,
});
let tA = trailRT(), tB = trailRT();
let tCentre = null;                    // snapped world centre of the map, or null before the first frame

const quadGeo = new THREE.PlaneGeometry(2, 2);
const dummyCam = new THREE.Camera();

// fade + spread + shift, read from last frame's map
const stepMat = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  uniforms: {
    uPrev:  { value: null },
    uShift: { value: new THREE.Vector2() },     // uv offset from the map's move
    uFade:  { value: new THREE.Vector3(1, 1, 1) },
    uDiff:  { value: new THREE.Vector3() },     // D·dt / texel², per channel
    uPx:    { value: 1 / T_RES },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D uPrev;
    uniform vec2 uShift;
    uniform vec3 uFade, uDiff;
    uniform float uPx;
    varying vec2 vUv;
    vec3 at(vec2 uv){
      return (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec3(0.0) : texture2D(uPrev, uv).rgb;
    }
    void main(){
      vec2 uv = vUv + uShift;
      vec3 c = at(uv);
      vec3 n = at(uv + vec2(uPx, 0.0)) + at(uv - vec2(uPx, 0.0)) + at(uv + vec2(0.0, uPx)) + at(uv - vec2(0.0, uPx));
      c = (c + uDiff * (n - 4.0 * c)) * uFade;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
const stepScene = new THREE.Scene();
const stepQuad = new THREE.Mesh(quadGeo, stepMat);
stepQuad.frustumCulled = false;
stepScene.add(stepQuad);

// the stern's path since last frame: one quad, MAX-blended in
const stampPos = new Float32Array(4 * 2);
const stampCross = new Float32Array([-1, 1, -1, 1]);
const stampGeo = new THREE.BufferGeometry();
stampGeo.setAttribute('aPos', new THREE.BufferAttribute(stampPos, 2));
stampGeo.setAttribute('aCross', new THREE.BufferAttribute(stampCross, 1));
stampGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
stampGeo.setIndex([0, 1, 3, 0, 3, 2]);
const stampMat = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  uniforms: {
    uCenter: { value: new THREE.Vector2() },
    uHalf:   { value: T_SIZE / 2 },
    uStr:    { value: new THREE.Vector2() },     // foam, slick
  },
  vertexShader: /* glsl */`
    attribute vec2 aPos;
    attribute float aCross;
    uniform vec2 uCenter;
    uniform float uHalf;
    varying float vCross;
    void main(){ vCross = aCross; gl_Position = vec4((aPos - uCenter) / uHalf, 0.0, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec2 uStr;
    varying float vCross;
    void main(){
      float a = abs(vCross);
      // foam in the middle of the churn, the slick a touch wider
      gl_FragColor = vec4(uStr.x * (1.0 - smoothstep(0.45, 1.0, a)), 0.0, uStr.y * (1.0 - smoothstep(0.6, 1.0, a)), 1.0);
    }`,
});
const stampScene = new THREE.Scene();
const stampMesh = new THREE.Mesh(stampGeo, stampMat);
stampMesh.frustumCulled = false;
stampScene.add(stampMesh);

oceanUniforms.uTrailTex.value = tA.texture;
oceanUniforms.uTrailSize.value = T_SIZE;

// ── arms map (redrawn each frame) ─────────────────────────────────
const A_RES = 512;
const A_SIZE = 200;
const A_TEXEL = A_SIZE / A_RES;
const ARM_LIFE = 10;
const EMIT_DT = 0.05;
const MAX_PTS = Math.ceil(ARM_LIFE / EMIT_DT) + 8;

const armRT = new THREE.WebGLRenderTarget(A_RES, A_RES, {
  type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  depthBuffer: false, stencilBuffer: false,
});

const RIBBONS = 2;
const VERTS = RIBBONS * MAX_PTS * 2;
const aPos = new Float32Array(VERTS * 2);
const aCross = new Float32Array(VERTS);
const aStr = new Float32Array(VERTS);
for (let v = 0; v < VERTS; v += 2) { aCross[v] = -1; aCross[v + 1] = 1; }
const armGeo = new THREE.BufferGeometry();
armGeo.setAttribute('aPos', new THREE.BufferAttribute(aPos, 2));
armGeo.setAttribute('aCross', new THREE.BufferAttribute(aCross, 1));
armGeo.setAttribute('aStr', new THREE.BufferAttribute(aStr, 1));
armGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(VERTS * 3), 3));
{
  const idx = [];
  for (let r = 0; r < RIBBONS; r++) {
    for (let i = 0; i < MAX_PTS - 1; i++) {
      const a = (r * MAX_PTS + i) * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  armGeo.setIndex(idx);
}
const armMat = new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  uniforms: {
    uCenter: { value: new THREE.Vector2() },
    uHalf:   { value: A_SIZE / 2 },
  },
  vertexShader: /* glsl */`
    attribute vec2 aPos;
    attribute float aCross, aStr;
    uniform vec2 uCenter;
    uniform float uHalf;
    varying float vCross, vStr;
    void main(){
      vCross = aCross; vStr = aStr;
      gl_Position = vec4((aPos - uCenter) / uHalf, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */`
    varying float vCross, vStr;
    void main(){
      float v = vStr * (1.0 - smoothstep(0.35, 1.0, abs(vCross)));
      gl_FragColor = vec4(0.0, v, 0.0, 1.0);
    }`,
});
const armScene = new THREE.Scene();
const armMesh = new THREE.Mesh(armGeo, armMat);
armMesh.frustumCulled = false;
armScene.add(armMesh);

oceanUniforms.uWakeTex.value = armRT.texture;
oceanUniforms.uWakeSize.value = A_SIZE;

// ── track history (for the arms) ──────────────────────────────────
// Bow shoulder centre, ground speed and age. The direction of travel at
// each point comes from its neighbours, so arms follow the real track.
const hist = [];
let emitAcc = 0;
let spdSmooth = 0;                     // m/s over the ground, eased over ~2 s
let lastStern = null;

const fade = (age, life, p) => Math.pow(Math.max(0, 1 - age / life), p);
const bowOff = BOAT_LEN * 0.28, sternOff = BOAT_LEN * 0.5 - 0.25;

function writeArms() {
  const n = hist.length;
  const sideHalf = BOAT_BEAM * 0.42;
  for (let r = 0; r < RIBBONS; r++) {
    const side = r === 0 ? -1 : 1;
    const base = r * MAX_PTS * 2;
    // spine points: each pushed out square to the travel there
    const spine = [];
    for (let i = 0; i < n; i++) {
      const a = hist[Math.max(0, i - 1)], b = hist[Math.min(n - 1, i + 1)];
      let tx = b.x - a.x, tz = b.z - a.z;
      const tl = Math.hypot(tx, tz);
      // starboard of the travel direction; fall back to the heading if still
      const rx = tl > 1e-3 ? -tz / tl : hist[i].rx, rz = tl > 1e-3 ? tx / tl : hist[i].rz;
      const p = hist[i], out = sideHalf + KELVIN * p.spd * p.age;
      spine.push([p.x + side * rx * out, p.z + side * rz * out]);
    }
    for (let i = 0; i < MAX_PTS; i++) {
      const v = base + i * 2;
      if (i >= n || n < 2) {
        // Unused: collapse onto the last live point. (Left at the world
        // origin, the strip's last quad stretched from the boat to (0, 0):
        // a streak pointing at a fixed spot, wherever she'd been.)
        const e = n >= 2 ? (base + (n - 1) * 2) * 2 : -1;
        const ex = e >= 0 ? aPos[e] : 0, ez = e >= 0 ? aPos[e + 1] : 0;
        aStr[v] = aStr[v + 1] = 0;
        aPos[v * 2] = aPos[v * 2 + 2] = ex; aPos[v * 2 + 1] = aPos[v * 2 + 3] = ez;
        continue;
      }
      const a = spine[Math.max(0, i - 1)], b = spine[Math.min(n - 1, i + 1)];
      const tx = b[0] - a[0], tz = b[1] - a[1], tl = Math.hypot(tx, tz) || 1;
      const nx = -tz / tl, nz = tx / tl;
      const p = hist[i], h = 0.3 + p.age * 0.14;
      const [px, pz] = spine[i];
      aPos[v * 2]     = px - nx * h; aPos[v * 2 + 1] = pz - nz * h;
      aPos[v * 2 + 2] = px + nx * h; aPos[v * 2 + 3] = pz + nz * h;
      aStr[v] = aStr[v + 1] = p.arm * fade(p.age, ARM_LIFE, 1.5);
    }
  }
  armGeo.attributes.aPos.needsUpdate = true;
  armGeo.attributes.aStr.needsUpdate = true;
}

// ── per frame ─────────────────────────────────────────────────────
export function updateWake(dt) {
  const fx = Math.sin(B.heading), fz = Math.cos(B.heading);
  const ground = Math.max(0, B.speed) * S.boatSpeed;
  spdSmooth += (ground - spdSmooth) * (1 - Math.exp(-dt / 2));
  // strength by speed through the water, eased so it fades rather than pops
  const thru = spdSmooth / Math.max(S.boatSpeed, 1e-3);

  // arms: track history
  for (const p of hist) p.age += dt;
  while (hist.length && hist[0].age > ARM_LIFE) hist.shift();
  emitAcc += dt;
  if (emitAcc >= EMIT_DT) {
    emitAcc = 0;
    const bx = B.x + fx * bowOff, bz = B.z + fz * bowOff;
    const last = hist[hist.length - 1];
    if (B.speed > 0.2 && (!last || Math.hypot(bx - last.x, bz - last.z) > 0.05)) {
      hist.push({ x: bx, z: bz, rx: -fz, rz: fx, spd: ground, age: 0,
        arm: THREE.MathUtils.clamp((thru - 0.8) / 4.0, 0, 0.9) });
      if (hist.length > MAX_PTS) hist.shift();
    }
  }
  writeArms();

  const keepTarget = renderer.getRenderTarget();
  const keepColor = renderer.getClearColor(new THREE.Color());
  const keepAlpha = renderer.getClearAlpha();
  const keepAuto = renderer.autoClear;
  renderer.setClearColor(0x000000, 0);

  // arms window: centred on the boat, snapped so the foam doesn't shimmer
  const acx = Math.round(B.x / A_TEXEL) * A_TEXEL, acz = Math.round(B.z / A_TEXEL) * A_TEXEL;
  armMat.uniforms.uCenter.value.set(acx, acz);
  oceanUniforms.uWakeCenter.value.set(acx, acz);
  renderer.autoClear = true;
  renderer.setRenderTarget(armRT);
  renderer.render(armScene, dummyCam);

  // trail: move the window by whole texels, fade/spread, then stamp
  const ncx = Math.round(B.x / T_TEXEL) * T_TEXEL, ncz = Math.round(B.z / T_TEXEL) * T_TEXEL;
  if (!tCentre || Math.abs(ncx - tCentre.x) > T_SIZE / 2 || Math.abs(ncz - tCentre.y) > T_SIZE / 2) {
    // first frame, or a jump: start clean
    tCentre = new THREE.Vector2(ncx, ncz);
    for (const t of [tA, tB]) { renderer.setRenderTarget(t); renderer.clear(true, false, false); }
    lastStern = null;
  }
  const su = stepMat.uniforms;
  su.uPrev.value = tA.texture;
  su.uShift.value.set((ncx - tCentre.x) / T_SIZE, (ncz - tCentre.y) / T_SIZE);
  su.uFade.value.set(Math.exp(-dt / FOAM_LIFE), 1, Math.exp(-dt / SLICK_LIFE));
  const k = dt / (T_TEXEL * T_TEXEL);
  su.uDiff.value.set(Math.min(0.24, FOAM_DIFF * k), 0, Math.min(0.24, SLICK_DIFF * k));
  tCentre.set(ncx, ncz);
  renderer.setRenderTarget(tB);
  renderer.render(stepScene, dummyCam);

  // stamp the stern's path since last frame, a little longer at both ends
  // so successive quads overlap at the joints
  const sx = B.x - fx * sternOff, sz = B.z - fz * sternOff;
  if (lastStern && thru > 0.2) {
    let dx = sx - lastStern[0], dz = sz - lastStern[1];
    const len = Math.hypot(dx, dz);
    if (len > 1e-3 && len < 40) {
      dx /= len; dz /= len;
      const w = BOAT_BEAM * 0.75, ext = w * 0.5;
      const ax = lastStern[0] - dx * ext, az = lastStern[1] - dz * ext;
      const bx = sx + dx * ext, bz = sz + dz * ext;
      const nx = -dz * w, nz = dx * w;
      stampPos.set([ax - nx, az - nz, ax + nx, az + nz, bx - nx, bz - nz, bx + nx, bz + nz]);
      stampGeo.attributes.aPos.needsUpdate = true;
      stampMat.uniforms.uCenter.value.copy(tCentre);
      stampMat.uniforms.uStr.value.set(
        THREE.MathUtils.clamp((thru - 0.3) / 3.5, 0, 1),
        THREE.MathUtils.clamp((thru - 0.2) / 2.5, 0, 1) * 0.85);
      renderer.autoClear = false;
      renderer.render(stampScene, dummyCam);
    }
  }
  lastStern = [sx, sz];
  [tA, tB] = [tB, tA];
  oceanUniforms.uTrailTex.value = tA.texture;
  oceanUniforms.uTrailCenter.value.copy(tCentre);

  renderer.setRenderTarget(keepTarget);
  renderer.setClearColor(keepColor, keepAlpha);
  renderer.autoClear = keepAuto;
}

