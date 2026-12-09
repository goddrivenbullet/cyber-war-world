# Security review: public LIVE feed (branch live-relay-review)

Status: **review package only. Nothing has been pushed, deployed, or signed in anywhere.** The viewer's relay URL is empty, so merging
this changes nothing for visitors until a reviewed relay URL is set.

## What changed

| File | Role |
|---|---|
| `relay/worker.js` | Cloudflare Worker (front door: origin, auth, size, type checks) + `LiveFeed` Durable Object (rate limits, caps, kill switch, fan-out) |
| `relay/wrangler.toml` | Worker config. Vars only, **no secrets**. Workers Logs off. Analytics Engine binding. |
| `relay/README.md` | Deploy steps that need the owner's Cloudflare sign-in, secret handling, kill switches, monitoring queries, how to stop the publisher |
| `relay/test/worker.test.mjs` | 17 tests of the Worker/DO with a mocked Workers runtime |
| `tools/live-allowlist.js` | The explicit field allowlist + deny-pattern guard. The only code that decides what may leave the desktop |
| `tools/live-publisher.js` | Outbound-only publisher: local spectator socket → allowlist → HTTPS POST to the relay |
| `test/live-publisher.test.js` | 8 tests incl. a localhost end-to-end run (fake engine socket → publisher → worker → viewer socket) |
| `viewer/public/live-relay.js` | Fixed, validated relay URL (empty default) + feed limits |
| `viewer/public/app.js` | "● Live (public feed)" option reusing the existing live code path; fallback to replays |
| `viewer/public/index.html`, `tools/build-site.js` | Load / ship `live-relay.js` |
| `test/viewer-live-relay.test.js` | 6 tests of the viewer side |

`engine/server.js` and `viewer/server.js` are **not modified**. `docs/` (the published Pages copy) is not rebuilt.

## Requirement → code

### Architecture
| Requirement | Where |
|---|---|
| Desktop only pushes outward | `tools/live-publisher.js`: only `fetch(POST)` to `RELAY_URL/publish` and a client WebSocket to a **local** engine address (`config()` refuses non-local `ENGINE_WS`). It never listens on a port and never sends on the engine socket (test "never sends anything upstream to the engine"). |
| Cloudflare Worker + Durable Object fan-out | `relay/worker.js` `default.fetch` → `LiveFeed` (WebSocket Hibernation API, one global instance) |
| Pages viewer subscribes read-only | `viewer/public/app.js` `connectLive(RELAY)` only receives; no `send` anywhere (test). Worker closes any viewer that sends: `LiveFeed.webSocketMessage` → close 1008 (test). |
| No inbound access, no Funnel, no open ports | Nothing in this diff opens a port or touches Tailscale config. The relay never connects to the desktop. Turning the existing Funnel off is a separate desktop change (see decisions). |
| Viewer/feed never reference desktop-*, tail*, 100.x, home IP | Diff grep (below) — only appear inside deny regexes and negative test fixtures. Publisher deny guard `denyHit()` and Worker `DENY` reject any message containing an IPv4/IPv6 literal, `*.ts.net`, `tail<hex>`, `desktop-<x>`, localhost/.local/.lan, URLs, Windows/Unix paths, secret words. Viewer `live-relay.js` refuses those hosts as relay URLs. |

### Feed content
| Requirement | Where |
|---|---|
| Game state only, built from an explicit allowlist | `tools/live-allowlist.js` `toPublic()`: rebuilds `hello` (`metaOf`, `mapOf`, `frameOf`), `frame`, `end` field by field; every number clamped, every string length-capped and charset-checked (`word`/`ident`); unknown fields and unknown event kinds dropped. Engine objects are never passed through. |
| No logs, paths, hostnames, prompts/system messages, tokens | `compute` (CPU/GPU/model telemetry) and `show` (fighter online status) are never published. In-game narrative lines (`frame.log`, e.g. "RED army seizes Reno NV") are kept only if they are plain game text and pass the deny guard. Scenario `sources` (URLs) and `commanders` are dropped. Final `serialise()` scans the whole message and drops it on any deny hit. Optional `FEED_DENY_WORDS` env adds private words without writing them in the repo. Test "allowlist drops everything that is not game state" injects hostnames, tailnet names, 100.x, paths, prompts, debug/token fields and checks none survive. Test "allowlist rebuilds every replay" proves all 12 shipped replays (US, fractal, warfront, globe stage 4/5, historical) round-trip losslessly, so the viewer still draws everything. |

