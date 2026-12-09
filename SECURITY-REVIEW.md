# Security review: public LIVE feed (branch live-relay-review)

Status: **review package only. Nothing has been pushed, deployed, or signed in anywhere.** The viewer's relay URL is empty, so merging
this changes nothing for visitors until a reviewed relay URL is set.

Revision 2: fixes for the review of the first commit (**APPROVE WITH FIXES**). The section "Review fixes: ID → code" at the end maps each finding to its code and test.

## What changed

| File | Role |
|---|---|
| `relay/worker.js` | Cloudflare Worker (front door: origin, auth, size, type checks) + `LiveFeed` Durable Object (rate limits, caps, kill switch, fan-out) |
| `relay/wrangler.toml` | Worker config. Vars only, **no secrets**. Workers Logs off. Analytics Engine binding. |
| `relay/README.md` | Deploy steps that need the owner's Cloudflare sign-in, secret handling, kill switches, monitoring queries, how to stop the publisher |
| `relay/package.json`, `relay/package-lock.json` | wrangler pinned to an exact version (4.172.1), Node ≥ 22, `npm ci` + `npm test` / `npm run deploy` scripts |
| `relay/test/worker.test.mjs` | 30 tests of the Worker/DO with a mocked Workers runtime |
| `tools/live-allowlist.js` | The explicit field allowlist + deny-pattern guard. The only code that decides what may leave the desktop |
| `tools/live-publisher.js` | Outbound-only publisher: local spectator socket → allowlist → HTTPS POST to the relay |
| `test/live-publisher.test.js` | 15 tests incl. a localhost end-to-end run (fake engine socket → publisher → worker → viewer socket) |
| `viewer/public/live-relay.js` | Fixed, validated relay URL (empty default) + feed limits |
| `viewer/public/app.js` | "● Live (public feed)" option reusing the existing live code path; fallback to replays |
| `viewer/public/index.html`, `tools/build-site.js` | Load / ship `live-relay.js` |
| `test/viewer-live-relay.test.js` | 9 tests of the viewer side (pinned relay host, CSP, no inline scripts, spawn test of the viewer server) |

`engine/server.js` and `shared/` are **not modified**. `viewer/server.js` has one small change (L6, below): it adds the page's own ws/wss host to the CSP `connect-src` when it serves `index.html`. `docs/` (the published Pages copy) is not rebuilt.

## Requirement → code

### Architecture
| Requirement | Where |
|---|---|
| Desktop only pushes outward | `tools/live-publisher.js`: only `fetch(POST)` to `RELAY_URL/publish` and a client WebSocket to a **local** engine address (`config()` refuses non-local `ENGINE_WS`). It never listens on a port and never sends on the engine socket (test "never sends anything upstream to the engine"). |
| Cloudflare Worker + Durable Object fan-out | `relay/worker.js` `default.fetch` → `LiveFeed` (WebSocket Hibernation API, one global instance) |
| Pages viewer subscribes read-only | `viewer/public/app.js` `connectLive(RELAY)` only receives; no `send` anywhere (test). Worker closes any viewer that sends: `LiveFeed.webSocketMessage` → close 1008 (test). |
| No inbound access, no Funnel, no open ports | Nothing in this diff opens a port or touches Tailscale config. The relay never connects to the desktop. Turning the existing Funnel off is a separate desktop change (see decisions). |
| Viewer/feed never reference desktop-*, tail*, 100.x, home IP | Diff grep (below) — only appear inside deny regexes and negative test fixtures. The shared validator (`tools/live-allowlist.js`, used by the publisher **and** the Worker) NFKC-normalises every string and key and rejects any message containing an IPv4/IPv6 literal, `*.ts.net`, `tail<hex>`, `desktop-<x>`, localhost/.local/.lan, URLs, Windows/Unix paths, secret words. Viewer `live-relay.js` refuses those hosts as relay URLs. |

