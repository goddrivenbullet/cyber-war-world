#!/usr/bin/env python3
"""BB84 supply-lane + Bloch shield-state event feed (standalone, numpy only).

Emits line-delimited JSON in the "Cyber Range -> War-Game event feed (v1)" schema
(see ../EVENT-SCHEMA.md). One-way, spectator-only.

Educational simulation only: a classical computer simulating qubit statevectors.
It gives NO real quantum security. Nothing here touches any network.

What is real in here
  * Every qubit is a 2-component complex state vector (Bloch-sphere state).
  * Alice prepares random bits in random bases (Z or X); Eve (when she taps a
    qubit) measures in a random basis and resends the collapsed state; Bob
    measures in his own random basis. Measurement uses the Born rule.
  * err = measured QBER = (wrong bits among matching-basis qubits) / (matching-basis
    qubits), computed from the simulated qubits each time step. Nothing is
    hard-coded: the ~25% * tapped-fraction law EMERGES from the simulation.

Usage
  python3 bb84_lane_feed.py                       # demo -> bb84_lane_events.jsonl
  python3 bb84_lane_feed.py --out feed.jsonl --seed 7 --qubits 4096
  python3 bb84_lane_feed.py --validate bb84_lane_events.jsonl
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from math import gcd

import numpy as np

ABORT_QBER = 0.11          # abort threshold (link state "aborted" when err >= this)
MAX_FW_HP = 20
DEFAULT_T0 = 1733640000    # fixed start time so output is reproducible

# --- Bloch / BB84 primitives (vectorised over many qubits) -------------------
SQ2 = math.sqrt(2.0)
# basis 0 = Z (|0>,|1>), basis 1 = X (|+>,|->); bit picks first/second vector
_BASIS_VECS = np.array([
    [[1, 0], [0, 1]],
    [[1 / SQ2, 1 / SQ2], [1 / SQ2, -1 / SQ2]],
], dtype=complex)  # [basis][bit] -> 2-vector


def prepare(bits, bases):
    """State vectors (n,2) for given bits and bases."""
    return _BASIS_VECS[bases, bits]


def measure(states, bases, rng):
    """Projective measurement in `bases`; returns (bits, collapsed states)."""
    ket0 = _BASIS_VECS[bases, 0]                       # (n,2)
    amp0 = np.einsum("ij,ij->i", ket0.conj(), states)  # <b0|psi>
    p0 = np.clip(np.abs(amp0) ** 2, 0.0, 1.0)
    bits = (rng.random(len(bases)) >= p0).astype(np.int64)
    return bits, _BASIS_VECS[bases, bits]


def run_lane_step(n, tap_fraction, rng):
    """One BB84 round over n qubits with Eve tapping `tap_fraction` of them.

    Returns (qber, sifted_count, tapped_count).
    """
    a_bits = rng.integers(0, 2, n)
    a_bases = rng.integers(0, 2, n)
    b_bases = rng.integers(0, 2, n)
    states = prepare(a_bits, a_bases)
    tapped = rng.random(n) < tap_fraction
    idx = np.flatnonzero(tapped)
    if idx.size:
        e_bases = rng.integers(0, 2, idx.size)
        e_bits, new_states = measure(states[idx], e_bases, rng)  # intercept-resend
        states[idx] = new_states
    b_bits, _ = measure(states, b_bases, rng)
    sift = a_bases == b_bases
    sifted = int(sift.sum())
    errors = int((a_bits[sift] != b_bits[sift]).sum())
    return (errors / sifted if sifted else 0.0), sifted, int(tapped.sum())


# --- 360-degree wheel helpers (public math) ----------------------------------
def _is_prime(k):
    return k > 1 and all(k % d for d in range(2, int(k ** 0.5) + 1))

PRIME_ANGLES = [k for k in range(360) if _is_prime(k)]          # 72 primes
LIVE_ANGLES = [k for k in range(360) if gcd(k, 360) == 1]       # 96 coprime


def spoke_of(angle):
    """'prime' (fortified capital) if prime angle, else 'live' (sea lane)."""
    return "prime" if angle in PRIME_ANGLES else "live"


# --- Bloch shield model ------------------------------------------------------
def bloch_vec(theta, phi):
    return np.array([math.sin(theta) * math.cos(phi),
                     math.sin(theta) * math.sin(phi),
                     math.cos(theta)])


def bloch_angles(v):
    v = v / np.linalg.norm(v)
    return math.acos(max(-1.0, min(1.0, v[2]))), math.atan2(v[1], v[0]) % (2 * math.pi)


def rotate_toward(v, target, max_step):
    """Rotate unit vector v toward `target` by at most max_step radians along the
    great circle (a rotation about axis v x target). Returns (new_v, angle_left)."""
    v = v / np.linalg.norm(v)
    t = target / np.linalg.norm(target)
    ang = math.acos(max(-1.0, min(1.0, float(v @ t))))
    if ang <= max_step:
        return t.copy(), 0.0
    axis = np.cross(v, t)
    if np.linalg.norm(axis) < 1e-12:       # antipodal: pick any perpendicular axis
        axis = np.cross(v, np.array([1.0, 0, 0]) if abs(v[0]) < 0.9 else np.array([0, 1.0, 0]))
    k = axis / np.linalg.norm(axis)
    c, s = math.cos(max_step), math.sin(max_step)
    nv = v * c + np.cross(k, v) * s + k * (k @ v) * (1 - c)   # Rodrigues rotation
    return nv / np.linalg.norm(nv), ang - max_step


class ShieldNode:
    """A node whose shield is a Bloch vector. Red captures it by rotating the
    shield to the 'red key' state `target` (within eps). Each rotation step also
    chips the Fractal Wall: fw_hp tracks how far the shield still is from target."""

    def __init__(self, nid, angle, theta, phi, target=(0.0, 0.0), team="neutral", eps=0.05):
        self.id, self.angle, self.team, self.eps = nid, angle, team, eps
        self.v = bloch_vec(theta, phi)
        self.target = bloch_vec(*target)
        self.total = math.acos(max(-1.0, min(1.0, float(self.v @ self.target)))) or 1e-9
        self.left = self.total
        self.fw_hp = MAX_FW_HP

    def event(self, t):
        th, ph = bloch_angles(self.v)
        return {"t": t, "type": "node", "id": self.id, "team": self.team,
                "shieldState": [round(th, 3), round(ph, 3)], "fw_hp": self.fw_hp,
                "spoke": spoke_of(self.angle), "angle": self.angle}

    def red_rotate(self, step):
        """Red applies one rotation of up to `step` radians. True when captured."""
        self.v, self.left = rotate_toward(self.v, self.target, step)
        self.fw_hp = int(math.ceil(MAX_FW_HP * self.left / self.total)) if self.left > self.eps else 0
        return self.left <= self.eps


# --- Scenario / feed generation ---------------------------------------------
def tap_schedule(kind, steps):
    """Fraction of qubits Eve taps at each step (0..1)."""
    if kind == "clean":
        return [0.0] * steps
    if kind == "partial":     # ramps up, then Eve stops growing at 32% (QBER ~8%)
        return [min(0.32, 0.32 * (i + 1) / (steps * 0.6)) for i in range(steps)]
    if kind == "full":        # ramps to 100% (QBER -> 25%)
        return [min(1.0, (i + 1) / (steps * 0.7)) for i in range(steps)]
    raise ValueError(kind)


def generate(seed=2026, qubits=4096, steps=10, dt=2, t0=DEFAULT_T0):
    rng = np.random.default_rng(seed)
    ev = []
    t = t0

    nodes = {
        "isl-11": ShieldNode("isl-11", 7,   1.57, 0.00, team="blue"),
        "isl-12": ShieldNode("isl-12", 77,  2.20, 1.00),
        "isl-13": ShieldNode("isl-13", 13,  1.90, 2.50, team="blue"),
        "isl-14": ShieldNode("isl-14", 101, 2.60, 4.00),
        "isl-15": ShieldNode("isl-15", 43,  1.20, 5.00),
        "isl-16": ShieldNode("isl-16", 211, 1.57, 3.14),
    }
    for n in nodes.values():
        ev.append(n.event(t))

    lanes = [("lane-11", "isl-11", "isl-12", "clean"),
             ("lane-12", "isl-13", "isl-14", "partial"),
             ("lane-13", "isl-15", "isl-16", "full")]
    atk = {"partial": "atk-21", "full": "atk-22"}
    aborted = {l[0]: False for l in lanes}
    max_err = {l[0]: 0.0 for l in lanes}

    # lanes open at err 0.00 (no tap yet)
    t += dt
    for lid, a, b, _ in lanes:
        ev.append({"t": t, "type": "link", "id": lid, "from": a, "to": b,
                   "enc": "bb84", "err": 0.0, "state": "open"})

    sched = {l[0]: tap_schedule(l[3], steps) for l in lanes}
    for i in range(steps):
        t += dt
        for lid, a, b, kind in lanes:
            if aborted[lid]:
                continue
            qber, _, _ = run_lane_step(qubits, sched[lid][i], rng)
            err = round(qber, 4)
            max_err[lid] = max(max_err[lid], err)
            if kind != "clean":
                ev.append({"t": t, "type": "attack", "id": atk[kind], "src": "red-tap",
                           "dst": b, "kind": "tap", "err": err})
            state = "aborted" if err >= ABORT_QBER else "open"
            ev.append({"t": t, "type": "link", "id": lid, "from": a, "to": b,
                       "enc": "bb84", "err": err, "state": state})
            if state == "aborted":
                aborted[lid] = True

    # Red rotates two nodes' shields toward its key state; the supply lane that
    # snapped (lane-13) leaves isl-16 weak: red needs fewer steps. isl-12 is
    # captured the slow way.
    t += dt
    plan = [("isl-16", math.radians(40)), ("isl-12", math.radians(18))]
    for nid, step in plan:
        n = nodes[nid]
        while True:
            t += dt
            done = n.red_rotate(step)
            ev.append({"t": t, "type": "attack", "id": "atk-30" if nid == "isl-16" else "atk-31",
                       "src": "red-tap", "dst": nid, "kind": "breach", "fw_hp": n.fw_hp})
            ev.append(n.event(t))
            if done:
                n.team = "red"
                ev.append({"t": t, "type": "capture", "id": nid, "by": "red"})
                ev.append(n.event(t))
                break
    return ev, max_err


# --- Validation --------------------------------------------------------------
REQUIRED = {
    "node": {"t", "type", "id", "team", "shieldState", "fw_hp", "spoke", "angle"},
    "link": {"t", "type", "id", "from", "to", "enc", "err", "state"},
    "scan": {"t", "type", "id", "src", "dst", "result"},
    "attack": {"t", "type", "id", "src", "dst", "kind"},
    "capture": {"t", "type", "id", "by"},
}


def validate_event(e):
    """Return list of problems (empty if event matches the v1 schema)."""
    p = []
    ty = e.get("type")
    if ty not in REQUIRED:
        return [f"unknown type {ty!r}"]
    missing = REQUIRED[ty] - e.keys()
    if ty == "link" and missing and missing <= {"from", "to"}:
        missing = set()   # schema sample allows partial link updates
    if missing:
        p.append(f"missing {sorted(missing)}")
    if not isinstance(e.get("t"), int):
        p.append("t must be int unix seconds")
    if ty == "node":
        if e["team"] not in ("neutral", "red", "blue"): p.append("bad team")
        s = e["shieldState"]
        if not (isinstance(s, list) and len(s) == 2): p.append("shieldState must be [theta,phi]")
        elif not (0 <= s[0] <= math.pi + 1e-9 and 0 <= s[1] <= 2 * math.pi + 1e-9): p.append("angles out of range")
        if not (isinstance(e["fw_hp"], int) and 0 <= e["fw_hp"] <= MAX_FW_HP): p.append("fw_hp range")
        if e["spoke"] not in ("prime", "live"): p.append("bad spoke")
        if not (isinstance(e["angle"], int) and 0 <= e["angle"] <= 359): p.append("angle range")
    if ty == "link":
        if e.get("enc") not in (None, "bb84"): p.append("enc must be bb84")
        if not (0.0 <= e.get("err", 0) <= 1.0): p.append("err range")
        if e.get("state") not in ("open", "aborted"): p.append("bad state")
        if e.get("state") == "aborted" and e["err"] < ABORT_QBER: p.append("aborted below 0.11")
        if e.get("state") == "open" and e["err"] >= ABORT_QBER: p.append("open at/above 0.11")
    if ty == "attack":
        if e["kind"] not in ("tap", "breach"): p.append("bad attack kind")
        if e["kind"] == "tap" and "err" not in e: p.append("tap needs err")
        if e["kind"] == "breach" and "fw_hp" not in e: p.append("breach needs fw_hp")
    if ty == "capture" and e["by"] not in ("red", "blue"): p.append("bad by")
    return p


def validate_file(path):
    bad = n = 0
    for ln, line in enumerate(open(path), 1):
        if not line.strip():
            continue
        n += 1
        try:
            e = json.loads(line)
        except json.JSONDecodeError as ex:
            print(f"line {ln}: not JSON ({ex})"); bad += 1; continue
        probs = validate_event(e)
        if probs:
            print(f"line {ln}: {probs}"); bad += 1
    print(f"{path}: {n} events, {bad} bad")
    return bad == 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default="bb84_lane_events.jsonl")
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--qubits", type=int, default=4096, help="qubits per lane per time step")
    ap.add_argument("--steps", type=int, default=10)
    ap.add_argument("--dt", type=int, default=2, help="seconds between steps")
    ap.add_argument("--t0", type=int, default=DEFAULT_T0)
    ap.add_argument("--stdout", action="store_true", help="write to stdout instead of file")
    ap.add_argument("--validate", metavar="FILE", help="only validate an existing JSONL file")
    a = ap.parse_args(argv)
    if a.validate:
        return 0 if validate_file(a.validate) else 1
    ev, max_err = generate(a.seed, a.qubits, a.steps, a.dt, a.t0)
    bad = [(e, p) for e in ev if (p := validate_event(e))]
    if bad:
        print("schema problems:", bad[:3], file=sys.stderr); return 1
    text = "".join(json.dumps(e, separators=(",", ":")) + "\n" for e in ev)
    if a.stdout:
        sys.stdout.write(text)
    else:
        open(a.out, "w").write(text)
        print(f"wrote {len(ev)} events to {a.out}; max measured err per lane: {max_err}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
