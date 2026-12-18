# Maintenance

## Updating dependencies

```bash
npm outdated                 # see what's behind
npm update                   # in-range (minor/patch) updates
npm audit                    # known vulnerabilities; `npm audit fix` for safe fixes
```

Then check nothing broke:

```bash
npm run typecheck && npm test && npm run build
```

```bash
docker build --pull -t ucdevs-discord-bot .
```

Then run it against a test server and check for `sync sent` ([Development → Running](development.md#running)).

### Versions to watch

| Package | Range | Notes |
|---|---|---|
| `discord.js` | `^14` | v15 will be a breaking release. Read its migration guide before moving; event names and builder APIs are the usual changes. The bot already uses `clientReady` rather than the old `ready` |
| `zod` | `^4` | The contract uses zod 4 APIs (`z.iso.datetime()`, `z.url()`). The website's copy must use the same major version |
| `typescript` | `^7` | The native (Go) compiler. Same major as the website's backend |
| `@types/node` | `^22` | Matches Node 22 in the Docker image. If you change the image's Node version, change this to match |
| `pino`, `pino-pretty` | `^10`, `^13` | `pino-pretty` is a dev dependency only; production logs are JSON |
| `vitest` | `^5` | |

### Update log

| Date | Change |
|---|---|
| 2026-12-13 | First version: core, event-sync module, contract v1, Docker image. discord.js 14.28, zod 4.6, pino 10.4, TypeScript 7.0, vitest 5.1 |
| 2026-12-16 | Runs as the `discord-bot` service in the website's Compose project; this repo's own compose file removed |

## Log messages

What the bot logs, and what each message means. Search the logs for the message text.

| Level | Message | Meaning |
|---|---|---|
| info | `logging in` / `logged in` | Startup. `logged in` shows the bot's Discord name |
| info | `ready; running initial resync` | Connected; the startup sync is about to run |
| info | `scheduled event changed` | Discord reported a create/update/delete. A sync follows in ~2 seconds |
| info | `sync sent` | The website accepted the list. `events` is how many were sent |
| info | `gateway resumed; scheduling resync` | The connection to Discord dropped and came back |
| info | `newer event list ready; dropping the older one` | Normal while the website is down and events keep changing |
| info | `shutting down` / `module stopped` | Normal shutdown |
| warn | `sync failed; will retry` | The website didn't answer, or answered 5xx/408/429. Shows the status and the next wait |
| warn | `unexpected response body from website` | The website said 200 but not `{"accepted": n}`. Harmless, but the two sides may have drifted |
| error | `website rejected sync (…); not retrying` | 4xx from the website. See the table below |
| error | `failed to fetch scheduled events from Discord` | Discord API error or outage. Retries in 30 seconds |
| error | `bot is not in the configured guild; invite it first` | Wrong `DISCORD_GUILD_ID`, or the bot was removed from the server |
| error | `payload does not match contract v1; not sending` | A bug in the bot. Nothing was sent, so the website still has the last good list |
| — | `Invalid configuration:` | Printed at startup, then the bot exits. Lists every bad setting |

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Exits at startup with `Invalid configuration` | A setting is missing or malformed. The message lists each one. In Docker, check the website's root `.env` |
| `Unknown module(s) in MODULES` | A typo in `MODULES`, or a module that isn't in `AVAILABLE_MODULES` in `src/index.ts` |
| `An invalid token was provided` | `DISCORD_TOKEN` is wrong or was reset. Copy a fresh one from the Developer Portal |
| `bot is not in the configured guild` | Invite the bot ([Discord setup](discord-setup.md#2-invite-it-to-the-server)) or fix `DISCORD_GUILD_ID` |
| `website rejected sync` with status `401` | `SITE_SYNC_SECRET` doesn't match the website's `EVENTS_SYNC_SECRET`, or the clocks are more than 5 minutes apart |
| `website rejected sync` with status `400` | The bot and website disagree on the contract. Compare the two `events.v1.ts` files |
| `website rejected sync` with status `404` | `SITE_SYNC_URL` is wrong, or the backend is an old version without the sync endpoint |
| `sync failed; will retry` with status `503` | The website has no `EVENTS_SYNC_SECRET` set |
| `sync failed; will retry` with `fetch failed` / `ECONNREFUSED` | The backend is down or unreachable. In Docker, check `docker compose ps backend` |
| Nothing logged when an event changes | The event is in a different server from `DISCORD_GUILD_ID`, or the bot is disconnected (look for `gateway resumed`) |
| An event is on Discord but not on the site | It's ended or cancelled (those are left out on purpose), or the website hides it with `overrides.json` |
| An event shows on the site without a banner | Banners are handled by the website. See its [backend docs](https://github.com/UC-Devs-Club/UCDEVS-Website/blob/main/docs/backend.md#banners) |
| `docker ps` shows two bot containers | Two copies are running and every update is sent twice. Stop one: only one copy per server |
| A change in the code didn't reach the server | The server builds from GitHub `main`: push first, then `docker compose build --no-cache discord-bot` |

## Housekeeping

- **`dist/`** is the build output and is ignored by git. Delete it any time.
- **`plan.md`** is the original design document. The docs here describe what's built; the plan also records why, and what was left out of v1.
- **`.env`** is ignored by git. Keep the real token and secret in the committee's password manager, not in chat or in this repo.