### Feed content
| Requirement | Where |
|---|---|
| Game state only, built from an explicit allowlist | `tools/live-allowlist.js` `toPublic()`: rebuilds `hello` (`metaOf`, `mapOf`, `frameOf`), `frame`, `end` field by field; every number clamped, every string length-capped and charset-checked (`word`/`ident`); unknown fields and unknown event kinds dropped. Engine objects are never passed through. |
| No logs, paths, hostnames, prompts/system messages, tokens | `compute` (CPU/GPU/model telemetry) and `show` (fighter online status) are never published. In-game narrative lines (`frame.log`, e.g. "RED army seizes Reno NV") are kept only if they are plain game text and pass the deny guard. Scenario `sources` (URLs) and `commanders` are dropped. Final `serialise()` scans the whole message and drops it on any deny hit. Optional `FEED_DENY_WORDS` env adds private words without writing them in the repo. Test "allowlist drops everything that is not game state" injects hostnames, tailnet names, 100.x, paths, prompts, debug/token fields and checks none survive. Test "allowlist rebuilds every replay" proves all 12 shipped replays (US, fractal, warfront, globe stage 4/5, historical) round-trip losslessly, so the viewer still draws everything. |

### Auth
| Requirement | Where |
|---|---|
| Publish token, constant-time compare against a Worker secret | `worker.js` `/publish`: `safeEqual(bearer(req), env.RELAY_PUBLISH_TOKEN)` — SHA-256 both sides then `crypto.subtle.timingSafeEqual` (XOR fallback in tests). Secret unset or < 32 chars ⇒ the whole Worker answers 503 (`configError`, fail closed; test). |
| Secret via wrangler secret, never in wrangler.toml | `wrangler.toml` has only vars; README step 3 pipes a CSPRNG value into `wrangler secret put`. |
| Publisher reads token from env only; never committed/hardcoded/in viewer/in a file | `live-publisher.js` `config(process.env)`; token kept in a closure, only in the `Authorization` header, `redirect: 'error'` so it can't follow a redirect elsewhere, `delete process.env.RELAY_PUBLISH_TOKEN` after reading. Test asserts no file writes, no argv, no logging of the token, token not in bodies. |
| Viewers need no auth and can't send upstream | `/live` needs no credential; `webSocketMessage` closes on any client frame (test). `/publish` refuses any request that carries an `Origin` header (browsers) (test). |

### Abuse protection
| Requirement | Where |
|---|---|
| Per-IP rate limit on connects | `LiveFeed.rateOk`: `CONNECTS_PER_MIN_PER_IP` (12) per salted IP hash, sliding 60 s (test). Edge layer first: Workers Rate Limiting bindings in front of the Durable Object (M3). |
| Cap on concurrent viewers | `MAX_VIEWERS` (500) → 503 (test) |
| Message size cap, publish and outbound | `MAX_PUBLISH_BYTES` (Content-Length and streamed byte count, 413) and `MAX_FRAME_BYTES` (128 KiB per frame) and `MAX_OUT_BYTES` (every broadcast and join message; oversize dropped / hello frames trimmed) (test). Publisher trims hello frames under `RELAY_MAX_BYTES`; viewer ignores messages over 600 000 chars. |
| Publish rate limit | `PUBLISH_PER_MIN` (240) → 429 with Retry-After (test); publisher honours it. |
| CORS and Origin check limited to https://goddrivenbullet.github.io | `/live`: exact `Origin` match else 403, missing Origin = 403 (test). `/status`: `Access-Control-Allow-Origin` is that origin only; other origins 403 (test). `/publish`, `/admin`: no CORS at all. |
| Bot Fight Mode / DDoS documented | README step 5 — including that Bot Fight Mode/WAF/rate-limit rules require a custom domain on a zone; workers.dev only has the always-on network DDoS layer. |

