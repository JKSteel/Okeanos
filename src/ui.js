// ═══════════════════════════════════════════════════════════════════
//  UI  —  keyboard, settings panel, wind rose, transient notes
// ═══════════════════════════════════════════════════════════════════
import * as THREE from 'three';
import { S, DEFAULTS } from './config.js';
import { renderer, camera } from './core.js';
import { updateSunDir, placeLights, sun } from './sky.js';
import { applyPalette, veilColour, nightFactor } from './palette.js';
import { bloom } from './post.js';
import { localWind } from './windshadow.js';
import { lead } from './discovery.js';
import { B, NO_GO } from './boat/physics.js';
import { engagePilot, disengagePilot } from './boat/autopilot.js';

// ── notes ─────────────────────────────────────────────────────────
const noteEl = document.getElementById('note');
let noteTimer = 0;
export function flashNote(txt) {
  noteEl.textContent = txt;
  noteEl.style.opacity = '0.55';
  noteTimer = Math.max(1.8, txt.length * 0.06);
}

// ── keyboard ──────────────────────────────────────────────────────
const keys = Object.create(null);
const panel = document.getElementById('panel');

addEventListener('keydown', (e) => {
  // While a slider has focus, let the arrows drive the slider, not the boat.
  if (e.target && e.target.tagName === 'INPUT') {
    if (e.code === 'KeyH' || e.code === 'Escape') { e.target.blur(); togglePanel(); }
    return;
  }
  if (e.code === 'KeyH' || (e.code === 'Escape' && panel.classList.contains('open'))) {
    togglePanel();
    return;
  }
  keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'KeyW' || e.code === 'KeyS') {
    if (B.autoTrim) { B.autoTrim = false; flashNote('manual trim'); }
  }
  if (B.pilot && ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code)) {
    disengagePilot(); flashNote('auto drift off');
  }
  // P cycles: off → drift (hold this heading) → make for the nearest unfound
  // place → circle the nearest place of any → off. A mode with nowhere to go
  // is skipped.
  if (e.code === 'KeyP') {
    if (!B.pilot) { engagePilot('drift'); flashNote('auto drift: holding this heading'); }
    else {
      let name = null;
      if (B.pilot === 'drift') {
        name = engagePilot('voyage');
        if (name) flashNote('auto drift: making for ' + name);
      }
      if (!name && B.pilot !== 'orbit') {
        name = engagePilot('orbit');
        if (name) flashNote('auto drift: circling ' + name);
      }
      if (!name) { disengagePilot(); flashNote('auto drift off'); }
    }
  }
  if (e.code === 'KeyT') { B.autoTrim = !B.autoTrim; flashNote(B.autoTrim ? 'auto trim' : 'manual trim'); }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

const controls = { steer: 0, trim: 0 };
export function readControls() {
  controls.steer = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
  controls.trim = (keys.ArrowDown || keys.KeyS ? 1 : 0) - (keys.ArrowUp || keys.KeyW ? 1 : 0);
  return controls;
}

// ── settings panel ────────────────────────────────────────────────
const SETTINGS = [
  { key: 'wind',     label: 'Wind',        min: 1,    max: 17,  step: 0.5,  fmt: v => (v * 1.94384).toFixed(0) + ' kn' },
  { key: 'waves',    label: 'Wave height', min: 0,    max: 2,   step: 0.05, fmt: v => v.toFixed(2) + '×' },
  { key: 'time',     label: 'Time of day', min: 0,    max: 24,  step: 0.05, fmt: v => { const h = Math.floor(v) % 24, m = Math.floor((v % 1) * 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); } },
  { key: 'dayLen',   label: 'Day passes',  min: 0,    max: 60,  step: 1,    fmt: v => v === 0 ? 'held still' : `over ${v} min` },
  { key: 'exposure', label: 'Brightness',  min: 0.45, max: 1.8, step: 0.01, fmt: v => v.toFixed(2) },
  { key: 'bloom',    label: 'Glow',        min: 0,    max: 1.4, step: 0.02, fmt: v => v.toFixed(2) },
  { key: 'fov',      label: 'View',        min: 38,   max: 82,  step: 1,    fmt: v => v.toFixed(0) + '°' },
  // stepped sliders: the slider picks an index into `values`
  { key: 'simSpeed',  label: 'World speed', values: [0.1, 0.25, 0.5, 1, 2, 4, 8, 16], fmt: v => v + '×' },
  { key: 'boatSpeed', label: 'Boat speed',  values: [1, 2, 4, 8, 16, 32],            fmt: v => v + '×' },
];
const toSlider = (spec, v) => spec.values ? Math.max(0, spec.values.indexOf(v)) : v;
const fromSlider = (spec, x) => spec.values ? spec.values[Math.round(x)] : x;

