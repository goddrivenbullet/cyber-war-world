# Cyber War World — public LIVE feed relay

A Cloudflare Worker plus one Durable Object (`LiveFeed`) that fans the live match out to the public GitHub Pages viewer.

    desktop: engine ──(local, read-only spectator socket)──▶ tools/live-publisher.js
                                                               │  outbound HTTPS POST /publish, Bearer publish token
                                                               ▼
    Cloudflare:   edge: origin + rate-limit bindings + auth + parse/rebuild ──▶ LiveFeed Durable Object (caps, kill switch, fan-out)
                                                               │  wss /live  (read-only; any client message closes the socket)
                                                               ▼
    browsers: https://goddrivenbullet.github.io/cyber-war-world/  →  "● Live (public feed)"

* The desktop only makes **outbound** HTTPS requests. No port, no Funnel, no inbound path of any kind.
* Only game state leaves the desktop: every message is rebuilt from an explicit allowlist in `tools/live-allowlist.js`, and the Worker runs the **same code** again on what it receives (it parses the JSON first, checks every decoded key and string, rebuilds, checks again, and broadcasts `JSON.stringify(rebuilt)` — never the request text).
* Nothing in this folder contains a secret. All secrets are Worker secrets (`wrangler secret put`).

## Endpoints

| Path | Who | What |
|---|---|---|
| `GET /live` (WebSocket) | browsers | Read-only fan-out. `Origin` must be exactly `ALLOWED_ORIGIN`. Edge rate limit, then per-IP limit and viewer cap in the Durable Object. A joining viewer gets the map + the recent frames. |
| `GET /status` | browsers | `{"feed":"on"|"off"}` only, answered **at the edge** with `Cache-Control: public, max-age=5`; the Durable Object is asked at most once per `STATUS_TTL_MS` per isolate. CORS limited to `ALLOWED_ORIGIN`. |
| `POST /publish` | the desktop publisher | `Authorization: Bearer <RELAY_PUBLISH_TOKEN>` (constant-time compare). Refused if an `Origin` header is present (browsers). JSON only, size caps, rate limits, parse → scan → rebuild → scan. Answers `{"ok":true,"needHello":bool}`. |
| `POST /admin/feed?enabled=0|1` | the owner (phone Shortcut) | Kill switch #2. `Authorization: Bearer <ADMIN_TOKEN>` (a different secret). 404 when `ADMIN_TOKEN` is not set. |

## Settings (`wrangler.toml` [vars], no secrets)

