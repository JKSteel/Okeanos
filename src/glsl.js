// Shared GLSL chunks, prepended to the shaders that need them.

// ── noise ─────────────────────────────────────────────────────────
// Integer hash on wrapped cell indices. The old float hash multiplied world
// coordinates by ~456, which in float32 quantises to garbage within a few
// hundred metres of the origin (and much sooner under ANGLE/D3D, which
// reassociates the maths and makes neighbouring cells disagree — the blocky
// rectangles on the water).
//
// fbm() is exactly periodic with period NOISE_PERIOD in its input, so callers
// can feed it small, camera-relative coordinates offset by a CPU-computed
// centre (see noiseCentre() in noise.js) and get a seamless, precision-proof
// field however far the boat sails.
export const NOISE_PERIOD = 256;

export const NOISE_GLSL = /* glsl */`
  float hash21(vec2 c){
    uvec2 q = uvec2(ivec2(c)) * uvec2(1597334673u, 3812015801u);
    uint n = (q.x ^ q.y) * 1597334673u;
    return float(n) * 2.3283064365386963e-10;
  }
  float vnoise(vec2 p, float per){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    vec2 i0 = mod(i, per), i1 = mod(i + 1.0, per);
    float a = hash21(i0);
    float b = hash21(vec2(i1.x, i0.y));
    float c = hash21(vec2(i0.x, i1.y));
    float d = hash21(i1);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p){
    float v = 0.0, a = 0.5, per = ${NOISE_PERIOD.toFixed(1)};
    for (int i = 0; i < 5; i++){
      v += a * vnoise(p, per);
      // exact x2 keeps each octave periodic; the offset breaks lattice alignment
      p = p * 2.0 + vec2(17.0, 31.0);
      per *= 2.0;
      a *= 0.5;
    }
    return v;
  }

  float fbm3(vec2 p){
    float v = 0.0, a = 0.5, per = ${NOISE_PERIOD.toFixed(1)};
    for (int i = 0; i < 3; i++){
      v += a * vnoise(p, per);
      p = p * 2.0 + vec2(17.0, 31.0);
      per *= 2.0;
      a *= 0.5;
    }
    return v / 0.875;          // same range as fbm()
  }

  // Value noise and fbm with analytic derivatives: returns (value, d/dx, d/dy).
  // One evaluation instead of three finite-difference taps, and exact, so the
  // ripple normals don't alias. fp is the pixel footprint in noise units:
  // octaves finer than a pixel are faded out rather than left to sparkle.
  vec3 vnoised(vec2 p, float per){
    vec2 i = floor(p), f = fract(p);
    vec2 u  = f * f * (3.0 - 2.0 * f);
    vec2 du = 6.0 * f * (1.0 - f);
    vec2 i0 = mod(i, per), i1 = mod(i + 1.0, per);
    float a = hash21(i0);
    float b = hash21(vec2(i1.x, i0.y));
    float c = hash21(vec2(i0.x, i1.y));
    float d = hash21(i1);
    float k = a - b - c + d;
    return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y,
                du * vec2(b - a + k * u.y, c - a + k * u.x));
  }
  vec3 fbmd(vec2 p, float fp){
    vec3 v = vec3(0.0);
    float a = 0.5, per = ${NOISE_PERIOD.toFixed(1)}, freq = 1.0;
    for (int i = 0; i < 5; i++){
      float w = 1.0 - smoothstep(0.3, 0.7, fp * freq);
      vec3 n = vnoised(p, per);
      v += a * w * vec3(n.x, n.yz * freq);
      p = p * 2.0 + vec2(17.0, 31.0);
      per *= 2.0; freq *= 2.0;
      a *= 0.5;
    }
    return v;
  }
`;

// ── sky gradient ──────────────────────────────────────────────────
export const SKY_GLSL = /* glsl */`
  uniform vec3 uZenith, uHorizon, uHorizonLow, uSunColor, uSunDir;

  vec3 skyColor(vec3 dir){
    float h = dir.y;
    float t = pow(clamp(h, 0.0, 1.0), 0.52);
    vec3 col = mix(uHorizon, uZenith, t);
    col = mix(uHorizonLow, col, smoothstep(-0.22, 0.06, h));

    float sd = max(dot(dir, uSunDir), 0.0);
    // wide atmospheric bloom around the sun, then the disc itself
    col += uSunColor * pow(sd, 4.0)  * 0.20;
    col += uSunColor * pow(sd, 42.0) * 0.42;
    col += uSunColor * pow(sd, 1600.0) * 6.0;
    return col;
  }
`;