### Kill switch
| Requirement | Where |
|---|---|
| One relay flag that stops the feed | (1) `FEED_ENABLED` var: anything but `"true"` ⇒ /live and /publish 503, /status "off" (test). (2) `POST /admin/feed?enabled=0` with the separate `ADMIN_TOKEN` secret: persisted in DO storage, closes every viewer (4001), blocks publishes until `enabled=1` (test); the publish token cannot use it (test). |
| How to stop the publisher | README "Stop the publisher": Ctrl+C / SIGTERM (clean stop, test), Stop-ScheduledTask / Stop-Process, docker stop, or rotate the Worker secret to revoke. Publisher pauses itself on 503 (feed off) and on 401. |
| Viewer falls back when off | `app.js` `relayIsOn()` checks `/status` before connecting; `relayClosed()` loads the default replay and retries with backoff (5 s → 5 min; 60 s base after a 4001). |

### Monitoring
| Requirement | Where |
|---|---|
| Read-only analytics view | Workers Analytics Engine dataset `cyber_war_live_feed` (`metric()` in worker.js); read with an API token scoped **only** to Account Analytics: Read; SQL queries in README. |
| Counters recorded | connect_ok, connect_rejected{origin, disabled, killswitch, rate, cap}, client_msg_closed, publish_ok{type, bytes}, publish_rejected{auth, browser, disabled, killswitch, size, rate, bad json, bad type, unexpected field, bad hello, bad frame, deny pattern}, broadcast{bytes, viewers}, broadcast_dropped{size}, admin_rejected, kill_switch{on, off} |
| Never log full viewer IPs | `ipHash()`: SHA-256(IP_HASH_SALT + IP), first 16 hex; the raw IP is only read inside that function. No `console.log` anywhere in the Worker; Workers Logs disabled in wrangler.toml (invocation logs can carry request headers). Test checks analytics points contain no IP. |

## Self-review results

* **Diff grep** for Tailscale CGNAT addresses, the desktop's real tailnet name and host name, `ts.net`, the owner's first and last name, the desktop's folder name, the mail domain: no real hits. The only matches are the deny regexes themselves and **fake** negative-test fixtures (`203.0.113.9`, `box.tail1234.ts.net`, `desktop-abc123`). The real tailnet name, desktop host name and the owner's name appear nowhere in the diff.
* **Secret scan:** gitleaks 8.21.2 over the branch's commits (`origin/main..live-relay-review`) and over the new files: no leaks. Manual grep for key/token/secret assignments: only test-only placeholder tokens (`'T'.repeat(48)`, `'a'.repeat(40)`).
* **Tests:** root `npm test` 204/204 pass; `relay` `npm test` 30/30 pass. (On one earlier full run `test/upgrades-engine.test.js`, an engine test this change does not touch, timed out under load; it passes alone in about 6 s and the full suite passed on re-run.)
* Commit author is "Grok Bot <noreply@users.noreply.github.com>" so the commit metadata carries no personal name.

## Residual risks / notes for the reviewer

* `Origin` is a browser control; scripts can forge it. They only get the same public game state, under the connect/viewer caps.
* DO-memory rate limits reset on eviction and are now only the second layer; the first is the Workers Rate Limiting binding, which is per Cloudflare location and approximate. A WAF / zone rule needs a custom domain (later; workers.dev with no WAF is accepted for a small beta).
* Fighter labels (`meta.red/blue`, `meta.names`, e.g. "Windows", "macOS") are published as match names. If any label is a real machine name, add it to `FEED_DENY_WORDS` or rename it in the show config.
* The viewer "Live (public feed)" path has been exercised in real headless Chrome only against local servers (Pages build and desktop viewer: 0 CSP violations) and in a local `wrangler dev` (workerd) run. Nothing has run against a deployed relay (none exists yet), so the relay-host `connect-src` entry is only unit-tested.
* Workers Free has ~10 ms CPU per request; re-validating a big hello can exceed that. The publisher therefore sends the map plus 2 frames, and the relay keeps the recent frames itself. Use Workers Paid if `exceededCpu` shows up in metrics.
* `/status` uses a per-isolate TTL cache (the Cache API does not work on workers.dev), so each isolate wakes the Durable Object at most once per 5 s.
* Who holds a read-only analytics credential for a monitoring bot is undecided. The README says the owner creates it (Account Analytics: Read only, 60–90 day expiry) and keeps it in his password manager; no bot holds it.
* Deviation from the review's literal domain regex: a bare decimal like `2.58` is allowed (a domain-like token needs a letters-only last label of ≥2 chars), otherwise every in-game design line (`cost 2.58`) would be dropped. Digit-and-dot runs that look like IPs/versions, hex and integer IPs, and spaced IPs are still rejected.