export function applySettings() {
  bloom.strength = S.bloom;
  if (camera.fov !== S.fov) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
  applyTime();
}

// Everything that follows the clock. Called on every change, and every
// frame while the day is passing.
export function applyTime() {
  updateSunDir();
  placeLights();
  applyPalette(sun.elev);
  // eyes adjust: open up the exposure at night
  renderer.toneMappingExposure = S.exposure * (1 + 0.9 * nightFactor);
}

// Keep a slider in step when code changes its value (the passing day).
export function syncSetting(key) {
  const r = uiRows[key];
  if (!r) return;
  r.inp.value = toSlider(r.spec, S[key]);
  r.valEl.textContent = r.spec.fmt(S[key]);
}

const rowsEl = document.getElementById('rows');
const uiRows = {};
for (const spec of SETTINGS) {
  const row = document.createElement('div'); row.className = 'row';
  const lab = document.createElement('div'); lab.className = 'lab';
  const nameEl = document.createElement('span'); nameEl.textContent = spec.label;
  const valEl = document.createElement('span'); valEl.className = 'val';
  lab.append(nameEl, valEl);

  const inp = document.createElement('input');
  inp.type = 'range';
  if (spec.values) { inp.min = 0; inp.max = spec.values.length - 1; inp.step = 1; }
  else { inp.min = spec.min; inp.max = spec.max; inp.step = spec.step; }
  inp.value = toSlider(spec, S[spec.key]);
  inp.addEventListener('input', () => {
    S[spec.key] = fromSlider(spec, parseFloat(inp.value));
    valEl.textContent = spec.fmt(S[spec.key]);
    applySettings();
  });

  row.append(lab, inp);
  rowsEl.appendChild(row);
  valEl.textContent = spec.fmt(S[spec.key]);
  uiRows[spec.key] = { inp, valEl, spec };
}

document.getElementById('reset').addEventListener('click', () => {
  Object.assign(S, DEFAULTS);
  for (const k in uiRows) syncSetting(k);
  applySettings();
  flashNote('defaults restored');
});

document.getElementById('veil').style.background = veilColour(sun.elev);

function togglePanel() {
  panel.classList.toggle('open');
  if (!panel.classList.contains('open') && document.activeElement) document.activeElement.blur();
}
applySettings();

// ── wind rose ─────────────────────────────────────────────────────
const elWindArrow = document.getElementById('windarrow');
const elSailTick = document.getElementById('sailtick');
const elSpeedArc = document.getElementById('speedarc');
const elNoGo = document.getElementById('nogo');
const elKnots = document.getElementById('knots');
const elLead = document.getElementById('lead');
const elUnit = document.getElementById('unit');
const elCompass = [...document.querySelectorAll('#compass text')];
{
  // static no-go wedge, ±NO_GO around the bow
  const a0 = -NO_GO - Math.PI / 2, a1 = NO_GO - Math.PI / 2;
  const R = 38;
  const x0 = Math.cos(a0) * R, y0 = Math.sin(a0) * R;
  const x1 = Math.cos(a1) * R, y1 = Math.sin(a1) * R;
  elNoGo.setAttribute('d', `M0,0 L${x0.toFixed(2)},${y0.toFixed(2)} A${R},${R} 0 0 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z`);
}

