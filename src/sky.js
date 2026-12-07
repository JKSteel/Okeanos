import * as THREE from 'three';
import { PAL, S } from './config.js';
import { scene } from './core.js';
import { NOISE_GLSL, SKY_GLSL, CLOUD_GLSL, CLOUD_SCALE, CLOUD_PERIOD, LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './glsl.js';

// ── time of day ───────────────────────────────────────────────────
// S.time (hours) puts the sun on a simple arc: rising at 6:00, highest at
// noon, setting at 18:00, crossing the sky east to west. Below the horizon
// the light swaps to the moon, opposite the sun — so every shader that
// lights by uSunDir is moonlit at night with no extra work, and the sky's
// sun disc becomes the moon.
export const MAX_ELEV = 62;
export const sun = { elev: 40, azim: 0, lightFade: 1, isMoon: false };
export const sunDir = new THREE.Vector3();        // the light: sun by day, moon by night
export const trueSunDir = new THREE.Vector3();    // always the sun (the planet's phase)
function dirFrom(elevDeg, azim, out) {
  const el = THREE.MathUtils.degToRad(elevDeg);
  return out.set(Math.cos(el) * Math.sin(azim), Math.sin(el), Math.cos(el) * Math.cos(azim)).normalize();
}
export function updateSunDir() {
  const h = ((S.time % 24) + 24) % 24;
  sun.elev = MAX_ELEV * Math.sin((h - 6) / 12 * Math.PI);
  // bearing chosen so mid-afternoon lights the opening view from the side
  sun.azim = THREE.MathUtils.degToRad(24 + (h - 15.4) * 15);
  dirFrom(sun.elev, sun.azim, trueSunDir);
  sun.isMoon = sun.elev < 0;
  if (sun.isMoon) dirFrom(-sun.elev * 0.85, sun.azim + Math.PI, sunDir);
  else sunDir.copy(trueSunDir);
  // dim through the hand-over at the horizon, so the swap can't be seen
  sun.lightFade = THREE.MathUtils.smoothstep(Math.abs(sun.elev), 0.5, 5);
}
updateSunDir();

// Shared by every shader that calls skyColor(). Colours are set by palette.js.
export const skyUniforms = {
  uZenith:     { value: new THREE.Color(PAL.zenith) },
  uHorizon:    { value: new THREE.Color(PAL.horizon) },
  uHorizonLow: { value: new THREE.Color(PAL.horizonLow) },
  uSunColor:   { value: new THREE.Color(PAL.sun) },
  uSunDir:     { value: sunDir },
  // aerial perspective (ATMOS_GLSL)
  uFogDensity: { value: 1.4e-4 },
  uFogHeight:  { value: 400 },
  // the cloud deck (CLOUD_GLSL)
  uCloudCover:  { value: 0.41 },
  uCloudOrigin: { value: new THREE.Vector2() },
  // structure shadows (SHADOW_GLSL, filled by sunshadow.js)
  uSunShadow:    { value: null },
  uSunShadowMat: { value: new THREE.Matrix4() },
  uSunShadowOn:  { value: 0 },
  // 1 while reflection.js renders the mirrored view
  uReflectPass:  { value: 0 },
};

// Clouds drift with the wind; the deck coordinate under the eye is that
// drift plus the eye's own position, wrapped to the field's period.
const drift = new THREE.Vector2();
export function updateClouds(dt, eye, windDir) {
  drift.x -= windDir.x * dt * 0.004;
  drift.y -= windDir.y * dt * 0.004;
  const wrap = (a) => ((a % CLOUD_PERIOD) + CLOUD_PERIOD) % CLOUD_PERIOD;
  skyUniforms.uCloudOrigin.value.set(wrap(eye.x * CLOUD_SCALE + drift.x), wrap(eye.z * CLOUD_SCALE + drift.y));
}

// A companion planet, fixed in the sky. Placed so it hangs over the first
// view; its phase follows the sun.
const PLANET_AZ = THREE.MathUtils.degToRad(100), PLANET_EL = THREE.MathUtils.degToRad(17);
const planetDir = new THREE.Vector3(
  Math.cos(PLANET_EL) * Math.sin(PLANET_AZ), Math.sin(PLANET_EL), Math.cos(PLANET_EL) * Math.cos(PLANET_AZ));

// ── sky dome ──────────────────────────────────────────────────────
export const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: Object.assign({
    uTime:       { value: 0 },
    uWind:       { value: new THREE.Vector2(1, 0) },
    uCloudLit:   { value: new THREE.Color(PAL.cloudLit) },
    uCloudDark:  { value: new THREE.Color(PAL.cloudDark) },
    uPlanetDir:  { value: planetDir },
    uTrueSun:    { value: trueSunDir },   // the planet's phase follows the real sun, even at night
    uNight:      { value: 0 },
    uPlanetR:    { value: THREE.MathUtils.degToRad(13) },
    uPlanetA:    { value: new THREE.Color(0xc9d6e6) },
    uPlanetB:    { value: new THREE.Color(0x8f9fc4) },
  }, skyUniforms),
  vertexShader: LOGDEPTH_VERT_PARS + /* glsl */`
    varying vec3 vDir;
    void main(){
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      ${LOGDEPTH_VERT}
    }
  `,
  fragmentShader: LOGDEPTH_FRAG_PARS + NOISE_GLSL + SKY_GLSL + CLOUD_GLSL + /* glsl */`
    uniform float uTime, uPlanetR;
    uniform vec2  uWind;
    uniform vec3  uCloudLit, uCloudDark, uPlanetDir, uPlanetA, uPlanetB, uTrueSun;
    uniform float uNight;

    // stars: a hashed grid on the sky sphere, twinkling, gone by day
    vec3 stars(vec3 dir){
      if (uNight < 0.01 || dir.y < 0.0) return vec3(0.0);
      vec3 p = dir * 260.0;
      vec3 c = floor(p);
      float h = hash21(c.xy + c.z * 37.0);
      if (h < 0.9965) return vec3(0.0);
      vec3 f = fract(p) - 0.5;
      float d = length(f);
      float b = (h - 0.9965) / 0.0035;
      float tw = 0.75 + 0.25 * sin(uTime * (2.0 + b * 3.0) + h * 300.0);
      vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), fract(h * 997.0));
      return tint * smoothstep(0.35, 0.0, d) * (0.4 + 2.0 * b * b) * tw * uNight * smoothstep(0.0, 0.15, dir.y);
    }
    varying vec3  vDir;

    // ── planet: a lit sphere seen through our own air ──
    vec3 planet(vec3 dir, vec3 col){
      float sr = sin(uPlanetR);
      vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), uPlanetDir));
      vec3 Bt = cross(uPlanetDir, T);
      if (dot(dir, uPlanetDir) < cos(uPlanetR * 1.2)) return col;
      vec2 o = vec2(dot(dir, T), dot(dir, Bt)) / sr;
      float r = length(o);
      float air = smoothstep(-0.02, 0.3, dir.y);         // thick air near the horizon hides it
      if (r < 1.0){
        float w = sqrt(1.0 - r * r);
        vec3 n = normalize(T * o.x + Bt * o.y - uPlanetDir * w);
        float lit = dot(n, uTrueSun);
        // cloud bands around a tilted axis, warped so they swirl
        vec3 ax = normalize(vec3(0.3, 1.0, 0.2));
        float lat = dot(n, ax);
        float lon = atan(dot(n, cross(ax, T)), dot(n, T));
        float band = fbm(vec2(lat * 7.0 + fbm(vec2(lon * 1.5, lat * 4.0)) * 0.6, lat * 2.0 + 11.0));
        vec3 alb = mix(uPlanetB, uPlanetA, smoothstep(0.3, 0.7, band));
        float day = smoothstep(-0.12, 0.3, lit);
        vec3 pc = alb * (0.06 + 1.15 * max(lit, 0.0));
        // the night side lets the sky through, the day side mostly covers it
        float a = mix(0.12, 0.8, day) * air * smoothstep(1.0, 0.985, r);
        col = mix(col, col * 0.55 + pc, a);
        // lit limb of its atmosphere
        col += uPlanetA * pow(1.0 - w, 4.0) * day * 0.6 * air;
      } else {
        // thin halo just past the limb on the lit side
        vec3 n = normalize(T * o.x + Bt * o.y);
        float lit = max(dot(n, uTrueSun), 0.0);
        col += uPlanetA * smoothstep(1.12, 1.0, r) * lit * 0.25 * air;
      }
      return col;
    }

    void main(){
      vec3 dir = normalize(vDir);
      vec3 col = skyColor(dir);
      col += stars(dir);
      col = planet(dir, col);

      if (dir.y > 0.005){
        vec2 cp = cloudCoordDir(dir);
        float f = cloudField(cp);
        float dens = smoothstep(uCloudCover, uCloudCover + 0.14, f);
        if (dens > 0.001){
          // Self-shadowing: step toward the sun across the cloud ceiling.
          // Thicker cloud that way means this point is in its own shade.
          vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.09;
          float f2 = cloudField(cp + toSun);
          float shade = clamp(1.0 - (f2 - f) * 7.0, 0.0, 1.0);
          shade = mix(shade, 1.0, (1.0 - dens) * 0.6);      // thin edges are lit through
          float sd = max(dot(dir, uSunDir), 0.0);
          vec3 cc = mix(uCloudDark, uCloudLit, shade * 0.85 + 0.15);
          cc += uSunColor * pow(sd, 10.0) * (1.0 - dens) * 0.9;   // silver lining
          // fade into the haze at the horizon
          float a = dens * smoothstep(0.005, 0.12, dir.y) * 0.95;
          col = mix(col, cc, a);
        }
      }

      // ── towering cumulus banked along the horizon ──
      if (dir.y > -0.02 && dir.y < 0.17){
        vec2 az = normalize(dir.xz + 1e-5);
        // how tall the bank stands on this bearing: gaps, then big towers
        float tall = smoothstep(0.42, 0.78, fbm(az * 2.6 + 40.0));
        float topH = 0.012 + 0.11 * tall * (0.55 + 0.45 * fbm(az * 8.0 + 11.0));
        // billowing outline
        float puff = fbm(az * 30.0 + vec2(dir.y * 70.0, dir.y * 50.0));
        float edge = topH + (puff - 0.5) * 0.035 * (0.4 + tall);
        float inside = smoothstep(edge, edge - 0.01, dir.y) * step(0.004, topH);
        if (inside > 0.0){
          float hf = clamp(dir.y / max(topH, 1e-3), 0.0, 1.0);
          vec3 cc = mix(uCloudDark, uCloudLit, 0.3 + 0.7 * hf * (0.6 + 0.4 * puff));
          // the side facing the sun is brighter
          float sunward = max(dot(normalize(vec3(az.x, 0.25, az.y)), uSunDir), 0.0);
          cc += uSunColor * pow(sunward, 3.0) * 0.3;
          // they're tens of kilometres off: half lost in the haze
          cc = mix(cc, skyColor(vec3(dir.x, max(dir.y, 0.0), dir.z)), 0.4 + 0.3 * (1.0 - hf));
          col = mix(col, cc, inside);
        }
      }

      gl_FragColor = vec4(col, 1.0);
      ${LOGDEPTH_FRAG}
    }
  `,
});
export const skyDome = new THREE.Mesh(new THREE.SphereGeometry(24000, 48, 28), skyMat);
skyDome.frustumCulled = false;
skyDome.renderOrder = -2;     // first: the mountains (-1) and everything else draw over it
scene.add(skyDome);

// ── lights ────────────────────────────────────────────────────────
export const sunLight = new THREE.DirectionalLight(0xffd6a0, 2.6);
scene.add(sunLight);
export const hemi = new THREE.HemisphereLight(0x9fc9e8, 0x14414f, 1.25);
scene.add(hemi);
export const fillLight = new THREE.DirectionalLight(0xffc9a0, 0.35);
scene.add(fillLight);

export function placeLights() {
  sunLight.position.copy(sunDir).multiplyScalar(120);
  fillLight.position.set(-sunDir.x, 0.4, -sunDir.z).multiplyScalar(80);
}
placeLights();