`FEED_ENABLED` (kill switch #1), `ALLOWED_ORIGIN`, `MAX_VIEWERS` (500), `CONNECTS_PER_MIN_PER_IP` (12, in the DO), `MAX_PUBLISH_BYTES` (512 KiB, a hello), `MAX_FRAME_BYTES` (128 KiB, a frame), `MAX_OUT_BYTES` (512 KiB per viewer message), `PUBLISH_PER_MIN` (240), `HELLO_FRAMES` (30), `STATUS_TTL_MS` (5000). Edge limits are the three `[[ratelimits]]` bindings (`CONNECT_LIMITER` 20/min per IP hash, `STATUS_LIMITER` 30/min, `PUBLISH_LIMITER` 300/min).

**Secrets (never in a file). The relay answers 503 to every request until all are present and valid:**

| Secret | Rule |
|---|---|
| `RELAY_PUBLISH_TOKEN` | 32+ chars, random. Also on the desktop (SecretStore). |
| `ADMIN_TOKEN` | 32+ chars, random, **different from the publish token** (the Worker refuses to run if equal). Lives only in Apple Passwords and the iPhone Shortcut. Never on the desktop, never held by a bot. Optional: leave unset to switch kill switch #2 off. |
| `IP_HASH_SALT` | 16+ chars, random. Nobody needs to keep it. |
| `FEED_DENY_WORDS` | comma list of private words (names, host names, tailnet name…). Same list as the publisher's. Required. |

## Deploy (needs the account owner's Cloudflare sign-in — bots do not sign in or keep credentials)

Nothing below has been run. Do it only after the security review signs off on the diff.

**Where to deploy from: the Mac mini (or another personal computer), never the gaming desktop.** The desktop only ever runs the publisher. If you deploy from any other machine, run `npx wrangler logout` when you are done.

1. **Account.** Sign in to (or create) a Cloudflare account at dash.cloudflare.com in your own browser; turn on 2FA. Choose a **neutral workers.dev subdomain** (Workers & Pages → Account details → Change): it is public in the viewer code and in every relay URL, so it must not contain your name, handle or machine names. Keep the Worker name `cyber-war-live`. Check the current plan limits first (see "CPU" below).
2. **Install the pinned tool and log in** (interactive OAuth in your own browser):

        cd relay
        npm ci                       # wrangler 4.172.1 is pinned in package.json + package-lock.json
        npx wrangler whoami || npx wrangler login

3. **Create the secrets — separately, piped straight into Cloudflare.** macOS zsh on the Mac mini. Nothing is written to a file or to shell history:

        unset HISTFILE                                           # this session writes no history
        gen() { openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n'; }
        T=$(gen); printf %s "$T" | npx wrangler secret put RELAY_PUBLISH_TOKEN
        echo "$T"        # shown ONCE: copy it into Apple Passwords as "CW relay publish token", then:
        unset T; clear
        A=$(gen); printf %s "$A" | npx wrangler secret put ADMIN_TOKEN
        echo "$A"        # shown ONCE: copy into Apple Passwords as "CW relay ADMIN token", then:
        unset A; clear
        gen | npx wrangler secret put IP_HASH_SALT               # never shown, never kept
        npx wrangler secret put FEED_DENY_WORDS                  # type the comma list at the prompt (names, host names, tailnet name)

   The three random values are generated **independently** (three separate `gen` calls). Do not reuse one for another.
4. **Deploy:** `npx wrangler deploy`. Note the URL it prints, `https://cyber-war-live.<neutral-subdomain>.workers.dev`. Then `npx wrangler logout` if this is not a machine you always keep signed in.
5. **Protections.**
   * `workers.dev` gets Cloudflare's always-on network DDoS protection. **Bot Fight Mode, WAF rules and zone rate-limiting rules exist only on a zone (custom domain).** For a small beta, workers.dev without a WAF is acceptable here because the edge Rate Limiting bindings, the per-IP limit, the viewer cap, size caps and the kill switches are all in the Worker. Add a custom domain later; then enable **Bot Fight Mode**, keep **DDoS protection** on, add rate-limit rules for `/live` and `/publish`, and add the host to the CSP and to `RELAY_HOST` in the viewer (step 6).
   * Keep **Workers Logs off** (off in wrangler.toml) and **preview URLs** disabled.
6. **Viewer:** set `RELAY_HOST` in `viewer/public/live-relay.js` to the deployed host (no scheme), **and** put the same host in the `connect-src` of the Content-Security-Policy `<meta>` in `viewer/public/index.html` (`connect-src 'self' https://HOST wss://HOST`). `npm test` fails if the two differ. **Site-rebuild checklist:** (1) the CSP `<meta>` in `viewer/public/index.html` must be present and its `connect-src` must name only `self` plus the pinned relay host; (2) rebuild the Pages site and `site-out/` (`SITE_OUT=docs node tools/build-site.js --assets-only` with a new `SITE_VERSION`, currently 15); (3) confirm `docs/index.html` and `site-out/index.html` contain the same CSP `<meta>` and the new `?v=`; (4) open `docs/` in a browser and check the console shows no CSP violation and the replay advances; (5) review, push.
7. **Write the rotation date** next to the Apple Passwords entries (see "Rotation").

### CPU (which Workers plan)

The Worker re-validates every message. Measured in Node (not on Cloudflare): a frame takes about 1–4 ms, a map ("hello", map + 2 frames) about 3–7 ms for the biggest globe. The Workers **Free** plan allows about 10 ms CPU per request, which is borderline for the largest hello; the **Paid** plan has a much higher limit. If a hello is refused for CPU on Free, either move to Paid or lower `HELLO_FRAMES`/map size. Check Cloudflare's current limits before deploying.

## Run the publisher (desktop, outbound only)

Owner: engine side (Game Creator). It reads the engine through the viewer container's read-only proxy (`ws://127.0.0.1:8090/ws`, which the desktop runs with `ENGINE_SPECTATOR=1`), or set `ENGINE_WS` to another **local** address.

The token and the deny words come from the **environment of the publisher process only**. On the desktop, in PowerShell (an encrypted per-user vault):

    Set-PSReadLineOption -HistorySaveStyle SaveNothing        # this session saves no command history
    Install-Module Microsoft.PowerShell.SecretManagement, Microsoft.PowerShell.SecretStore -Scope CurrentUser
    Register-SecretVault -Name CW -ModuleName Microsoft.PowerShell.SecretStore -DefaultVault
    # paste each value at the hidden prompt (copy from Apple Passwords; do not type them into the command line):
    Set-Secret -Name CWRelayPublish -SecureStringSecret (Read-Host -AsSecureString 'publish token')
    Set-Secret -Name CWFeedDeny     -SecureStringSecret (Read-Host -AsSecureString 'deny words (comma list)')
    # each start:
    $env:RELAY_URL = 'https://cyber-war-live.<neutral-subdomain>.workers.dev'
    $env:RELAY_PUBLISH_TOKEN = Get-Secret -Name CWRelayPublish -AsPlainText
    $env:FEED_DENY_WORDS     = Get-Secret -Name CWFeedDeny -AsPlainText
    node tools/live-publisher.js            # deletes the token variable from its own environment after reading it
    Remove-Item Env:RELAY_PUBLISH_TOKEN, Env:FEED_DENY_WORDS

* **SecretStore authentication.** The default asks for a vault password when it is unlocked, which suits starting the publisher by hand. If you make it start automatically you must register the vault with `-Authentication None` (`Set-SecretStoreConfiguration -Authentication None`), and then **any process running as that Windows user can read the secrets**. That is weaker: prefer starting the publisher by hand for the beta, and if it must auto-start use a dedicated low-privilege Windows account for it.
* If you copy a value through the clipboard, clear it afterwards and keep Windows clipboard history (Win+V) off.
* The publisher **refuses to start** without `FEED_DENY_WORDS`, or if `ADMIN_TOKEN` is present in its environment.
* Never put the token in a .env file, a compose file, a scheduled-task argument, or the command line.

### Stop the publisher

* Interactive: **Ctrl+C** (clean stop: finishes the in-flight request, exits 0).
* Background / scheduled task: `Stop-ScheduledTask -TaskName <name>` or `Stop-Process -Name node` for that process (SIGTERM → clean stop).
* If it runs in a container: `docker stop <container>`.
* Revoke it entirely: `npx wrangler secret put RELAY_PUBLISH_TOKEN` with a new random value — the old token stops working at once.

## Kill switches

1. **FEED_ENABLED** — use the admin endpoint (kill switch 2 below), or set it to `false` in wrangler.toml and redeploy with `npx wrangler deploy`. All viewer connects and publishes get 503; `/status` says off.
2. **Admin endpoint, from the iPhone** — instant, no deploy; closes every open viewer socket (code 4001), clears the cached map and blocks publishing until re-enabled. The token lives **only in Apple Passwords and this Shortcut**; the desktop and the bots never have it.

   Create two Shortcuts on the iPhone (Shortcuts app → +):
   * **"Stop live feed"** — one action, **Get Contents of URL**: URL `https://<relay-host>/admin/feed?enabled=0`, Show More → Method **POST**, Headers → `Authorization` = `Bearer <ADMIN_TOKEN pasted from Apple Passwords>`. Add **Show Result** after it (a good run shows `{"enabled":false}`).
   * **"Resume live feed"** — the same with `enabled=1`.

   Never share or export these Shortcuts (the token is inside them), keep them out of widgets/share sheets you do not control, and re-create them after every ADMIN_TOKEN rotation. The same call from a computer:

        curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "https://<relay>/admin/feed?enabled=0"

After a re-enable the first publish is answered `needHello:true` and the publisher sends a fresh map at once, so viewers do not wait for the next periodic snapshot. The viewer falls back to the replays whenever the feed is off.

## Rotation

* **RELAY_PUBLISH_TOKEN, ADMIN_TOKEN: every 90 days.** First rotation is due **90 days after the deploy date — write that date on the Apple Passwords entries and in the calendar** (a deploy on 2026-12-10 means 2027-03-10). Rotate sooner after any suspected exposure. Procedure: generate with `gen` as in step 3, `wrangler secret put`, replace the Apple Passwords entry (and re-paste into the desktop SecretStore for the publish token, the Shortcuts for the admin token), restart the publisher.
* **Cloudflare analytics API token:** expires in 60–90 days by design; re-create it before then.
* `IP_HASH_SALT` may be rotated any time (it only resets the rate-limit memory). `FEED_DENY_WORDS` whenever a new private word appears (update the desktop copy too).

## Monitoring (read-only, for the security bot)

Workers Analytics Engine dataset `cyber_war_live_feed` (binding `FEED_ANALYTICS`). Each data point: `blob1` = event, `blob2` = detail, `double1` = 1, `double2` = bytes, `double3` = viewers, `index1` = salted 16-hex IP hash (IPv6: of the /64) or the event name. **No full IP is ever written.**

| event | detail |
|---|---|
| `connect_ok` | – (viewers after connect in double3) |
| `connect_rejected` | `origin`, `disabled`, `killswitch`, `edge_rate`, `rate`, `cap` |
| `status_rejected` | `edge_rate` |
| `client_msg_closed` | a viewer sent something and was closed |
| `publish_ok` | message type; bytes |
| `publish_rejected` | `auth`, `browser`, `disabled`, `killswitch`, `size`, `rate`, `edge_rate`, `bad json`, `bad type`, `unexpected field`, `rejected: <reason>` (deny pattern, too deep, array too long, string too long, bad key …), `bad message`, `too large`, `owner length` |
| `broadcast` | bytes × viewers, viewers reached |
| `broadcast_dropped` | `size` |
| `misconfigured` | a secret is missing or invalid (the relay is answering 503) |
| `admin_rejected` / `kill_switch` | `auth` / `on`, `off` |

**Read-only access:** you create the API token yourself in the Cloudflare dashboard (My Profile → API Tokens → Create Token → custom): permission **Account → Account Analytics → Read** only, this account only, **expiry 60–90 days**. Store it in Apple Passwords. No bot holds it; share query results with the security bot, or decide with it how a read-only credential should be handled. Query:

    curl "https://api.cloudflare.com/client/v4/accounts/<account_id>/analytics_engine/sql" \
      -H "Authorization: Bearer <read-only analytics token>" \
      --data "SELECT blob1 AS event, blob2 AS detail, SUM(_sample_interval * double1) AS n FROM cyber_war_live_feed WHERE timestamp > NOW() - INTERVAL '1' HOUR GROUP BY event, detail ORDER BY n DESC"

Top abusers by hashed IP: `SELECT index1 AS iphash, SUM(_sample_interval) AS n FROM cyber_war_live_feed WHERE blob1 = 'connect_rejected' AND timestamp > NOW() - INTERVAL '1' DAY GROUP BY iphash ORDER BY n DESC LIMIT 20`.
Block rules (WAF custom rules) can be added later on a custom-domain zone.

## Tests

    cd relay && npm test           # Worker + Durable Object logic with a mocked Workers runtime (no account, no network)
    node --test test/live-publisher.test.js test/viewer-live-relay.test.js    # from the repo root; includes a localhost end-to-end run
    cd relay && npm ci && npx wrangler deploy --dry-run --outdir /tmp/out     # bundles the Worker and validates wrangler.toml; needs no login
    cd relay && npx wrangler dev --local                                      # real workerd runtime on localhost (pass fake secrets with --var)

## Limits and notes

* The per-IP connect limit in the Durable Object lives in memory (purged by an alarm every minute while it has entries) and resets if the object is evicted; the edge Rate Limiting bindings are the first layer. IPv6 clients share one budget per /64.
* The cached map is in memory too; after an eviction or a re-enable the relay answers `needHello` and the publisher sends a fresh snapshot immediately (and every `RESYNC_MS`, 60 s, as a backstop).
* `Origin` stops other websites from embedding the feed in a browser; non-browser clients can forge it. They still only get the same public, read-only game state, under the same rate and connection caps.
* The viewer page carries a Content-Security-Policy `<meta>` (self only, plus the one pinned relay host in `connect-src`). The desktop viewer server adds ws(s) to its own host so the live engine socket keeps working.