## Review fixes: ID → code

Tests: W = `relay/test/worker.test.mjs`, P = `test/live-publisher.test.js`, V = `test/viewer-live-relay.test.js`. "Allowlist" = `tools/live-allowlist.js`.

| ID | Finding | Fix | Where |
|---|---|---|---|
| **M1** | Worker scanned raw text, so JSON escapes (`desktop\u002d…`, `ts\u002enet`, `100\u002e84…`, `http\u003a`, `\u0074oken`) bypassed the deny regexes, and the raw text was rebroadcast | The Worker does `JSON.parse` first, then `vetPublished()`: `scanTree()` walks every key and string (NFKC, deny checks on the decoded value; depth/array/string/key/node caps in `LIM`), then the message is **rebuilt** by the shared allowlist `toPublic()` and only `JSON.stringify` of that is broadcast. The raw text is never forwarded. | `relay/worker.js` `vetPublished`; Allowlist `scanTree`, `LIM`, `serialise`; W: "M1: every escaped spelling…", "control", "unknown/nested keys", "JSON.stringify of the rebuilt message", "NFKC", "depth, array length and string length"; P: shared tree scan |
| **M2** | Publisher filter bypasses (fullwidth, dotted domains, `<name>s-mac-mini`, spaced/hex IPs); private words optional; free terrain; `p.name` text in `frame.log` | NFKC then a Latin/ASCII allow set; `DENY` rejects domain-like `\w+(\.\w+)+` with a letters-only last label (see deviation), any digit-and-dot run, spaced, hex and integer IPs, `desktop-`/`laptop-`/`win-`, `*s-mac-mini`/`-macbook` host shapes, ts.net/tail*, URLs, paths, secret words. `FEED_DENY_WORDS` is **required** (publisher refuses to start when empty; words are also matched with letters spread or squashed). Terrain must match `/^[.pfmdu]*$/`. `logOf()` lets only design-announcement lines through, **templated** (`DESIGN_LOG`) with the name reduced to plain alphanumerics by `plainName()`; all other log lines must be plain game text. `shared/` untouched (upstream now also whitelists names, commit 9c2cdf4). | Allowlist `nfkc`, `DENY`, `setExtraDeny`, `denyHit`, `plainName`, `DESIGN_LOG`, `logOf`; `tools/live-publisher.js` `config()`; P: "M2: bypasses…", "terrain alphabet", "design names… log lines rebuilt from a template", "env rules"; all 12 shipped replays still round-trip |
| **M3** | `/status` woke the DO on every call; DO-only limits | `/status` is answered at the edge from a per-isolate cache (`STATUS_TTL_MS`, default 5000) with `Cache-Control: max-age=5`; Workers Rate Limiting bindings `CONNECT_LIMITER`, `STATUS_LIMITER`, `PUBLISH_LIMITER` sit in front of the DO for `/live`, `/status`, `/publish` (admin shares the status limiter); the DO limits remain as a second layer. | `relay/worker.js` `edgeAllowed`, `statusCache`; `relay/wrangler.toml` `[[ratelimits]]`; W: "M3: /status is answered at the edge", "M3: the Rate Limiting binding sits in front of the DO" |
| **M4** | Empty salt allowed | `configError()`: `IP_HASH_SALT` must be ≥16 chars (tokens ≥32), otherwise every path answers 503. | `relay/worker.js` `configError`; W: "M4…" and "missing or short publish token, or missing FEED_DENY_WORDS" |
| **L1** | ADMIN_TOKEN could equal the publish token | `configError()` fails closed when equal or short; the publisher refuses to start if `ADMIN_TOKEN` is in its environment at all. | `relay/worker.js`, `tools/live-publisher.js` `config()`; W "L1…", P "env rules" |
| **L2** | IPv6 users could rotate addresses inside a /64 | `ipKey()` collapses IPv6 to its /64 before salted hashing. | `relay/worker.js` `ipKey`, `ipHash`; W "ip hash is salted…" |
| **L3** | Connect-rate map grew without bound | DO `alarm()` purges expired entries. | `LiveFeed.alarm`; W "L3…" |
| **L4** | Join message rebuilt per viewer | `joinCache`, invalidated on a new map, frame or kill-switch change. | `LiveFeed` join path; W "L4…" |
| **L5** | No resync after re-enable | After a re-enable the relay's next `/publish` answers `needHello` and the publisher sends a fresh map at once (`snapshot()`). README corrected. | `relay/worker.js`; `tools/live-publisher.js` `snapshot`; W "kill switch 2…L5", P "L5…" |
| **L6** | No CSP; any `*.workers.dev` accepted as relay | Meta CSP in `viewer/public/index.html`: `default-src 'none'; script-src 'self'; …; connect-src 'self'` plus the one pinned relay host. `RELAY_HOST` in `live-relay.js` is a placeholder until deploy (any other host is refused). The desktop viewer needs ws to its own origin, so `viewer/server.js` adds `ws(s)://<Host>` to `connect-src` when serving `index.html` (older Safari does not match `'self'` for ws). | `viewer/public/live-relay.js`, `index.html`, `viewer/server.js`; V: pinned host, CSP structure, no inline scripts, spawn test. Real headless Chrome (`/workspace/review/csp-browser-check.js`): Pages build loads a replay, desktop viewer shows LIVE, 0 CSP violations; negative control shows violations |
| **L7** | `fit()` outside the try/catch; `setTimeout(pump)` pile-up during pauses | `fit()` runs inside the try/catch; `later()` keeps ONE pending pump timer however often `pump()` runs. | `tools/live-publisher.js` `later`, `pump`; P "L7…" |
| **L8** | Unpinned wrangler; README gaps | `relay/package.json` pins wrangler 4.172.1 (lockfile included, Node ≥ 22, `npm ci`). README: neutral workers.dev subdomain; deploy from the Mac mini or run `wrangler logout` afterwards, never from the gaming desktop. | `relay/package.json`, `relay/README.md` |
| **L9** | No per-frame cap | `MAX_FRAME_BYTES` = 131072 on the relay; `RELAY_MAX_FRAME_BYTES` default 131072 in the publisher (hello keeps its own cap). | `relay/worker.js`, `relay/wrangler.toml`, `tools/live-publisher.js`; W "publish size cap (hello), frame cap (L9)…" |

