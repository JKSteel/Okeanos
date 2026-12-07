// ═══════════════════════════════════════════════════════════════════
//  MAIN LOOP
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { renderer, camera } from './core.js';
import { sun, updateSunDir, placeLights, skyMat, skyDome, updateClouds } from './sky.js';
import { ocean, oceanUniforms, NOISE_FIELDS } from './ocean.js';
import { noiseCentre } from './noise.js';
import { updateWavePhases, updateSea, updateOceanCPU, sea } from './waves.js';
import { updateFFT, cascades } from './sea/gpu.js';
import { N as FFT_N } from './sea/spectrum.js';
import { field as cpuField, CPU_GRID } from './sea/cpu.js';
import { wind, updateWind } from './wind.js';
import { updateLocalWind, localWind } from './windshadow.js';
import { updateBoatModel, sailLight, getLanternOn, lanternWorld, crewDebug } from './boat/model.js';
import { sunDir, sunLight } from './sky.js';
import { B, stepBoat, seatBoat } from './boat/physics.js';
import { stepPilot } from './boat/autopilot.js';
import { updateBoatShadow } from './boat/shadow.js';
import { updateWake } from './wake.js';
import { collideBoat } from './collision.js';
import { emitSpray } from './particles.js';
import { oceanHeightAt } from './waves.js';
import { updateShore } from './shore.js';
import { updateSunShadow } from './sunshadow.js';
import { updateDiscovery, discoveryLog, resetDiscoveries } from './discovery.js';
import { updateReflection, resizeReflection } from './reflection.js';
import { updateParticles, onParticlesResize } from './particles.js';
import { refreshIslands, updateProps, nearProps, addFixedProp } from './props/placement.js';
import { PROP_ISLAND0, PROP_RUIN0 } from './props/islands.js';
import { refreshSites, updateSites, addFixedSite, siteStats, siteParts } from './props/mega/sites.js';
import { updateBirds } from './birds.js';
import { updateLife, spawnLife, lifeDebug } from './life.js';
import { updateMountains } from './mountains.js';
import { composer, gradePass, resizePost } from './post.js';
import { updateCamera, cam } from './camera-rig.js';
import { readControls, updateUI, applySettings, applyTime, syncSetting } from './ui.js';
import { S, DEBUG } from './config.js';
import { updatePerf, onResolutionChange, setDebugStats } from './perf.js';

const clock = new THREE.Clock();
renderer.info.autoReset = false;       // the composer renders several passes; count the whole frame
let t = 0;
let islandAcc = 99;
let timeSync = 0;
const _lan = new THREE.Vector3();
let siteAcc = 0;

const _hit = { strength: 0, x: 0, z: 0, nx: 0, nz: 0 };

// Physics in substeps: none longer than 1/60 s, none moving the boat more
// than 1.5 m (so a boosted boat can't skip through a wall).
function stepPhysics(t0, dt) {
  const travel = Math.abs(B.speed) * S.boatSpeed * dt;
  const n = Math.min(48, Math.max(1, Math.ceil(dt * 60 - 1e-6), Math.ceil(travel / 1.5)));
  const h = dt / n;
  const ctl = readControls();
  let info, seat;
  _hit.strength = 0;
  for (let i = 1; i <= n; i++) {
    const ti = t0 + h * i;
    updateWind(ti, h);
    updateLocalWind(B.x, B.z, ti, h);
    if (B.pilot) stepPilot(ctl, h);
    info = stepBoat(h, ti, ctl);
    const hit = collideBoat();
    if (hit.strength > _hit.strength) Object.assign(_hit, hit);
    seat = seatBoat(ti, h);
  }
  return { info, seat, hit: _hit };
}