// ── logarithmic depth ─────────────────────────────────────────────
// The renderer runs with a log depth buffer so 0.25 m and 30 km can share it.
// Built-in materials handle that themselves; every ShaderMaterial needs these.
export const LOGDEPTH_VERT_PARS = '#include <common>\n#include <logdepthbuf_pars_vertex>\n';
export const LOGDEPTH_VERT = '#include <logdepthbuf_vertex>\n';
export const LOGDEPTH_FRAG_PARS = '#include <logdepthbuf_pars_fragment>\n';
export const LOGDEPTH_FRAG = '#include <logdepthbuf_fragment>\n';

// ── aerial perspective ────────────────────────────────────────────
// Exponential haze whose density falls off with height, integrated
// analytically along the view ray, tinted by the sky in that direction.
// Shared by the ocean and every landmark so they all recede together.
// Needs SKY_GLSL included first.
export const ATMOS_GLSL = /* glsl */`
  uniform float uFogDensity, uFogHeight;
  float hazeAmount(vec3 wp, vec3 eye){
    float dist = length(wp - eye);
    float y0 = max(eye.y, 0.0), y1 = max(wp.y, 0.0);
    float e0 = exp(-y0 / uFogHeight), e1 = exp(-y1 / uFogHeight);
    float dy = y1 - y0;
    float avg = abs(dy) > 0.5 ? uFogHeight * (e0 - e1) / dy : e0;
    return 1.0 - exp(-dist * uFogDensity * avg);
  }
  vec3 hazeColor(vec3 wp, vec3 eye){
    vec3 dir = normalize(wp - eye);
    return skyColor(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.5 + 0.015, dir.z)));
  }
  vec3 atmosphere(vec3 col, vec3 wp, vec3 eye, float punch){
    float f = hazeAmount(wp, eye) * (1.0 - punch);
    return mix(col, hazeColor(wp, eye), f);
  }
`;

// ── clouds ────────────────────────────────────────────────────────
// One cloud deck at CLOUD_H metres, anchored to the world, shared by the
// sky (looking up at it) and every surface (its shadow, found by following
// the sun up to the deck). Needs NOISE_GLSL. uCloudOrigin is the eye's
// position on the deck plus wind drift, wrapped on the CPU (sky.js) —
// the field is periodic in 512, so the wrap is seamless.
export const CLOUD_H = 2000;
export const CLOUD_SCALE = 1.0 / CLOUD_H;   // ~2 km clouds
export const CLOUD_PERIOD = 512;
export const CLOUD_GLSL = /* glsl */`
  uniform float uCloudCover;
  uniform vec2  uCloudOrigin;
  const float CLOUD_H = ${CLOUD_H.toFixed(1)};
  const float CLOUD_SCALE = ${CLOUD_SCALE.toExponential(6)};

  float cloudField(vec2 p){
    vec2 q = p + vec2(fbm(p * 0.5), fbm(p * 0.5 + 5.0)) * 1.4;
    return fbm(q);
  }
  // cheaper, for shadows: same shapes, fewer octaves
  float cloudFieldLite(vec2 p){
    vec2 q = p + vec2(fbm3(p * 0.5), fbm3(p * 0.5 + 5.0)) * 1.4;
    return fbm3(q);
  }
  // cloud-deck coordinate straight up a given direction from the eye
  vec2 cloudCoordDir(vec3 dir){
    return dir.xz / (dir.y + 0.06) * (CLOUD_H * CLOUD_SCALE) + uCloudOrigin;
  }
  // 0 = in sun, 1 = under thick cloud
  float cloudShadow(vec3 wp, vec3 eye){
    float k = (CLOUD_H - wp.y) / max(uSunDir.y, 0.08);
    vec2 hit = wp.xz + uSunDir.xz * k;
    vec2 cp = (hit - eye.xz) * CLOUD_SCALE + uCloudOrigin;
    return smoothstep(uCloudCover, uCloudCover + 0.18, cloudFieldLite(cp));
  }
`;

// ── sun shadow map ────────────────────────────────────────────────
// Sampled by anything that receives structure shadows (see sunshadow.js).
// wp should be nudged along the surface normal by the caller (normal
// offset), which beats a depth bias at keeping acne off sun-facing walls.
export const SHADOW_GLSL = /* glsl */`
  uniform sampler2D uSunShadow;
  uniform mat4  uSunShadowMat;
  uniform float uSunShadowOn;
  float sunShadow(vec3 wp){
    if (uSunShadowOn < 0.5) return 0.0;
    vec3 p = (uSunShadowMat * vec4(wp, 1.0)).xyz;
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 0.0;
    float edge = smoothstep(0.0, 0.08, min(min(p.x, p.y), min(1.0 - p.x, 1.0 - p.y)));
    const float T = 1.0 / 2048.0;
    float s = 0.0;
    for (int i = -1; i <= 1; i++)
      for (int j = -1; j <= 1; j++)
        s += step(textureLod(uSunShadow, p.xy + vec2(float(i), float(j)) * T, 0.0).r + 0.00015, p.z);
    return s / 9.0 * edge;
  }
`;