### Token handoff (README)
Publish token, admin token and salt are generated separately (zsh, `unset HISTFILE` first). On the desktop the publish token goes through PowerShell SecretManagement/SecretStore via `Read-Host -AsSecureString` with PSReadLine history disabled for that session; `-Authentication None` is documented as weaker for auto-start. A rotation date is set (90 days). The owner creates the analytics token himself (Account Analytics: Read only, 60–90 day expiry) and stores it in his password manager. `ADMIN_TOKEN` lives only in the password manager and an iPhone kill-switch Shortcut (HTTPS POST `/admin/feed?enabled=0`, Bearer header); it never goes on the desktop and no bot holds it.

### Verification beyond unit tests
* `wrangler deploy --dry-run` bundles the Worker (it imports the shared CommonJS allowlist; esbuild handles it).
* `/workspace/review/local-workerd-check.js`: a local `wrangler dev --local` (workerd) run. All escape forms → 422; auth, origin, read-only and kill-switch flows pass; `needHello` returns after re-enable.
* Real headless Chrome through CDP (see L6).

## Second review fixes (R1–R4, L5)

Base change (R2): the branch now sits on the local scrub commit **ba8eb9f** (`scrub-private-hosts`, rebased onto origin/main `2870414`; not pushed), so the tree no longer carries the Tailscale hostname, CGNAT addresses, the private Windows folder paths or the owner's name. All branch commits use the neutral author `cyber-war-world bot <bot@users.noreply.github.com>`. The `com.botforge.*` launchd labels and the `CyberBot Ollama` task name are intentionally left as they are.

