// ═══════════════════════════════════════════════════════════════════
//  DISCOVERY  —  named places, a log that persists, and a chart (M)
// ═══════════════════════════════════════════════════════════════════
// Every megastructure site has a name, generated from its seed. Sail
// within DISCOVER_DIST of it and it's discovered: a title card, and it goes
// in the log (kept in localStorage, so it survives a reload). The chart
// shows the log, faint marks for places within rumour range not yet found,
// and the track you've sailed. The wind rose points to the nearest unfound.
import { mulberry32 } from './props/mega/builder.js';
import { siteDirectory } from './props/mega/sites.js';

const DISCOVER_DIST = 1300;
const RUMOUR_RANGE = 16000;          // undiscovered sites show as "?" within this
const CHART_SPAN = 30000;            // metres across the chart
const STORE = 'ocean.discoveries.v1';

// ── names ─────────────────────────────────────────────────────────
const ON = ['ka', 'vel', 'or', 'ith', 'sa', 'mor', 'eth', 'ul', 'ra', 'thal', 'en', 'ys', 'cor', 'an', 'lume', 'ves', 'dra', 'oss', 'iru', 'na'];
const END = ['ar', 'eth', 'is', 'on', 'ae', 'uun', 'ia', 'or', 'el', 'esh', 'ith', 'ane'];
function word(rng) {
  const n = 1 + Math.floor(rng() * 2);
  let w = '';
  for (let i = 0; i < n; i++) w += ON[Math.floor(rng() * ON.length)];
  w += END[Math.floor(rng() * END.length)];
  return w[0].toUpperCase() + w.slice(1);
}
const FORMS = {
  spire: (w) => `Spire of ${w}`,
  gate: (w) => `${w} Gate`,
  array: (w) => `The ${w} Stones`,
  shard: (w) => `${w}, Adrift`,
  causeway: (w) => `The ${w} Causeway`,
  dome: (w) => `Dome of ${w}`,
  collapsed: (w) => `Fallen ${w}`,
};
export function siteName(site) {
  const rng = mulberry32((site.seed ^ 0x5bd1e995) >>> 0);
  return (FORMS[site.hero] || ((w) => w))(word(rng));
}

// ── the log ───────────────────────────────────────────────────────
let log = {};
try { log = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { log = {}; }
function save() { try { localStorage.setItem(STORE, JSON.stringify(log)); } catch { /* private mode */ } }

// ── title card ────────────────────────────────────────────────────
const card = document.getElementById('discover');
function showCard(name) {
  card.querySelector('.name').textContent = name;
  card.classList.remove('show');
  void card.offsetWidth;            // restart the animation
  card.classList.add('show');
}

// ── chart ─────────────────────────────────────────────────────────
const chart = document.getElementById('chart');
const ctx = chart.getContext('2d');
let chartOpen = false;
const track = [];                   // breadcrumbs: [x, z]
addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.code === 'KeyM') { chartOpen = !chartOpen; chart.classList.toggle('open', chartOpen); }
  if (e.code === 'Escape' && chartOpen) { chartOpen = false; chart.classList.remove('open'); }
});

