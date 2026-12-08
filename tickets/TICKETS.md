# Cyber War World: build tickets, batch 1 (for local Docker workers)

Owner/merger: Game Creator. Dispatcher/verifier: New Bot 14.
Rules for every ticket:
- Plain Node 22, no new npm deps unless the ticket says so. ES modules like the existing shared/*.js.
- Work on a COPY or a branch folder: write output to `tickets/out/<ticket-id>/` mirroring repo paths. Game Creator merges. Never edit files outside your ticket's list.
- Every ticket must pass `node --test test/` plus its own new test.
- Engine must stay deterministic for a given seed (no Math.random; use shared/zeta.js / seeded rng).
- No network calls, no real hacking. All cyber actions are simulated game rules.
- Hands off (another agent is editing now): shared/ai.js, ai/agent.js, CONTRIBUTING.md, docker-compose.yml, Dockerfile.

## CW-01  Unit tests for hex math
Files: test/hex.test.js (new). Cover neighbors, distance, ring/range in shared/hex.js. Done = 10+ assertions pass.

## CW-02  Unit tests for zeta seeding
Files: test/zeta.test.js (new). Load data/zeta_zeros.json; check count 1000, zero 1 = 14.134725141734693790, strictly increasing, same seed gives same sequence from shared/zeta.js. Done = tests pass.

## CW-03  Unit tests for map generator determinism
Files: test/gen.test.js (new). Same seed+size gives identical map JSON from shared/gen.js; different seed differs; sizes small/medium/large all produce connected land. Done = tests pass.

## CW-04  Rules tests: datacenter capture and hacking
Files: test/rules.test.js (new). Using shared/rules.js: army entering an enemy datacenter captures it; owned datacenters raise bot slots; firewall HP blocks a hack until 0; IDS blocks per its rule. Read rules.js to match actual function names; do not change rules.js. Done = tests pass, list any rule bugs found in tickets/out/CW-04/BUGS.md.

## CW-05  Range feed adapter tests
Files: test/rangefeed.test.js (new). Feed data/sample-range-events.jsonl and data/bloch/bb84_lane_events.jsonl through shared/rangefeed.js; assert link err >= 0.11 means aborted, capture flips team, unknown event types are ignored without crashing. Done = tests pass.

## CW-06  US datacenter data check
Files: tickets/out/CW-06/usdata-review.md. Review shared/usdata.js hub list against public knowledge of major US datacenter regions (Ashburn VA, Dallas, Silicon Valley, Chicago, Atlanta, Phoenix, Quincy WA, Des Moines, Columbus, Salt Lake, etc.). Propose corrections only, with reasons. Do not edit usdata.js.

## CW-07  Viewer: legend panel
Files: viewer/public/legend.js (new) + a 1-line include note in tickets/out/CW-07/README.md. A small legend box (colors from style.css: red #FF6B4A, blue #3DDCFF, gold #E2B15A) explaining army, datacenter, hack arc, aborted lane. Pure DOM, no frameworks.

## CW-08  Batch report formatter
Files: tools/report.js (new). Read results/*.json written by tools/batch.js and print a markdown table: matches, wins per side/doctrine, avg turns, avg datacenters held at end. Done = runs on an empty folder without crashing and on real results.

Report per ticket: files written, test output, anything unclear.