let uiAcc = 0;
let inLee = false;
export function updateUI(dt, info) {
  if (noteTimer > 0) {
    noteTimer -= dt;
    if (noteTimer <= 0) noteEl.style.opacity = '0';
  }

  uiAcc += dt;
  if (uiAcc < 1 / 30) return;
  uiAcc = 0;

  // wind arrow sits on the ring where the wind comes FROM, in boat frame.
  // SVG rotates clockwise, which is toward starboard — the same sign as beta.
  const deg = THREE.MathUtils.radToDeg(info.beta);
  elWindArrow.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
  elWindArrow.setAttribute('opacity', (0.3 + THREE.MathUtils.clamp(localWind.speed / 14, 0, 0.6)).toFixed(2));
  // say so when a structure takes the wind
  if (localWind.factor < 0.55 && !inLee) { inLee = true; flashNote('in the lee'); }
  else if (localWind.factor > 0.8 && inLee) { inLee = false; flashNote('wind fills in'); }

  // Sail tick shows the boom, swung to leeward. The boom tip sits at local
  // (-L sin s, -L cos s); mapped to this rose (bow up, starboard right) that
  // is (L sin s, L cos s), which is a rotation of 180 - s, not 180 + s.
  const sdeg = THREE.MathUtils.radToDeg(B.sailAngle);
  elSailTick.setAttribute('transform', `rotate(${(180 - sdeg).toFixed(1)})`);
  elSailTick.setAttribute('opacity', (0.9 - B.luff * 0.55).toFixed(2));

  elUnit.textContent = B.pilot ? 'KNOTS · AUTO' : 'KNOTS';

  // speed over the ground, boost included; the arc below stays the sailing speed
  elKnots.textContent = (Math.max(0, B.speed) * S.boatSpeed * 1.94384).toFixed(S.boatSpeed > 1 ? 0 : 1);

  // the nearest unfound place, relative to the bow (clockwise = starboard)
  if (lead.bearing === null) elLead.setAttribute('opacity', '0');
  else {
    const dx = Math.sin(lead.bearing), dz = Math.cos(lead.bearing);
    const fx = Math.sin(B.heading), fz = Math.cos(B.heading);
    const rx = -Math.cos(B.heading), rz = Math.sin(B.heading);
    const rel = Math.atan2(rx * dx + rz * dz, fx * dx + fz * dz);
    elLead.setAttribute('transform', `rotate(${THREE.MathUtils.radToDeg(rel).toFixed(1)})`);
    // brighter as it gets closer
    elLead.setAttribute('opacity', (0.35 + 0.5 * THREE.MathUtils.clamp(1 - lead.dist / 16000, 0, 1)).toFixed(2));
  }

  // compass points: north sits at rotate(heading) on the rose (bow up,
  // clockwise = starboard), then E, S, W a quarter turn apart
  elCompass.forEach((el, k) => {
    const a = B.heading + k * Math.PI / 2;
    el.setAttribute('x', (Math.sin(a) * 51).toFixed(1));
    el.setAttribute('y', (-Math.cos(a) * 51).toFixed(1));
  });

  // speed arc sweeps clockwise from the bow
  const frac = THREE.MathUtils.clamp(B.speed / 7, 0, 1);
  const R = 46;
  if (frac < 0.01) { elSpeedArc.setAttribute('d', ''); }
  else {
    const sweep = frac * Math.PI * 1.35;
    const a0 = -Math.PI / 2;
    const a1 = a0 + sweep;
    const large = sweep > Math.PI ? 1 : 0;
    elSpeedArc.setAttribute('d',
      `M${(Math.cos(a0) * R).toFixed(2)},${(Math.sin(a0) * R).toFixed(2)} ` +
      `A${R},${R} 0 ${large} 1 ${(Math.cos(a1) * R).toFixed(2)},${(Math.sin(a1) * R).toFixed(2)}`);
  }
}
