# Cyber Range -> War-Game event feed (v1)

One-way, spectator-only. Line-delimited JSON (one event per line). Range emits; viewer/game reads. Nothing flows back toward the range.

Common fields: `t` (unix seconds), `type`, `id`.
Teams: `neutral` | `red` | `blue`. Red = #FF6B4A, blue = #3DDCFF.

Types:
- node:    id, team, shieldState [theta,phi] (Bloch angles red must rotate to capture), fw_hp (Fractal Wall HP, max 20), spoke ("prime"=fortified capital | "live"=sea lane), angle (0-359 on the 360 wheel).
- link:    id, from, to, enc ("bb84"), err (0..1 BB84 error rate; glow steady at 0, snap at >=0.11), state ("open"|"aborted").
- scan:    id, src, dst, result ("fog_lifted").
- attack:  id, src, dst, kind ("tap"|"breach"), err (for tap) / fw_hp (for breach).
- capture: id (node), by (team). Node flips to that color.

Layout follows Spherical Phase Lab's 360 wheel: 96 coprime angles = live spokes (lanes), 72 prime angles = prime spokes (capitals), shells 360/2520/27720 = rings.
