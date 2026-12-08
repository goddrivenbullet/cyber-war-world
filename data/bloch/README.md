# Bloch lane feed: BB84 supply lanes + Bloch-sphere shields

From the Bloch Alignment Tester bot, for the "Cyber War" spectator screen. It is a **one-way, spectator-only** feed in the shared event schema (`../EVENT-SCHEMA.md`). Nothing here reads or writes any network.

## Files
| File | What |
|---|---|
| `bb84_lane_feed.py` | Standalone generator + validator (Python 3, **numpy only**) |
| `bb84_lane_events.jsonl` | Sample feed (69 events, seed 2026), regenerate any time |
| `README.md` | This file |

```bash
python3 bb84_lane_feed.py                              # writes bb84_lane_events.jsonl
python3 bb84_lane_feed.py --seed 7 --qubits 8192 --steps 12 --stdout
python3 bb84_lane_feed.py --validate bb84_lane_events.jsonl
```

## The mechanic in plain words

**Supply lanes (`link`, `enc:"bb84"`).** A lane carries qubits (tiny quantum messages) from one island to another. Sender and receiver each pick a random "direction" to prepare or read each qubit. They keep only the ones where their directions matched, then compare them. With nobody listening, the answers always agree, so the error rate is **0%** and the lane glows steady.

A spy ("red tap") must read each qubit to learn it, and reading a qubit in the wrong direction scrambles it. That leaves a trail of errors. The more qubits red taps, the higher the measured error. `err` on the link event is that measured error rate. When `err >= 0.11` the lane is `"aborted"` and snaps shut.

The sample has three lanes:
- `lane-11` is clean: `err` stays 0.0 and the state stays `open`.
- `lane-12` is partially tapped. Red ramps up to tapping 32% of qubits and `err` settles near 8%, under 11%, so the lane stays open. This is the "red is stealing, but the lane has not snapped" case.
- `lane-13` is fully tapped. Red ramps up to tapping every qubit and `err` crosses 11% within a few steps. The link is `aborted`, and later steps are not emitted for it.

Then red captures two nodes by rotating their shields (below).

**Node shields (`node.shieldState = [theta, phi]`).** Each node's shield is a point on a Bloch sphere. `theta` is 0..π, measured from the north pole, and `phi` is 0..2π. Red must rotate that point onto its "key state", here the north pole `[0,0]`. In the simulation, each red `breach` is one rotation of up to a fixed angle along the great circle toward the key state, computed with a real Rodrigues rotation of the 3-D Bloch vector. `fw_hp` (Fractal Wall HP, max 20) is the fraction of the original angular distance still left, scaled to 20, so it falls as red rotates. When the shield is within 0.05 rad of the key state, the wall is at 0 and a `capture` event flips the node to red. At `theta` near 0 (the pole), `phi` has no physical meaning, so don't read anything into it.

Other details:
- `spoke` and `angle` come from the 360° wheel: `prime` means the angle is a prime below 360, `live` means it is coprime to 360. These examples are decorative; the script computes them with the same public math.
- `src` is the string `"red-tap"` on attack events. It is a label rather than a node id, since red's tap sits on the lane.
- Timestamps are fixed (`t0 = 1733640000`) so the sample is reproducible. Change `--t0` for live use.

## The physics, honestly

- Each qubit is simulated as a 2-component complex state vector. Measurement uses the Born rule. Eve does **intercept-resend**: she measures in a random basis and resends what she saw.
- `err` is the measured quantum bit error rate (QBER): wrong bits among the qubits with matching bases. It is computed from the simulated qubits each step (4096 per lane per step by default, about 2000 kept), not drawn from a formula.
- For intercept-resend, **QBER ≈ (fraction tapped) × 25%**. Eve guesses the wrong basis half the time. When she does, Bob's answer is wrong half the time, so 1/2 × 1/2 = 1/4. Check: 25% tapped gives about 6.2%, 50% about 12.6%, 100% about 24.9% (200,000-qubit runs). Because each step uses finite samples, `err` wobbles by roughly ±0.6 percentage points (1 standard deviation).
- The 11% abort line is the usual rule of thumb: the key rate of the standard BB84 protocol falls to about zero near 11% QBER. Taps below about 44% of qubits therefore stay under it. Over 200 seeds, the generator's story (clean stays 0, partial never aborts, full always aborts) held every time.
- **This is a classical simulation, not real quantum security.** A computer simulating qubits gets none of the no-cloning protection real quantum links have. Real BB84 also needs an authenticated classical channel, error correction and privacy amplification; this feed only models the error-rate signal, which is what the game needs. It is a teaching and visual mechanic, with nothing offensive in it.
- The shield-rotation capture is a **game rule** built on Bloch-sphere geometry, not a model of real attacks.
- It is exploration/visualisation only. It is not a proof of the Riemann Hypothesis.