### Auth
| Requirement | Where |
|---|---|
| Publish token, constant-time compare against a Worker secret | `worker.js` `/publish`: `safeEqual(bearer(req), env.RELAY_PUBLISH_TOKEN)` — SHA-256 both sides then `crypto.subtle.timingSafeEqual` (XOR fallback in tests). Secret unset or < 32 chars ⇒ every publish is 401 (test). |
| Secret via wrangler secret, never in wrangler.toml | `wrangler.toml` has only vars; README step 3 pipes a CSPRNG value into `wrangler secret put`. |
| Publisher reads token from env only; never committed/hardcoded/in viewer/in a file | `live-publisher.js` `config(process.env)`; token kept in a closure, only in the `Authorization` header, `redirect: 'error'` so it can't follow a redirect elsewhere, `delete process.env.RELAY_PUBLISH_TOKEN` after reading. Test asserts no file writes, no argv, no logging of the token, token not in bodies. |
| Viewers need no auth and can't send upstream | `/live` needs no credential; `webSocketMessage` closes on any client frame (test). `/publish` refuses any request that carries an `Origin` header (browsers) (test). |

### Abuse protection
| Requirement | Where |
|---|---|
| Per-IP rate limit on connects | `LiveFeed.rateOk`: `CONNECTS_PER_MIN_PER_IP` (12) per salted IP hash, sliding 60 s (test). Durable layer: zone rate-limiting rule (README step 5). |
| Cap on concurrent viewers | `MAX_VIEWERS` (500) → 503 (test) |
| Message size cap, publish and outbound | `MAX_PUBLISH_BYTES` (Content-Length and streamed byte count, 413) and `MAX_OUT_BYTES` (every broadcast and join message; oversize dropped / hello frames trimmed) (test). Publisher trims hello frames under `RELAY_MAX_BYTES`; viewer ignores messages over 600 000 chars. |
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

* **Diff grep** for 100.64/10 addresses, the desktop's real tailnet name and host name, `ts.net`, the owner's first and last name, the desktop's folder name, the mail domain: no real hits. The only matches are the deny regexes themselves and **fake** negative-test fixtures (`100.101.102.103`, `box.tail1234.ts.net`, `desktop-abc123`). The real tailnet name, desktop host name and the owner's name appear nowhere in the diff.
* **Secret scan:** gitleaks 8.21.2 over the branch's commits (`origin/main..live-relay-review`) and over the new files: no leaks. Manual grep for key/token/secret assignments: only test-only placeholder tokens (`'T'.repeat(48)`, `'a'.repeat(40)`).
* **Tests:** root `npm test` 176/176 pass (162 existing + 14 new); `relay` `npm test` 17/17 pass.
* Commit author is "Grok Bot <noreply@users.noreply.github.com>" so the commit metadata carries no personal name.

## Residual risks / notes for the reviewer

* `Origin` is a browser control; scripts can forge it. They only get the same public game state, under the connect/viewer caps.
* DO-memory rate limits reset on eviction; the zone rate-limit rule is the durable layer (needs a custom domain).
* Fighter labels (`meta.red/blue`, `meta.names`, e.g. "Windows", "macOS") are published as match names. If any label is a real machine name, add it to `FEED_DENY_WORDS` or rename it in the show config.
* The viewer "Live (public feed)" path has syntax/unit checks but has not been exercised in a real browser against a deployed relay (none exists yet).
