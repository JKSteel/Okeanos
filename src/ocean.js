import * as THREE from 'three';
import { PAL } from './config.js';
import { scene } from './core.js';
import { NOISE_GLSL, SKY_GLSL, ATMOS_GLSL, CLOUD_GLSL, SHADOW_GLSL, LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './glsl.js';
import { skyUniforms } from './sky.js';
import { NW, SWELL_Q, waveUniform, wavePhase } from './waves.js';
import { cascades } from './sea/gpu.js';
import { N as FFT_N } from './sea/spectrum.js';

// Radial grid with exponential ring spacing: dense underfoot, vast at
// the horizon, constant screen-space triangle size in between.
function makeOceanGeometry(rings, sectors, rInner, rOuter) {
  const verts = [];
  const idx = [];
  verts.push(0, 0, 0);                       // centre vertex
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1);
    const r = rInner * Math.pow(rOuter / rInner, t);
    for (let j = 0; j < sectors; j++) {
      const a = (j / sectors) * Math.PI * 2;
      verts.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }
  // Wind every triangle counter-clockwise seen from ABOVE, so the surface
  // faces the sky. Wound the other way, back-face culling makes the whole
  // ocean invisible from a camera above the water.
  for (let j = 0; j < sectors; j++) {
    idx.push(0, 1 + ((j + 1) % sectors), 1 + j);
  }
  for (let i = 0; i < rings - 1; i++) {
    const a0 = 1 + i * sectors;
    const a1 = 1 + (i + 1) * sectors;
    for (let j = 0; j < sectors; j++) {
      const jn = (j + 1) % sectors;
      idx.push(a0 + j, a1 + jn, a1 + j);
      idx.push(a0 + j, a0 + jn, a1 + jn);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  return g;
}

export const oceanUniforms = Object.assign({
  uTime:      { value: 0 },
  // swell (waves.js)
  uWaveA:     { value: waveUniform },
  uPhase:     { value: wavePhase },
  uSwellQ:    { value: SWELL_Q },
  uSwellScale:{ value: 1 },
  uSeaAmp:    { value: 1 },        // rough crest height of the whole sea, for shading
  // wind sea (sea/gpu.js): per cascade, its tile size and where the eye sits in it
  uFftL:      { value: new THREE.Vector3(...cascades.map((c) => c.L)) },
  uFftOff:    { value: cascades.map(() => new THREE.Vector2()) },
  uDisp0:     { value: cascades[0].disp.texture },
  uDisp1:     { value: cascades[1].disp.texture },
  uDisp2:     { value: cascades[2].disp.texture },
  uSlope0:    { value: cascades[0].slope.texture },
  uSlope1:    { value: cascades[1].slope.texture },
  uSlope2:    { value: cascades[2].slope.texture },
  uWhite0:    { value: null },     // whitecap foam, cascades 0 and 1
  uWhite1:    { value: null },
  uEye:       { value: new THREE.Vector3() },
  uDeep:      { value: new THREE.Color(PAL.deep) },
  uShallow:   { value: new THREE.Color(PAL.shallow) },
  uScatter:   { value: new THREE.Color(PAL.scatter) },
  uFoam:      { value: new THREE.Color(PAL.foam) },
  // noise-field centres (see noise.js): foam texture, wake and whitecap lace
  uNC1:       { value: new THREE.Vector2() },
  uNC2:       { value: new THREE.Vector2() },
  // maps written by wake.js: Kelvin arms (G), and the persistent trail (R foam, B slick)
  uWakeTex:   { value: null },
  uWakeCenter:{ value: new THREE.Vector2() },
  uWakeSize:  { value: 200 },
  uTrailTex:   { value: null },
  uTrailCenter:{ value: new THREE.Vector2() },
  uTrailSize:  { value: 640 },
  // shore map written by shore.js
  uShoreTex:   { value: null },
  uShoreCenter:{ value: new THREE.Vector2() },
  uShoreSize:  { value: 8000 },
  uShoreTexN:   { value: null },   // high-res near-field copy
  uShoreCenterN:{ value: new THREE.Vector2() },
  uShoreSizeN:  { value: 1000 },
  uShelf:      { value: new THREE.Color(PAL.shelf) },
  uSand:       { value: new THREE.Color(PAL.sand) },
  uNC3:        { value: new THREE.Vector2() },
  uNC4:        { value: new THREE.Vector2() },
  uDebug:      { value: 0 },      // 1: show shore (R), near (G), foam (B); 2: wake trail (R), slick (G), arms (B)
  // the boat's shadow, projected by boat/shadow.js
  uShTri:      { value: Array.from({ length: 9 }, () => new THREE.Vector2()) },   // three triangles: main ×2, jib
  uShHull:     { value: new THREE.Vector4(0, 0, 0, 0) },
  // planar reflection, rendered by reflection.js
  uRefl:       { value: null },
  uReflMat:    { value: new THREE.Matrix4() },
  uLantern:    { value: new THREE.Vector4() },   // xyz, brightness
}, skyUniforms);

// Noise scales and drifts — the CPU needs them to compute the centres.
export const NOISE_FIELDS = [
  { uniform: 'uNC1', scale: 0.55, vx: 0.05, vz: 0.05 },    // foam, broad
  { uniform: 'uNC2', scale: 1.9,  vx: 0.0,  vz: 0.0 },     // foam lace
  { uniform: 'uNC3', scale: 0.07, vx: 0.0,  vz: 0.0 },     // shoreline
  { uniform: 'uNC4', scale: 0.32, vx: 0.05, vz: 0.03 },    // caustics
];

const oceanMat = new THREE.ShaderMaterial({
  uniforms: oceanUniforms,
  defines: { NW: NW, FFT_N: FFT_N.toFixed(1) },
  // DoubleSide so a wave crest passing over the camera still shows water
  side: THREE.DoubleSide,
  vertexShader: LOGDEPTH_VERT_PARS + /* glsl */`
    uniform float uTime, uSwellQ, uSwellScale;
    uniform vec4  uWaveA[NW];
    uniform float uPhase[NW];
    uniform vec3  uEye;
    uniform sampler2D uShoreTex;
    uniform vec2  uShoreCenter;
    uniform float uShoreSize;
    uniform vec3  uFftL;
    uniform vec2  uFftOff[3];
    uniform sampler2D uDisp0, uDisp1, uDisp2;

    varying vec3  vWorld;
    varying vec2  vRest;      // undisplaced position, relative to the eye
    varying float vDamp;      // wave damping over shallow shelves
    varying float vHeight;
    varying float vDist;

    // A cascade's displacement, from the mip whose texels are about as far
    // apart as the mesh's vertices here: waves the mesh can't hold are
    // filtered out rather than aliased.
    vec3 fftDisp(sampler2D tex, vec2 rel, vec2 off, float L, float spacing){
      float lod = log2(1.5 * spacing * FFT_N / L);
      if (lod > 8.0) return vec3(0.0);
      return textureLod(tex, off + rel / L, max(lod, 0.0)).xyz;
    }

    void main(){
      vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
      vec2 rel = wp.xz - uEye.xz;
      float dist = length(rel);
      // The grid's spacing grows with distance from ITS centre, not the eye:
      // rings sit ~3.6% of their radius apart.
      float gdist = length(position.xz);
      float spacing = max(0.0356 * gdist, 0.025);

      // waves shrink over shallow shelves (shore.js does the same on the CPU)
      vec2 suv = (wp.xz - uShoreCenter) / uShoreSize + 0.5;
      float damp = 1.0;
      if (all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0))))
        damp = 1.0 - 0.75 * textureLod(uShoreTex, suv, 0.0).r;

      // wind sea
      vec3 disp = fftDisp(uDisp0, rel, uFftOff[0], uFftL.x, spacing)
                + fftDisp(uDisp1, rel, uFftOff[1], uFftL.y, spacing)
                + fftDisp(uDisp2, rel, uFftOff[2], uFftL.z, spacing);

      // swell: a wave of length L keeps 5+ vertices per cycle out to ~4.5L;
      // past that its shape is carried on by the per-pixel normals instead
      for (int i = 0; i < NW; i++){
        vec2  d = uWaveA[i].xy;
        float L = uWaveA[i].w;
        float fade = 1.0 - smoothstep(L * 3.0, L * 4.5, gdist);
        float A = uWaveA[i].z * uSwellScale * fade;
        float k = 6.28318530718 / L;
        float phase = k * dot(d, rel) + uPhase[i];
        float S = sin(phase), C = cos(phase);
        disp.x += uSwellQ * A * d.x * C;
        disp.z += uSwellQ * A * d.y * C;
        disp.y += A * S;
      }
      disp *= damp;

      vec3 worldPos = wp + disp;
      vWorld  = worldPos;
      vRest   = rel;
      vDamp   = damp;
      vHeight = disp.y;
      vDist   = dist;

      gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      ${LOGDEPTH_VERT}
    }
  `,
  fragmentShader: LOGDEPTH_FRAG_PARS + NOISE_GLSL + SKY_GLSL + ATMOS_GLSL + CLOUD_GLSL + SHADOW_GLSL + /* glsl */`
    uniform float uTime, uSwellScale, uSeaAmp;
    uniform vec4  uWaveA[NW];
    uniform float uPhase[NW];
    uniform vec3  uFftL;
    uniform vec2  uFftOff[3];
    uniform sampler2D uSlope0, uSlope1, uSlope2, uWhite0, uWhite1;
    uniform vec3  uEye, uDeep, uShallow, uScatter, uFoam;
    uniform vec2  uNC1, uNC2;
    uniform sampler2D uWakeTex;
    uniform vec2  uWakeCenter;
    uniform float uWakeSize;
    uniform sampler2D uTrailTex;
    uniform vec2  uTrailCenter;
    uniform float uTrailSize;
    uniform sampler2D uShoreTex, uShoreTexN;
    uniform vec2  uShoreCenter, uShoreCenterN, uNC3, uNC4;
    uniform float uShoreSize, uShoreSizeN;
    uniform vec3  uShelf, uSand;
    uniform float uDebug;
    uniform vec2  uShTri[9];
    uniform sampler2D uRefl;
    uniform mat4  uReflMat;
    uniform vec4  uLantern;
    uniform vec4  uShHull;

    // signed distance to a triangle (negative inside)
    float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2){
      vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
      vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
      vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
      vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
      vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
      float s = sign(e0.x * e2.y - e0.y * e2.x);
      vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                       vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                       vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
      return -sqrt(d.x) * sign(d.y);
    }

    float boatShadow(vec2 p){
      if (uShHull.w <= 0.0 || length(p - uShHull.xy) > 40.0) return 0.0;
      float sd = min(sdTri(p, uShTri[0], uShTri[1], uShTri[2]),
                 min(sdTri(p, uShTri[3], uShTri[4], uShTri[5]), sdTri(p, uShTri[6], uShTri[7], uShTri[8])));
      float s = 1.0 - smoothstep(-0.05, 0.4, sd);
      vec2 f = vec2(sin(uShHull.z), cos(uShHull.z));
      vec2 d = p - uShHull.xy;
      vec2 l = vec2(dot(d, vec2(f.y, -f.x)) / 0.95, dot(d, f) / uShHull.w);
      return max(s * 0.8, 1.0 - smoothstep(0.75, 1.2, length(l)));
    }

    varying vec3  vWorld;
    varying vec2  vRest;
    varying float vDamp;
    varying float vHeight;
    varying float vDist;

    // Swell slope, per pixel. Each wave fades by how many pixels its cycle
    // spans on screen, so it never sparkles at the horizon.
    vec2 swellSlope(vec2 p, float fp){
      vec2 s = vec2(0.0);
      for (int i = 0; i < NW; i++){
        vec2  d = uWaveA[i].xy;
        float L = uWaveA[i].w;
        float w = 1.0 - smoothstep(0.18, 0.45, fp / L);
        float k = 6.28318530718 / L;
        float A = uWaveA[i].z * uSwellScale * w;
        s += d * (k * A * cos(k * dot(d, p) + uPhase[i]));
      }
      return s;
    }

    void main(){
      vec3 V = normalize(uEye - vWorld);
      vec2 rel = vWorld.xz - uEye.xz;       // small numbers for the noise
      float fp = length(fwidth(vRest));     // metres per pixel, here

      // Wind-sea slope from the three cascades. The mipmaps average away
      // waves smaller than a pixel; what they leave in (s², minus the mean
      // slope squared) is how rough that unseen water is, and it widens the
      // sun's highlight instead of sparkling.
      // ── wake trail: churned foam, and the slick it leaves ──
      // A slick is water whose short waves have been smoothed out: it takes
      // the ripple and chop out of the surface, not the long swell.
      float trail = 0.0, slick = 0.0;
      vec2 tuv = (vWorld.xz - uTrailCenter) / uTrailSize + 0.5;
      if (all(greaterThan(tuv, vec2(0.0))) && all(lessThan(tuv, vec2(1.0)))){
        vec2 te = min(tuv, 1.0 - tuv);
        vec3 tw = texture2D(uTrailTex, tuv).rgb * smoothstep(0.0, 0.06, min(te.x, te.y));
        trail = tw.r; slick = clamp(tw.b, 0.0, 1.0);
      }
      vec4 c0 = texture2D(uSlope0, uFftOff[0] + vRest / uFftL.x);
      vec4 c1 = texture2D(uSlope1, uFftOff[1] + vRest / uFftL.y) * (1.0 - 0.65 * slick);
      vec4 c2 = texture2D(uSlope2, uFftOff[2] + vRest / uFftL.z) * (1.0 - 0.92 * slick);
      vec2 slope = (c0.xy + c1.xy + c2.xy + swellSlope(vRest, fp)) * vDamp;
      float rough = max(c0.z + c0.w - dot(c0.xy, c0.xy), 0.0)
                  + max(c1.z + c1.w - dot(c1.xy, c1.xy), 0.0)
                  + max(c2.z + c2.w - dot(c2.xy, c2.xy), 0.0);
      rough *= vDamp * vDamp * (1.0 - 0.85 * slick);
      vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

      // ── wake foam map ──
      float arm = 0.0;
      vec2 armGrad = vec2(0.0);
      vec2 wuv = (vWorld.xz - uWakeCenter) / uWakeSize + 0.5;
      if (all(greaterThan(wuv, vec2(0.0))) && all(lessThan(wuv, vec2(1.0)))){
        vec2 edge = min(wuv, 1.0 - wuv);
        float ef = smoothstep(0.0, 0.08, min(edge.x, edge.y));
        arm = texture2D(uWakeTex, wuv).g * ef;
        // slope of the arm ridge, so it catches the light like a real swell
        float px = 1.5 / uWakeSize;
        armGrad = vec2(texture2D(uWakeTex, wuv + vec2(px, 0.0)).g - texture2D(uWakeTex, wuv - vec2(px, 0.0)).g,
                       texture2D(uWakeTex, wuv + vec2(0.0, px)).g - texture2D(uWakeTex, wuv - vec2(0.0, px)).g) * ef;
      }
      N = normalize(N - vec3(armGrad.x, 0.0, armGrad.y) * 0.4);

      // ── shallows ──
      float shore = 0.0, near = 0.0;
      vec2 suv = (vWorld.xz - uShoreCenter) / uShoreSize + 0.5;
      if (all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0)))){
        vec2 se = min(suv, 1.0 - suv);
        vec2 sh = texture2D(uShoreTex, suv).rg * smoothstep(0.0, 0.05, min(se.x, se.y));
        // near the boat, the 1 m/texel map takes over
        vec2 nuv = (vWorld.xz - uShoreCenterN) / uShoreSizeN + 0.5;
        if (all(greaterThan(nuv, vec2(0.0))) && all(lessThan(nuv, vec2(1.0)))){
          vec2 ne = min(nuv, 1.0 - nuv);
          sh = mix(sh, texture2D(uShoreTexN, nuv).rg, smoothstep(0.0, 0.1, min(ne.x, ne.y)));
        }
        shore = sh.r; near = sh.g;
      }
      // ragged, not ruled: the shelf edge wanders
      float sn = shore > 0.001 ? fbm(rel * 0.07 + uNC3) : 0.5;
      shore = clamp(shore + (sn - 0.5) * 0.35 * shore * (1.0 - shore) * 4.0, 0.0, 1.0);
      // calmer, glassier water over the shelf
      N = normalize(mix(N, vec3(0.0, 1.0, 0.0), shore * 0.35));

      float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
      fres = mix(0.022, 1.0, fres) * (1.0 - shore * 0.35);

      vec3 R = reflect(-V, N);
      R.y = abs(R.y) * 0.92 + 0.015;
      vec3 sky = skyColor(normalize(R));
      // structures mirrored in the water, rippled by the surface normal
      vec4 rc = uReflMat * vec4(vWorld, 1.0);
      vec4 refl = texture2D(uRefl, rc.xy / rc.w + N.xz * 0.05);
      sky = mix(sky, refl.rgb, refl.a * 0.9);

      // Body colour: crests catch light, troughs go deep.
      float lift = clamp(vHeight / (uSeaAmp * 1.7) * 0.5 + 0.5, 0.0, 1.0);
      vec3 water = mix(uDeep, uShallow, pow(lift, 1.7));
      // churned water behind the stern is full of bubbles: paler, greener
      // churned water is lighter (bubbles); the slick keeps a faint trace of it
      water = mix(water, uScatter * 0.6, clamp(trail * 0.35 + slick * 0.3, 0.0, 0.5));

      // Light for things that aren't the water's own colour (the shelf, foam):
      // sky ambient plus sun. White by day, dim by moonlight.
      float lit = clamp(dot(uHorizon, vec3(0.3, 0.5, 0.2)) * 1.6
                      + max(uSunDir.y, 0.0) * dot(uSunColor, vec3(0.3, 0.5, 0.2)) * 0.7, 0.05, 1.0);

      // Over the shelf: turquoise, then sand showing through. A tint, lit, and
      // still shaded by the waves (crests paler), not a flat coat of paint.
      vec3 shelf = mix(uShelf, uSand * 0.75, smoothstep(0.85, 1.0, shore) * 0.4);
      shelf *= lit * lit * (0.78 + 0.44 * lift);    // a bright floor seen through water: darkens faster than foam
      water = mix(water, shelf, smoothstep(0.0, 0.7, shore) * 0.85);

      // the boat's shadow: no glints, a darker body
      float bsh = boatShadow(vWorld.xz);
      water *= 1.0 - 0.45 * bsh;
      // drifting cloud shadow: no sun on the water there
      float csh = cloudShadow(vWorld, uEye) * (1.0 - smoothstep(6000.0, 14000.0, vDist));
      water *= 1.0 - 0.38 * csh;
      // structures' shadows on the water
      float ssh = sunShadow(vWorld + vec3(0.0, 0.5, 0.0));
      water *= 1.0 - 0.38 * ssh;
      bsh = max(bsh, max(csh * 0.85, ssh * 0.9));

      // Caustics: sunlight focused by the ripples, dancing on the sand
      if (shore > 0.15 && vDist < 900.0){
        vec2 cq = rel * 0.32 + uNC4;
        float c1 = fbm3(cq + vec2(uTime * 0.11, uTime * 0.07));
        float c2 = fbm3(cq * 1.37 - vec2(uTime * 0.09, -uTime * 0.12) + 9.0);
        float cau = pow(clamp(1.0 - abs(c1 - c2) * 5.0, 0.0, 1.0), 5.0);
        float fade = smoothstep(0.15, 0.6, shore) * (1.0 - smoothstep(300.0, 900.0, vDist));
        water += uSunColor * cau * 0.22 * fade * (1.0 - bsh) * max(uSunDir.y, 0.0);
      }

      // Sun bleeding through the back of a wave.
      float through = pow(max(dot(V, -uSunDir), 0.0), 3.0);
      water += uScatter * through * pow(lift, 2.0) * 0.55;

      vec3 col = mix(water, sky * (1.0 - 0.3 * bsh), fres);

      // Specular: a tight sun spike plus a broad sheen, each as a Blinn-Phong
      // lobe (exponent e ~ mean-square slope m²) widened by the unseen
      // roughness and scaled to keep its energy — far off, the spike becomes
      // the long glitter path rather than a sharp dot that fizzes.
      vec3 H = normalize(V + uSunDir);
      float ndh = max(dot(N, H), 0.0);
      float e1 = 2.0 / (0.0022 + rough) - 2.0;
      float e2 = 2.0 / (0.032 + rough) - 2.0;
      col += uSunColor * (pow(ndh, e1) * 5.5 * (e1 + 2.0) / 902.0
                        + pow(ndh, e2) * 0.22 * (e2 + 2.0) / 62.0) * (1.0 - bsh);

      // Whitecaps: laid down where the wind sea's crests fold over, fading
      // over a few seconds; broken into lace by noise up close. Far off the
      // mips turn them into a faint, even sheen of coverage.
      float wc = clamp((texture2D(uWhite0, uFftOff[0] + vRest / uFftL.x).r
                      + texture2D(uWhite1, uFftOff[1] + vRest / uFftL.y).r) * vDamp * (1.0 - 0.6 * slick), 0.0, 1.0);
      float foam = 0.0;
      // lace noise shared by whitecaps, wake and wall foam
      float foamLace = clamp((fbm(rel * 1.9 + uNC2) - 0.22) / 0.56, 0.0, 1.0);
      if (wc > 0.002){
        float lace = 1.0 - smoothstep(120.0, 400.0, vDist);
        float wn = foamLace;
        float laced = smoothstep(1.05 - wc * 0.9, 1.3 - wc * 0.9, wn + 0.1) * min(wc * 1.6, 1.0);
        foam = mix(wc * 0.55, laced, lace) * (0.6 + 0.4 * fbm(rel * 0.55 + uNC1));
      }
      // Wake foam: coverage from the map, broken up by noise so it reads as
      // bubbles and lace rather than paint.
      if (trail + arm > 0.002){
        float wn = foamLace;
        float tf = smoothstep(1.1 - trail * 0.8, 1.35 - trail * 0.8, wn + 0.1) * min(trail * 1.4, 1.0);
        float af = smoothstep(1.0 - arm, 1.2 - arm, wn) * min(arm * 1.4, 1.0);
        foam = max(foam, max(tf, af * 0.8));
      }
      // Foam at the walls (near: 1 at the footprint, 0 at 40 m out). Crests
      // break as they run onto the shelf, plus a slow surge rolling in; both
      // drawn with the same lace as the whitecaps and the wake.
      if (near > 0.4){
        float band = smoothstep(0.45, 0.9, near);
        float crest = smoothstep(0.5, 0.85, lift);
        float surge = smoothstep(0.55, 1.0, sin(near * 9.0 - uTime * 0.9 + sn * 7.0) * 0.5 + 0.5);
        float cover = band * (0.25 + 0.75 * max(crest, surge * 0.7));
        cover = max(cover, smoothstep(0.95, 0.995, near + (sn - 0.5) * 0.03));   // the contact line
        float wn = foamLace;
        float laced = smoothstep(1.05 - cover * 0.9, 1.3 - cover * 0.9, wn + 0.1) * min(cover * 1.6, 1.0);
        foam = max(foam, laced * 0.85);
      }
      col = mix(col, uFoam * lit * sqrt(lit), clamp(foam, 0.0, 1.0) * 0.85);   // greyer by moonlight

      // the boat's lantern: a warm pool on the water, and its glint
      if (uLantern.w > 0.001){
        vec3 Lv = uLantern.xyz - vWorld;
        float ld = length(Lv);
        vec3 L = Lv / ld;
        float pool = uLantern.w / (1.0 + ld * ld * 0.12);
        float glint = pow(max(dot(N, normalize(V + L)), 0.0), 120.0) * uLantern.w * 3.0 / (1.0 + ld * 0.15);
        col += vec3(1.0, 0.62, 0.28) * (pool * 0.1 * (0.3 + 0.7 * max(dot(N, L), 0.0)) + glint * 0.35);
      }

      // Aerial perspective, shared with the landmarks so they sit in the
      // same air. By the mesh edge (30 km) it has fully become the sky.
      col = atmosphere(col, vWorld, uEye, 0.0);
      if (uDebug > 0.5) col = vec3(shore, near, clamp(foam, 0.0, 1.0));
      if (uDebug > 1.5) col = vec3(trail, slick, arm);

      gl_FragColor = vec4(col, 1.0);
      ${LOGDEPTH_FRAG}
    }
  `,
});

export const ocean = new THREE.Mesh(makeOceanGeometry(300, 400, 0.7, 30000), oceanMat);
// after everything opaque, so the boat's depth-only cockpit lid (renderOrder 1) can hide water inside the hull
ocean.renderOrder = 2;
ocean.frustumCulled = false;
scene.add(ocean);