| ID | Finding | Fix | Where |
|---|---|---|---|
| **R2** | Relay branch was based on origin/main, which still had private host names | Rebased `scrub-private-hosts` onto origin/main (nothing new to re-scrub), then rebased the two relay commits onto it and reset their author to the neutral identity. Removed the relay's own CGNAT-range regex (redundant: any dotted IPv4 is already denied) and changed the fake CGNAT test fixtures (`100.x`) to `192.168.x` / `203.0.113.x`, so the leak grep over the whole tree is clean. | branch history; `tools/live-allowlist.js`; tests |
| **R1** | Global `PUBLISH_LIMITER` key `publisher` ran before the token check, so unauthenticated POSTs could starve the publisher with 429s | `/publish` now verifies the bearer token first (constant-time). A failed/absent token is limited per salted IP hash on key `bad:<ip hash>` (429 for that IP only) and otherwise answered 401. The global `publisher` bucket is spent only after auth succeeds. | `relay/worker.js` `/publish`; `relay/wrangler.toml` comment; W: "R1: a flood of bad-token POSTs is limited per IP and never causes 429 for a valid-token publish" |
| **R3** | `scanTree` skipped numbers; event `from`/`to`/`t`, seeds and stats were not clamped, so an integer IPv4 could ride along | Seeds (`meta.seed`, `map.seed`, `map.params.seed`) are clamped to 0..99999999 (8 digits). Event numbers are clamped per field (`EV_RANGE`: cells 0..20000, ids up to 1e7), stats to 0..1e7, params/scenario numbers to 0..1e6, unit/fort ids from 1e9 to 1e7. `scanTree` now rejects any number with absolute value >= 1e8 ("big number"), so both the publisher's `serialise` and the Worker's `vetPublished` refuse it. 1683351328 is rejected by the Worker (422) and clamped by the publisher rebuild. All 12 shipped replays still rebuild unchanged apart from key order. | `tools/live-allowlist.js` `seedNum`, `EV_RANGE`, `scanTree`; P: "R3: integer-IPv4-sized numbers…"; W: "R3: a published message carrying an integer-IPv4-sized number…" |
| **R4** | `docs/index.html` (GitHub Pages) had no CSP | Rebuilt `docs/` and `site-out/` with `SITE_OUT=… node tools/build-site.js --assets-only`; both now carry the same CSP meta as `viewer/public/index.html` (`connect-src 'self'`; the pinned relay host is still an empty placeholder). This also brought the live-feed viewer code (`app.js`, `live-relay.js`) into `docs/` and `site-out/`, which had not been rebuilt since the relay work. Site cache-bust bumped **14 → 15** (`SITE_VERSION` default and `viewer/public/index.html`). Site-rebuild checklist added to `relay/README.md` step 6. Headless Chrome on `docs/`: 0 CSP problems, replay turn advanced T2 → T5. | `docs/index.html`, `site-out/index.html`, `tools/build-site.js`, `relay/README.md`; V: "R4: the Pages site (docs/) and site-out/ carry the same CSP meta…" |
| **L5** | README and wrangler.toml said to edit `FEED_ENABLED` in the dashboard | Both now say: use the admin endpoint (`POST /admin/feed?enabled=0`), or set it to false and redeploy. | `relay/README.md` Kill switches, `relay/wrangler.toml` |
