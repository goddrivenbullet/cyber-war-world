# Cyber War World — public LIVE feed relay

A Cloudflare Worker plus one Durable Object (`LiveFeed`) that fans the live match out to the public GitHub Pages viewer.

    desktop: engine ──(local, read-only spectator socket)──▶ tools/live-publisher.js
                                                               │  outbound HTTPS POST /publish, Bearer publish token
                                                               ▼
    Cloudflare:                       Worker (auth, size, origin checks) ──▶ LiveFeed Durable Object (rate limits, caps, fan-out)
                                                               │  wss /live  (read-only; any client message closes the socket)
                                                               ▼
    browsers: https://goddrivenbullet.github.io/cyber-war-world/  →  "● Live (public feed)"

* The desktop only makes **outbound** HTTPS requests. No port, no Funnel, no inbound path of any kind.
* Only game state leaves the desktop: every message is rebuilt from an explicit allowlist in `tools/live-allowlist.js`.
* Nothing in this folder contains a secret. All secrets are Worker secrets (`wrangler secret put`).

## Endpoints

| Path | Who | What |
|---|---|---|
| `GET /live` (WebSocket) | browsers | Read-only fan-out. `Origin` must be exactly `ALLOWED_ORIGIN`. Per-IP connect rate limit, concurrent viewer cap. A joining viewer gets the map + last `HELLO_FRAMES` frames. |
| `GET /status` | browsers | `{"feed":"on"|"off"}` only. CORS limited to `ALLOWED_ORIGIN`. |
| `POST /publish` | the desktop publisher | `Authorization: Bearer <RELAY_PUBLISH_TOKEN>` (constant-time compare). Refused if an `Origin` header is present (browsers). JSON only, `MAX_PUBLISH_BYTES`, `PUBLISH_PER_MIN`, type/field allowlist, deny patterns. |
| `POST /admin/feed?enabled=0|1` | the owner | Kill switch #2. `Authorization: Bearer <ADMIN_TOKEN>` (a different secret). 404 when `ADMIN_TOKEN` is not set. |

## Settings (`wrangler.toml` [vars], no secrets)

