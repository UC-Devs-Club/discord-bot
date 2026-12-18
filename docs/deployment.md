# Deployment

The bot runs as one long-lived Docker container. It opens no ports: it only makes outgoing connections, to Discord and to the website's backend.

**Run only one copy per Discord server and website.** Two copies send every update twice and race each other.

## How it's deployed

The bot is the `discord-bot` service in the [website's `docker-compose.yml`](https://github.com/UC-Devs-Club/UCDEVS-Website/blob/main/docker-compose.yml):

- It's built straight from this repo's **`main` branch on GitHub**. Changes that aren't pushed to `main` aren't deployed.
- It reaches the backend over the Compose network at `http://backend:9000/api/events/sync`, so the sync endpoint never needs to be public.
- It only starts when the `discord` profile is on (`COMPOSE_PROFILES=discord`), so people working on the site don't need a Discord token.

### Settings

All settings go in the **website's** root `.env` (copied from its `.env.example`), not in this repo:

| Website `.env` | Becomes the bot's | Notes |
|---|---|---|
| `COMPOSE_PROFILES=discord` | — | Turns the bot on |
| `DISCORD_TOKEN` | `DISCORD_TOKEN` | The club bot's token ([Discord setup](discord-setup.md)) |
| `DISCORD_GUILD_ID` | `DISCORD_GUILD_ID` | The UC DEVS server ID |
| `EVENTS_SYNC_SECRET` | `SITE_SYNC_SECRET` | One secret, given to both the backend and the bot, so they can't drift apart |
| `RECONCILE_INTERVAL_MINUTES` | `RECONCILE_INTERVAL_MINUTES` | Optional, default 15 |
| `BOT_LOG_LEVEL` | `LOG_LEVEL` | Optional, default `info` |
| `DISCORD_BOT_BUILD_CONTEXT` | — | Optional. Build from somewhere other than GitHub `main`, e.g. `../discord-bot` for a local checkout |

`MODULES` and `SITE_SYNC_URL` are fixed in the compose file.

## Commands

Run these in the **website** checkout.

Start everything, including the bot:

```bash
docker compose up -d --build
```

Follow the bot's logs (JSON in Docker):

```bash
docker compose logs -f discord-bot
```

The same, readable:

```bash
docker compose logs -f --no-log-prefix discord-bot | npx pino-pretty
```

Restart only the bot:

```bash
docker compose restart discord-bot
```

## Shipping a change

1. Merge the change into `main` here and push.
2. On the server, in the website checkout, rebuild the bot. `--no-cache` is needed because Docker otherwise reuses the build it fetched from GitHub last time:
   ```bash
   docker compose build --no-cache discord-bot
   ```
3. Replace the running container:
   ```bash
   docker compose up -d discord-bot
   ```
4. Check the logs show `ready; running initial resync` and then `sync sent`.

**If the change touches the contract**, deploy the website first. See [Event sync → Changing the contract](event-sync.md#changing-the-contract).

**To roll back**, revert the commit on `main`, push, and repeat steps 2–4.

## Running it on its own

To try the production image without the website's Compose project:

```bash
docker build -t ucdevs-discord-bot .
```

```bash
docker run --rm --env-file .env ucdevs-discord-bot
```

Inside a container, `localhost` is the container itself, so `SITE_SYNC_URL` has to be an address the container can reach (e.g. `http://host.docker.internal:9000/...` on Docker Desktop).

## The image

- Two stages on `node:22-alpine`: build with dev dependencies, then copy `dist/` and production dependencies only.
- Runs as the unprivileged `node` user.
- `NODE_ENV=production`, so logs are JSON lines (one per event), ready for `docker compose logs` or a log collector.

## Shutdown

On `SIGTERM` (`docker compose stop`/`down`/`up` replacing the container) the bot stops its timers, lets an in-flight request to the website finish (up to its 15-second timeout), drops queued retries and disconnects from Discord. It forces an exit after 20 seconds; the compose file allows 25 before Docker kills it.

Nothing is lost by stopping it: the startup resync sends the current list.

## Rotating secrets

**Bot token** (e.g. after a leak):
1. Developer Portal → Bot → **Reset Token**.
2. Put the new token in the website's `.env` as `DISCORD_TOKEN`.
3. `docker compose up -d discord-bot`.

**Sync secret:**
1. Generate a new one:
   ```bash
   openssl rand -hex 32
   ```
2. Replace `EVENTS_SYNC_SECRET` in the website's `.env`.
3. Restart both, so they switch together:
   ```bash
   docker compose up -d backend discord-bot
   ```

## Checklist for a new deployment

- [ ] The club bot is invited to the UC DEVS server with View Channels ([Discord setup](discord-setup.md)).
- [ ] The website's `.env` has `COMPOSE_PROFILES=discord`, `DISCORD_TOKEN`, `DISCORD_GUILD_ID` and an `EVENTS_SYNC_SECRET` made with `openssl rand -hex 32`.
- [ ] The website's `.env` is never committed, and only maintainers can read it (`chmod 600 .env`).
- [ ] After `docker compose up -d --build`, the logs show `sync sent` and `/api/events` lists the server's events.
- [ ] Only one copy of the bot is running for this server.
