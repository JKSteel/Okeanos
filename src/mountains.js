// ═══════════════════════════════════════════════════════════════════
//  MOUNTAINS  —  a range on the southern horizon you can never reach
// ═══════════════════════════════════════════════════════════════════
// The range rides with the camera (like the sky dome), so sailing toward it
// changes nothing: it is "at infinity". Built as a polar heightfield around
// the eye, 19–23 km out (inside the 24 km sky dome), with peaks rising to
// ~7.5° above the horizon: about what 20 km summits would look like from
// 150 km off, with their feet below the curve of the sea.
//
// Drawn just after the sky and before everything else, without writing
// depth: the sea (drawn later) covers the bases, and any structure, however
// far, stands in front. Aerial perspective is the sky's own colour in that
// direction, heavier low down, so the snowfields read as very high and far.
import * as THREE from 'three';
import { scene, camera } from './core.js';
import { skyUniforms } from './sky.js';
import { nightFactor } from './palette.js';
import { SKY_GLSL, LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './glsl.js';
import { fixNormals } from './boat/parts.js';

const CENTRE = Math.PI;          // world angle of the range's middle (atan2(x, z)): south
const SPAN = THREE.MathUtils.degToRad(220);
const R0 = 19000, R1 = 23000;    // near and far edge of the heightfield
const PEAK = 3800;               // tallest summit, metres at this distance (~10°)
const BASE = -1400;              // well under the horizon
const NA = 1000, NR = 46;         // grid: around × outward

// ── a small value noise, seeded ───────────────────────────────────
function hash(ix, iy) {
  let h = (ix * 374761393 + iy * 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
// ridged multifractal: sharp crests, each octave weighted by the last
function ridged(x, y) {
  let sum = 0, amp = 0.55, w = 1, f = 1;
  for (let i = 0; i < 7; i++) {
    let n = 1 - Math.abs(vnoise(x * f, y * f) * 2 - 1);
    n *= n * w;
    w = Math.min(1, n * 1.8);
    sum += n * amp;
    f *= 2.03; amp *= 0.5;
  }
  return sum;
}

// smooth, broad noise for the massifs themselves
function broad(x, y) {
  return vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5.2, y * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3 + 9.1) * 0.15;
}

// ── geometry ──────────────────────────────────────────────────────
function buildRange() {
  const pos = new Float32Array((NA + 1) * (NR + 1) * 3);
  const hgt = new Float32Array((NA + 1) * (NR + 1));
  const ss = THREE.MathUtils.smoothstep;
  for (let j = 0; j <= NR; j++) {
    const v = j / NR, r = R0 + (R1 - R0) * v;
    // peaks gather toward the back; the front ranks are lower foothills
    const depth = Math.pow(Math.sin(Math.PI * Math.min(1, v * 1.25)), 0.6) * (0.35 + 0.65 * v);
    for (let i = 0; i <= NA; i++) {
      const u = i / NA, a = CENTRE + (u - 0.5) * SPAN;
      // envelope: tapering at the ends, a great massif left of centre, lesser
      // ones out on the flanks so the range carries round to east and west
      const end = ss(u, 0, 0.07) * ss(1 - u, 0, 0.09);
      const g = (c, w) => Math.exp(-((u - c) ** 2) / w);
      const massif = 0.72 + 0.35 * g(0.42, 0.015) + 0.2 * g(0.68, 0.008) + 0.22 * g(0.14, 0.004) + 0.2 * g(0.87, 0.005);
      // noise in metres along the arc, so features keep their size:
      // broad massifs (~8 km) carrying ridged crests and gullies (~3 km)
      const ax = a * 21000;
      const mass = ss(broad(ax / 8000, r / 8000), 0.2, 0.8);
      const crest = ridged(ax / 3200, r / 3200);
      const k = (j * (NA + 1) + i);
      hgt[k] = end * massif * depth * mass * (0.4 + 0.6 * crest);
      pos[k * 3] = Math.sin(a) * r; pos[k * 3 + 2] = Math.cos(a) * r;
    }
  }
  // scale so the highest summit is PEAK; the power keeps the giants giant
  let hMax = 0;
  for (const h of hgt) hMax = Math.max(hMax, h);
  for (let k = 0; k < hgt.length; k++) {
    hgt[k] = Math.pow(hgt[k] / hMax, 1.1);
    pos[k * 3 + 1] = BASE + (PEAK - BASE) * hgt[k];
  }
  const idx = [];
  for (let j = 0; j < NR; j++) for (let i = 0; i < NA; i++) {
    const a = j * (NA + 1) + i, b = a + 1, c = a + NA + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.BufferAttribute(hgt, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return fixNormals(g);
}

const mat = new THREE.ShaderMaterial({
  depthWrite: false,
  uniforms: Object.assign({ uNight: { value: 0 } }, skyUniforms),
  vertexShader: LOGDEPTH_VERT_PARS + /* glsl */`
    attribute float aH;
    varying vec3 vN, vRel;
    varying float vH;
    void main(){
      vN = normal;                       // no rotation: world = local axes
      vH = aH;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vRel = wp.xyz - cameraPosition;
      gl_Position = projectionMatrix * viewMatrix * wp;
      ${LOGDEPTH_VERT}
    }`,
  fragmentShader: LOGDEPTH_FRAG_PARS + SKY_GLSL + /* glsl */`
    uniform float uNight;
    varying vec3 vN, vRel;
    varying float vH;
    // the sky's colour without the sun's disc (that mustn't show through rock)
    vec3 haze(vec3 dir){
      float t = pow(clamp(dir.y, 0.0, 1.0), 0.52);
      vec3 col = mix(uHorizon, uZenith, t);
      col = mix(uHorizonLow, col, smoothstep(-0.22, 0.06, dir.y));
      return col + uSunColor * pow(max(dot(dir, uSunDir), 0.0), 4.0) * 0.2;
    }
    float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main(){
      vec3 n = normalize(vN);
      vec3 dir = normalize(vRel);
      // snow on the high, gentler ground; bare rock on steep faces
      float speck = h21(floor(vRel.xz / 60.0)) * 0.06;
      float snow = smoothstep(0.5, 0.6, vH + (n.y - 0.6) * 0.3 + speck);
      vec3 albedo = mix(vec3(0.30, 0.29, 0.31), vec3(0.93, 0.95, 1.0), snow);
      // sun (or moon) plus sky light from above
      float sunD = max(dot(n, uSunDir), 0.0);
      vec3 light = uSunColor * sunD * 1.1 + mix(uHorizon, uZenith, 0.5) * (0.35 + 0.25 * n.y);
      // by moonlight the snow is a pale glimmer, not a lit wall
      vec3 col = albedo * light * mix(1.0, 0.3, uNight);
      // aerial perspective: thick at the feet, thinner on the summits
      float k = mix(0.85, 0.36, smoothstep(0.3, 1.0, vH));
      col = mix(col, haze(dir), k);
      gl_FragColor = vec4(col, 1.0);
      ${LOGDEPTH_FRAG}
    }`,
});

export const mountains = new THREE.Mesh(buildRange(), mat);
mountains.frustumCulled = false;
mountains.renderOrder = -1;        // after the sky dome, before everything else
scene.add(mountains);

export function updateMountains() {
  mountains.position.set(camera.position.x, 0, camera.position.z);
  mat.uniforms.uNight.value = nightFactor;
}