`FEED_ENABLED` (kill switch #1), `ALLOWED_ORIGIN`, `MAX_VIEWERS` (500), `CONNECTS_PER_MIN_PER_IP` (12), `MAX_PUBLISH_BYTES` / `MAX_OUT_BYTES` (512 KiB), `PUBLISH_PER_MIN` (240), `HELLO_FRAMES` (30).

Secrets (never in a file): `RELAY_PUBLISH_TOKEN` (required), `ADMIN_TOKEN` (optional, enables kill switch #2), `IP_HASH_SALT` (optional; without it a random per-instance salt is used).

## Deploy (needs the account owner's Cloudflare sign-in — bots do not sign in or keep credentials)

Nothing below has been run. Do it only after the security review signs off on the diff.

1. **Account.** The owner signs in to (or creates) a Cloudflare account at dash.cloudflare.com in his own browser. Turn on 2FA. The Workers Free plan is enough for SQLite-backed Durable Objects; check the current plan limits for Durable Objects and Analytics Engine on the pricing page before deploying.
2. **Wrangler login on the machine that deploys** (the owner's own computer, interactive OAuth in his browser):

        cd relay
        npx wrangler@latest login
        npx wrangler@latest whoami

3. **Secrets, created and piped straight into Cloudflare — no file, no clipboard history.** PowerShell 7 example:

        $b = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes(36); $t = [Convert]::ToBase64String($b).Replace('+','-').Replace('/','_')
        $t | npx wrangler secret put RELAY_PUBLISH_TOKEN
        # Store the same value in the desktop's OS secret store for the publisher (see "Run the publisher"), then:
        Remove-Variable t, b

   Repeat with fresh random values for `ADMIN_TOKEN` (keep it in the owner's password manager only) and `IP_HASH_SALT` (nobody needs to keep it).
   `wrangler secret put` also accepts the value at an interactive prompt.
4. **Deploy:** `npx wrangler deploy`. Note the URL it prints, `https://cyber-war-live.<subdomain>.workers.dev`.
5. **Dashboard protections** (Security):
   * `workers.dev` gets Cloudflare's always-on network DDoS protection, but **Bot Fight Mode, WAF rules and rate-limiting rules only exist on a zone (custom domain)**. To turn those on, add a custom domain for the Worker on a zone in this account, then in that zone enable **Bot Fight Mode**, keep **DDoS protection** on (default), and add a rate-limiting rule for `/live` (e.g. 20 requests / 10 s per IP) and `/publish`. If a custom domain is used, add it to `ALLOWED_HOSTS` in `viewer/public/live-relay.js`.
   * Under Workers → this Worker → Settings, keep **Workers Logs off** (it is off in wrangler.toml) and disable **preview URLs**.
6. **Viewer:** set `RELAY_WS` in `viewer/public/live-relay.js` to `wss://<that host>/live`, rebuild the Pages site (`SITE_OUT=docs node tools/build-site.js --assets-only` with a new `SITE_VERSION`), review, push.

## Run the publisher (desktop, outbound only)

Owner: engine side (Game Creator). It reads the engine through the viewer container's read-only proxy (`ws://127.0.0.1:8090/ws`, which the desktop runs with `ENGINE_SPECTATOR=1`), or set `ENGINE_WS` to another **local** address.

The token must come from the environment of the publisher process only. With PowerShell SecretManagement + SecretStore (an encrypted OS-level vault):

    Install-Module Microsoft.PowerShell.SecretManagement, Microsoft.PowerShell.SecretStore -Scope CurrentUser
    Register-SecretVault -Name CW -ModuleName Microsoft.PowerShell.SecretStore -DefaultVault
    Set-Secret -Name CWRelayPublish -Secret $t        # same value as step 3 (run in that same session), or paste at the prompt
    # each start:
    $env:RELAY_URL = 'https://cyber-war-live.<subdomain>.workers.dev'
    $env:RELAY_PUBLISH_TOKEN = Get-Secret -Name CWRelayPublish -AsPlainText
    node tools/live-publisher.js            # the script deletes the variable from its own environment after reading it
    Remove-Item Env:RELAY_PUBLISH_TOKEN

Optional: `FEED_DENY_WORDS=word1,word2` adds private words (names etc.) that must never be published, without writing them into this public repo.
Never put the token in a .env file, a compose file, a scheduled-task argument, or the command line.

### Stop the publisher

* Interactive: **Ctrl+C** (clean stop: finishes the in-flight request, exits 0).
* Background / scheduled task: `Stop-ScheduledTask -TaskName <name>` or `Stop-Process -Name node` for that process (SIGTERM → clean stop).
* If it runs in a container: `docker stop <container>`.
* Revoke it entirely: `npx wrangler secret put RELAY_PUBLISH_TOKEN` with a new random value — the old token stops working at once.

## Kill switches

1. **FEED_ENABLED** — set to `false` in wrangler.toml and `npx wrangler deploy` (or edit the variable in the dashboard and deploy). All viewer connects and publishes get 503.
2. **Admin endpoint** — instant, no deploy, closes every open viewer socket (code 4001) and blocks publishing until re-enabled:

        curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "https://<relay>/admin/feed?enabled=0"     # ...enabled=1 to resume

The viewer falls back to the replays whenever the feed is off.

## Monitoring (read-only, for the security bot)

Workers Analytics Engine dataset `cyber_war_live_feed` (binding `FEED_ANALYTICS`). Each data point: `blob1` = event, `blob2` = detail, `double1` = 1, `double2` = bytes, `double3` = viewers, `index1` = salted 16-hex IP hash (or the event name). **No full IP is ever written.**

| event | detail |
|---|---|
| `connect_ok` | – (viewers after connect in double3) |
| `connect_rejected` | `origin`, `disabled`, `killswitch`, `rate`, `cap` |
| `client_msg_closed` | a viewer sent something and was closed |
| `publish_ok` | message type; bytes |
| `publish_rejected` | `auth`, `browser`, `disabled`, `killswitch`, `size`, `rate`, `bad json`, `bad type`, `unexpected field`, `bad hello`, `bad frame`, `deny pattern` |
| `broadcast` | bytes × viewers, viewers reached |
| `broadcast_dropped` | `size` |
| `admin_rejected` / `kill_switch` | `auth` / `on`, `off` |

Read-only access: the owner creates an API token with **only** "Account → Account Analytics → Read" for this account (no Workers edit, no zone edit). Query:

    curl "https://api.cloudflare.com/client/v4/accounts/<account_id>/analytics_engine/sql"       -H "Authorization: Bearer <read-only analytics token>"       --data "SELECT blob1 AS event, blob2 AS detail, SUM(_sample_interval * double1) AS n FROM cyber_war_live_feed WHERE timestamp > NOW() - INTERVAL '1' HOUR GROUP BY event, detail ORDER BY n DESC"

Top abusers by hashed IP: `SELECT index1 AS iphash, SUM(_sample_interval) AS n FROM cyber_war_live_feed WHERE blob1 = 'connect_rejected' AND timestamp > NOW() - INTERVAL '1' DAY GROUP BY iphash ORDER BY n DESC LIMIT 20`.
Block rules (WAF custom rules) can be added later on the custom-domain zone.

## Tests

    cd relay && npm test           # Worker + Durable Object logic with a mocked Workers runtime (no account, no network)
    node --test test/live-publisher.test.js test/viewer-live-relay.test.js    # from the repo root; includes a localhost end-to-end run

## Limits and notes

* The per-IP limit lives in Durable Object memory and resets if the object is evicted; the zone rate-limiting rule (step 5) is the durable layer.
* The cached map is in memory too; after an eviction new viewers get the map with the publisher's next snapshot (every `RESYNC_MS`, 60 s).
* `Origin` stops other websites from embedding the feed in a browser; non-browser clients can forge it. They still only get the same public, read-only game state, under the same rate and connection caps.
