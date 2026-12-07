# Okeanos — to do

What's left from the first review, plus gaps found while building. Roughly in priority order within each section.

## World and look

- [x] **Upgrade the near props.** Rocks are welded, noise-shaped and banded (`terrain/island.js`); the arch is rock; the ruins are rebuilt with the mega builder at sailing scale (`props/ruins.js`) — a ring gate you can sail through, monoliths, obelisk, colonnade, ziggurat.
- [x] **Beach islands around sites.** Procedural islands (beach, cliffs, plateau, hill, palms, bushes swaying in the wind) — 1–3 around every megastructure site, and smaller ones in the near scatter. Known nit: a zig-zag of sand and grass faces where beach meets cliff.
- [~] **Close-range wall detail.** Partly: the stone shader now cuts 1.6 m plates with varied stone and a lit top edge / shaded bottom edge, so walls read as relief up close. Geometry panels still stop at ~5 m; an extra near-range greeble pass is still an option.
- [x] **More archetypes.** Causeway of arches you can sail under, a half-drowned dome ringed by watchtowers, a snapped tower with its top lying in the sea. The shard now has lit eaves, stalactites, several rings and a beam of light down to the water. Footprints handle tilted pieces.
- [x] **Shadows.** `sunshadow.js`: a 2.4 km sun shadow map around the boat; structures, islands and rocks cast onto the sea and each other. (The boat keeps its analytic shadow.)
- [x] **Structures reflected in the water.** `reflection.js`: half-res mirrored render of structures and islands, rippled by the waves, blended over the sky reflection.
- [x] **Real shallows.** Waves shrink by up to 75% over the shelves — on the GPU surface and in the CPU physics, so the boat matches — and caustics dance on the sand. No seabed geometry: the turquoise and caustics carry it.
- [x] **Clouds with depth.** World-anchored cloud deck with drifting shadows, plus towering cumulus banked along the horizon.
- [x] **Full day/night cycle.** Settings now have Time of day and Day passes (0 = held still, or N real minutes per day). Night palette, moonlight (the light swaps to the moon below the horizon), stars, the planet lit by the hidden sun, glyphs glowing brighter, a lantern on the stern, foam lit by whatever light there is.
- [x] **Ocean detail.** Full-spectrum FFT ocean (`src/sea/`): a JONSWAP wind sea in three GPU cascades (420 m, 61 m, 9.7 m tiles), driven by wind speed and direction, with whitecaps where crests fold, plus a long analytic swell underneath. The boat rides an exact CPU copy of the long-wave cascade. ~1.3 ms GPU + 0.7 ms CPU per frame on the Arc 140T.
- [x] **A better boat.** `src/boat/` is now a 5.4 m gaff cutter, *Halcyon*: clinker planking (spaced by arc length), teal topsides with boot stripe and cove line, raked transom with her name, long keel, cuddy with portholes that glow at night, cockpit benches and floorboards. Gaff main on hoops with a twisting gaff, jib on a bowsprit, shrouds and deadeyes, running rigging with a slack windward jib sheet. Robed helmsman (hand on the tiller, scarf streaming) and a passenger with a cigar; both cross to windward on a tack. Shadow now covers main (two triangles) and jib. Fixed: the pennant streamed to windward.
- [ ] Collision still uses three hull circles: the bowsprit (1 m past the stem) can poke into walls.
- [ ] **Crew animation.** Changing sides is a slide across the cockpit (lift, turn, slide; the helmsman lets go of the tiller on the way). Real poses: stand, duck under the boom, step over, sit.
- [ ] **NaN black squares in big seas.** At the top of the sliders (waves 2×, wind 17 m/s, Hs ≈ 4 m) a black square sometimes floods part of the frame: a NaN smeared by bloom. Happens with the boat hidden too, so it's in the sea (FFT/ocean shader), not the boat.
- [x] **Near pieces within reach.** The near scatter (rocks, arch, small islands, ruins, shard) is ~4× denser (480 m cells): the nearest is usually 400–700 m off. Ruins weighted up; the scatter keeps clear of the big sites and of the start. A ring gate sits 430 m dead ahead at the start, lined up to sail through, and an island ~1 km off the starboard bow.
- [x] **Wildlife** (`life.js`). An encounter every 25–60 s: a dolphin pod that rides the bow (breathing arcs, the odd leap, splashes), a school of leaping fish in view, gulls circling the masthead (daytime), a whale well off (three blows, then fluke-up). Distant flocks (`birds.js`) unchanged.
- [ ] Wildlife ideas not done: flying fish, a turtle, gulls landing on the water, dolphins answering the boat's speed.
- [x] **Mountains** (`mountains.js`). A snow range across ~200° of the southern horizon (east through south to west), peaks ~10° up, riding with the camera so it never gets closer. Haze from the sky's own colour; dimmed by moonlight.
- [x] **Shallows at night.** The shelf colour was never dimmed: now lit by sky and sun (squared), and blended as a tint so wave shading shows through. Wall foam is the same lace as whitecaps, surging with the crests. Fixed a D3D shader warning (texture sampled in the shadow PCF loop).
- [ ] Mountains: visual pass. No reflection in the sea, no cloud ever passes in front of them; flanks read a bit soft and samey.
- [x] Small things: light through the sail, a shadow under the boat (hull and sail, projected along the sun).

## Sailing and gameplay

- [x] **Buoyancy.** Heave, pitch and roll are now springs with damping (`seatBoat`), so the hull lags, overshoots and rocks. The bow lifts a little with speed.
- [x] **Wind shadow.** `windshadow.js`: a lee about 7× an obstacle's height downwind, where the wind drops to ~15% and swirls. The rose arrow dims and a note says "in the lee".
- [x] **Auto drift** (P, `boat/autopilot.js`). Holds the heading it was switched on at, kept 58°–155° off the true wind (bears away as the wind heads it, comes back when it frees); reefs to ~6 kn; probes ahead and steers round obstacles. Steering keys hand back control.
- [x] **Making for a place.** P cycles drift → voyage (nearest unfound) → orbit (nearest of any) → off, skipping a mode with nowhere to go. Both beat up to the place if upwind, then circle it on 8 waypoints 700 m out until you take the helm.
- [ ] Orbit slows to a crawl through a tall structure's wind shadow (lee ≈ 7× its height). Could size ORBIT_R by the site's height, or bias the ring to windward.
- [x] **HUD.** Compass points on the rose (+z is north, +x west); zoom out to 132 m; default time 17:30. Fixed: the chart was drawn mirrored (east and west swapped).
- [x] **A reason to sail somewhere.** Every site has a generated name; sail within ~1.3 km to discover it (title card, saved in localStorage). M opens a chart: places found, "?" for unfound ones within 16 km, your track. A diamond on the wind rose points at the nearest unfound place.

## Tech

- [x] **Performance on weaker machines.** Adaptive resolution (`src/perf.js`) now steps down to ×0.5 when frames run slow, and back up with headroom. It only helps when the GPU is the bottleneck. Untested on hardware other than the Intel Arc 140T.
- [x] **Shareable build.** `npm run build` makes one self-contained `dist/index.html` (~590 KB) that opens straight from disk.
- [x] **Hide the debug hooks.** Behind `?debug` now, which also shows a frame-rate / triangle overlay.
- [x] **Waves near the camera.** The camera keeps 1.1 m above the CPU sea; the short cascades the CPU doesn't hold add at most ~0.3 m even in a gale. No change needed.
- [x] **Testing speed.** Settings → World speed (×0.1–16) and Boat speed (×1–32); physics runs in substeps so neither skips through walls.
