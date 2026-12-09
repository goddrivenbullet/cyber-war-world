# Viewer controls (live viewer and GitHub Pages replay site)

Same code in both: viewer/public/{app.js,render.js,interact.js,units.js,index.html,style.css}.

- **Zoom / pan:** mouse wheel or trackpad pinch, two-finger pinch on a phone, drag to pan, double-click to zoom in,
  + / − / ⟲ buttons (keys: + − 0). Layers are cached and re-rendered culled to the visible hexes once the view settles,
  so big maps stay smooth.
- **Details:** hover (desktop) or tap (phone) any hex to see its units, buildings, datacenters and factories: design, side, HP,
  attack, range, speed, supply (estimated from territory), inferred order and what happened this turn. Tap again or × to close.
- **Action log:** every action of the current and earlier turns (moves, attacks, cyber hacks, captures, builds, R&D designs).
  Hover or tap an entry to highlight the hexes and arrow on the map (tap also centres a zoomed map on it). Filters by side and
  action type are saved in localStorage (cw.logFilter). Auto-scroll stops while you scroll; "▼ Latest" resumes.
- **Speed:** 0.25× / 0.5× / 1× / 2× / 4× (saved in localStorage as cw.speed). 1× is 1.8 s per turn (it used to be 0.9 s).
  Pause, step back / forward (◀︎| |▶︎, or the arrow keys), space toggles play. In live mode the display can lag the engine;
  matches queue so you always see a match to its end, and "jump to live" catches up.
- The replay frames only contain positions and events, so moves / builds / losses and the "order" are inferred by diffing
  consecutive frames. Tooltip stats come from viewer/public/units.js, generated from shared/designs.js by
  `node viewer/gen-units.js` (re-run it after changing the roster); AI-invented designs use the stats in their R&D event.
- Security: all data-derived text is written with textContent (no innerHTML), there is no file-open control, and
  `?replay=` / `?range=` accept only same-site relative paths.
- The engine's own pace is TURN_DELAY_MS (default 700 ms). To slow the real match too, raise it in the engine's environment.
