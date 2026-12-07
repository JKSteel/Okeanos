// ═══════════════════════════════════════════════════════════════════
//  PALETTE
// ═══════════════════════════════════════════════════════════════════
export const PAL = {
  zenith:     0x2a5c86,
  horizon:    0xf2c188,
  horizonLow: 0xc98a5f,
  sun:        0xffe0ab,
  deep:       0x082b3d,
  shallow:    0x1b7f88,
  scatter:    0x7fd6b8,
  foam:       0xfdf6e6,
  cloudLit:   0xffe9c9,
  cloudDark:  0xa9819a,
  pennant:    0xc4452e,
  rock:       0x2c2a3a,
  glow:       0x74e4ff,
  stone:      0x3b6863,
  moss:       0x617d3c,
  algae:      0x1e3a2c,
  shelf:      0x1cb4aa,
  sand:       0xd9cf9f,
};

// ═══════════════════════════════════════════════════════════════════
//  ADJUSTABLE SETTINGS  (H opens the panel)
// ═══════════════════════════════════════════════════════════════════
// Wave *speed* is not in here on purpose: it falls out of the deep-water
// dispersion relation c = sqrt(g/k), so it depends only on wavelength.
// Wind sets how big the waves get, never how fast they travel.
export const DEFAULTS = {
  wind:     7.2,    // m/s, the mean the gusts wander around
  waves:    1.0,    // multiplier on wave height
  time:     17.5,   // hour of the day (17:30, golden hour); sets the sun (sky.js) and the palette (palette.js)
  dayLen:   0,      // real minutes per full day; 0 holds the time still
  exposure: 1.05,
  bloom:    0.52,
  fov:      54,
  // testing and travel: not saved, and Reset puts them back to 1
  simSpeed:  1,     // multiplier on the whole world's clock
  boatSpeed: 1,     // multiplier on how far the boat goes for its speed
};
export const S = Object.assign({}, DEFAULTS);

// Add ?debug to the URL for the frame-rate overlay and the console handle
// window.__ocean (state, settings, photo camera pin, ocean debug view).
export const DEBUG = new URLSearchParams(location.search).has('debug');