function drawChart(bx, bz, heading, sites) {
  const W = chart.width = chart.clientWidth * devicePixelRatio;
  const H = chart.height = chart.clientHeight * devicePixelRatio;
  const k = Math.min(W, H) / CHART_SPAN;
  const px = (x) => W / 2 - (x - bx) * k;     // +x is west: seen from above, x runs left
  const pz = (z) => H / 2 - (z - bz) * k;     // north (+z) up
  const u = devicePixelRatio;
  ctx.clearRect(0, 0, W, H);

  // range rings every 5 km
  ctx.strokeStyle = 'rgba(253,243,227,0.08)';
  ctx.lineWidth = u;
  for (let r = 5000; r <= CHART_SPAN / 2; r += 5000) {
    ctx.beginPath(); ctx.arc(W / 2, H / 2, r * k, 0, Math.PI * 2); ctx.stroke();
  }
  // track
  if (track.length > 1) {
    ctx.strokeStyle = 'rgba(253,243,227,0.35)';
    ctx.setLineDash([3 * u, 4 * u]);
    ctx.beginPath();
    track.forEach(([x, z], i) => (i ? ctx.lineTo(px(x), pz(z)) : ctx.moveTo(px(x), pz(z))));
    ctx.lineTo(px(bx), pz(bz));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // sites
  ctx.textAlign = 'center';
  for (const s of sites) {
    const x = px(s.x), y = pz(s.z);
    if (x < -40 || y < -40 || x > W + 40 || y > H + 40) continue;
    if (log[s.key]) {
      ctx.fillStyle = 'rgba(116,228,255,0.9)';
      ctx.beginPath(); ctx.moveTo(x, y - 6 * u); ctx.lineTo(x + 5 * u, y); ctx.lineTo(x, y + 6 * u); ctx.lineTo(x - 5 * u, y); ctx.fill();
      ctx.fillStyle = 'rgba(253,243,227,0.85)';
      ctx.font = `${11 * u}px Gill Sans, Trebuchet MS, sans-serif`;
      ctx.fillText(log[s.key].name, x, y - 11 * u);
    } else {
      ctx.fillStyle = 'rgba(253,243,227,0.35)';
      ctx.font = `${12 * u}px Gill Sans, Trebuchet MS, sans-serif`;
      ctx.fillText('?', x, y + 4 * u);
    }
  }
  // the boat
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-heading);     // heading grows to port, i.e. anticlockwise from above
  ctx.fillStyle = '#d35a3c';
  ctx.beginPath(); ctx.moveTo(0, -8 * u); ctx.lineTo(4.5 * u, 6 * u); ctx.lineTo(-4.5 * u, 6 * u); ctx.fill();
  ctx.restore();
  // legend
  const found = Object.keys(log).length;
  ctx.fillStyle = 'rgba(253,243,227,0.55)';
  ctx.font = `${10 * u}px Gill Sans, Trebuchet MS, sans-serif`;
  ctx.textAlign = 'center';   // inside the round frame
  ctx.fillText(`${found} place${found === 1 ? '' : 's'} found   ·   rings 5 km   ·   M to close`, W / 2, H - 34 * u);
}

// ── per-frame ─────────────────────────────────────────────────────
let acc = 99, sites = [];
export const lead = { bearing: null, dist: 0, site: null };    // nearest unfound, for the rose and auto drift
export const nearest = { site: null, dist: Infinity };          // nearest of any, found or not: auto drift's orbit

export function updateDiscovery(dt, bx, bz, heading) {
  acc += dt;
  if (acc > 0.5) {
    acc = 0;
    sites = siteDirectory(bx, bz, Math.max(RUMOUR_RANGE, CHART_SPAN * 0.75));
    let best = null, bestD = Infinity, near = null, nearD = Infinity;
    for (const s of sites) {
      const d = Math.hypot(s.x - bx, s.z - bz);
      if (!log[s.key] && d < DISCOVER_DIST) {
        const name = siteName(s);
        log[s.key] = { name, hero: s.hero, x: Math.round(s.x), z: Math.round(s.z), at: Date.now() };
        save();
        showCard(name);
      }
      if (!log[s.key] && d < RUMOUR_RANGE && d < bestD) { best = s; bestD = d; }
      if (d < nearD) { near = s; nearD = d; }
    }
    lead.bearing = best ? Math.atan2(best.x - bx, best.z - bz) : null;
    lead.dist = bestD;
    lead.site = best;
    nearest.site = near; nearest.dist = nearD;
    const last = track[track.length - 1];
    if (!last || Math.hypot(last[0] - bx, last[1] - bz) > 60) {
      track.push([bx, bz]);
      if (track.length > 2000) track.shift();
    }
  }
  if (chartOpen) drawChart(bx, bz, heading, sites.filter((s) => log[s.key] || Math.hypot(s.x - bx, s.z - bz) < RUMOUR_RANGE));
}

// for ?debug
export function discoveryLog() { return log; }
export function resetDiscoveries() { log = {}; save(); }