function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta();
  const frameDt = Math.min(rawDt, 1 / 20);   // real time
  const dt = frameDt * S.simSpeed;           // world time
  const t0 = t;
  t += dt;
  updatePerf(rawDt);
  renderer.info.reset();

  // the day passes, if it's been asked to
  if (S.dayLen > 0) {
    S.time = (S.time + dt * 24 / (S.dayLen * 60)) % 24;
    applyTime();
    if ((timeSync += dt) > 0.5) { timeSync = 0; syncSetting('time'); }
  }

  // the sea the boat will feel this frame (the GPU draws the same one below)
  updateSea(dt, wind);
  updateOceanCPU(t);
  const { info, seat, hit } = stepPhysics(t0, dt);
  if (hit.strength > 0.5) {
    // spray thrown up the wall, and a jolt
    const y = oceanHeightAt(hit.x, hit.z, t).y;
    const n = Math.min(24, Math.floor(hit.strength * 6));
    for (let i = 0; i < n; i++) {
      emitSpray(hit.x, y + 0.2, hit.z,
        hit.nx * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2.5,
        2 + Math.random() * 2.5 * hit.strength,
        hit.nz * (1 + Math.random() * 2) + (Math.random() - 0.5) * 2.5);
    }
    cam.shake = Math.min(1, cam.shake + hit.strength * 0.3);
  }
  updateCamera(dt, t);
  // debug: __ocean.photo = { pos: [x,y,z], look: [x,y,z] } pins the camera
  if (DEBUG && window.__ocean?.photo) {
    const photo = window.__ocean.photo;
    camera.position.fromArray(photo.pos); camera.lookAt(...photo.look);
  }

  // ── shader uniforms ────────────────────────────────────────────
  oceanUniforms.uTime.value = t;
  oceanUniforms.uEye.value.copy(camera.position);
  updateWavePhases(camera.position.x, camera.position.z, t);
  // Where the eye sits in each FFT tile, in float64; the half texel puts
  // texel j at j·L/N, where the CPU's samples are.
  cascades.forEach((c, i) => {
    const u = camera.position.x / c.L, v = camera.position.z / c.L;
    oceanUniforms.uFftOff.value[i].set(u - Math.floor(u) + 0.5 / FFT_N, v - Math.floor(v) + 0.5 / FFT_N);
  });
  oceanUniforms.uSwellScale.value = sea.swellScale;
  oceanUniforms.uSeaAmp.value = sea.amp;
  updateFFT(t, dt);
  oceanUniforms.uWhite0.value = cascades[0].foam[0].texture;
  oceanUniforms.uWhite1.value = cascades[1].foam[0].texture;
  for (const f of NOISE_FIELDS) {
    noiseCentre(oceanUniforms[f.uniform].value, camera.position.x, camera.position.z, f.scale, f.vx, f.vz, t);
  }
  skyMat.uniforms.uTime.value = t;
  updateClouds(dt, camera.position, skyMat.uniforms.uWind.value);
  gradePass.uniforms.uTime.value = t;

  ocean.position.set(B.x, 0, B.z);
  skyDome.position.copy(camera.position);
  updateMountains();

  // ── boat: rig, sails, rudder, crew ─────────────────────────────
  updateBoatModel(t, dt, info, B);
  updateBoatShadow();
  lanternWorld(_lan);
  oceanUniforms.uLantern.value.set(_lan.x, _lan.y, _lan.z, getLanternOn());
  sailLight.uSunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
  sailLight.uSunCol.value.copy(sunLight.color).multiplyScalar(sunLight.intensity);

  updateWake(dt);
  updateShore(B.x, B.z);
  updateSunShadow(B.x, B.z);
  updateParticles(dt, t, seat);
  updateBirds(t, dt, B.x, B.z);
  updateLife(t, dt);

  islandAcc += frameDt;       // real time: a boosted boat needs refreshing just as often
  if (islandAcc > 0.6) {
    islandAcc = 0;
    refreshIslands(B.x, B.z);
    if (++siteAcc > 4) { siteAcc = 0; refreshSites(B.x, B.z); }   // they move slowly in view
  }
  updateProps(t, dt, camera.position);
  updateSites(t, dt, camera.position);

  updateDiscovery(frameDt, B.x, B.z, B.heading);
  updateUI(frameDt, info);
  updateReflection();
  composer.render();
}

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  resizePost(window.innerWidth, window.innerHeight);
  onParticlesResize();
  resizeReflection();
}
addEventListener('resize', resize);
onResolutionChange(resize);      // adaptive resolution changed the pixel ratio

// start with a little way on, on a reach
B.heading = wind.angle + Math.PI * 0.55;
B.speed = 3.0;
// A hero structure a few kilometres off the port bow, so the first thing
// you see is something enormous. (Heading grows to port.)
{
  const a = B.heading + 0.35;
  addFixedSite(Math.sin(a) * 2600, Math.cos(a) * 2600, 1234567, 'spire');
}
// ...and something small within reach: a ring gate dead ahead, lined up to
// sail through, and an island off the starboard bow.
{
  const h = B.heading, a = h - 0.6;
  addFixedProp(Math.sin(h) * 430, Math.cos(h) * 430, PROP_RUIN0, h);
  addFixedProp(Math.sin(a) * 950, Math.cos(a) * 950, PROP_ISLAND0 + 2);
}
refreshIslands(0, 0);
refreshSites(0, 0);

// Handle for debugging and automated checks from the console (?debug only).
if (DEBUG) {
  window.__ocean = { B, crewDebug, spawnLife, lifeDebug, wind, localWind, camera, cam, siteStats, siteParts, nearProps, addFixedSite, refreshSites, discoveryLog, resetDiscoveries, S, applySettings, oceanUniforms, sea, cascades, photo: null, get t() { return t; },
    // GPU milliseconds per call of fn, forced to finish by a 1-pixel read
    bench(fn, n = 40) {
      const px = new Uint16Array(4), rt = cascades[0].disp;
      const sync = () => renderer.readRenderTargetPixels(rt, 0, 0, 1, 1, px);
      fn(); sync();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn();
      sync();
      return (performance.now() - t0) / n;
    },
    // percentiles of the folding value J per cascade (whitecaps form at low J)
    foldStats() {
      const buf = new Uint16Array(FFT_N * FFT_N * 4), f = THREE.DataUtils.fromHalfFloat;
      return cascades.map((c) => {
        renderer.readRenderTargetPixels(c.disp, 0, 0, FFT_N, FFT_N, buf);
        const J = [];
        for (let i = 3; i < buf.length; i += 4) J.push(f(buf[i]));
        J.sort((a, b) => a - b);
        return [0.001, 0.01, 0.03, 0.1, 0.5].map((p) => +J[Math.floor(p * J.length)].toFixed(3));
      });
    },
    benchFFT() { return this.bench(() => updateFFT(t, 0.016)); },
    benchCPU(n = 100) { const t0 = performance.now(); for (let i = 0; i < n; i++) updateOceanCPU(t + i * 0.016); return (performance.now() - t0) / n; },
    benchFrame() { return this.bench(() => composer.render()); },
    // The CPU's copy of cascade 0 against what the GPU drew this frame:
    // largest differences in height and horizontal displacement, in metres.
    checkSea() {
      const rt = cascades[0].disp;
      const buf = new Uint16Array(FFT_N * FFT_N * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, FFT_N, FFT_N, buf);
      const f = THREE.DataUtils.fromHalfFloat, M = CPU_GRID.M, step = FFT_N / M;
      let dh = 0, dd = 0, hmax = 0;
      for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
        const g = ((j * step) * FFT_N + i * step) * 4, c = j * M + i;
        dh = Math.max(dh, Math.abs(f(buf[g + 1]) - cpuField.h[c]));
        dd = Math.max(dd, Math.abs(f(buf[g]) - cpuField.dx[c]), Math.abs(f(buf[g + 2]) - cpuField.dz[c]));
        hmax = Math.max(hmax, Math.abs(cpuField.h[c]));
      }
      return { dh, dd, hmax };
    },
  };
  setDebugStats(() => {
    const s = siteStats();
    return `${renderer.info.render.triangles.toLocaleString()} tris  ${renderer.info.render.calls} draws
sites ${s.live} live, ${s.pending} pending
sea Hs ${sea.Hs.toFixed(2)} m, wind ${sea.U.toFixed(1)} m/s`;
  });
}

animate();

// Launched via Run Okeanos.bat: keep a line open to the server so it can
// shut down (and close its window) when this tab goes away. See vite.config.js.
if (import.meta.env.MODE === 'play') new EventSource('/__lifeline');
