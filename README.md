# UC DEVS Discord bot

A Discord bot that pushes the UC DEVS server's **scheduled events** (with cover images) to the UC DEVS website as soon as they're created, edited or deleted.

Syncing events is its only job for now. Features are self-contained modules, so more can be added later without touching the core. See [plan.md](plan.md) for the full design.

## How it works

```
Discord ──gateway events──▶ Bot ──POST /api/events/sync (signed)──▶ Website backend
```

- On any scheduled-event create, update or delete, the bot waits ~2 s to gather a burst of edits, fetches **all** of the guild's scheduled events, keeps the scheduled and active ones, and sends the full list.
- It also does a full resync on startup, after a gateway resume, and every `RECONCILE_INTERVAL_MINUTES`.
- Requests are signed with HMAC-SHA256 (`X-UCDEVS-Timestamp`, `X-UCDEVS-Signature`). Network errors, 5xx, 408 and 429 are retried with exponential backoff (1 s → 5 min max). Other 4xx responses are logged and not retried. If a newer list is ready while an older one is retrying, the older one is dropped.
- The bot stores nothing. Discord holds the data; the website keeps the copy and handles images.

The payload format (the *contract*) is defined in [`src/contract/events.v1.ts`](src/contract/events.v1.ts) and described in plan.md section 4.

## Setup

Requires Node 22+.

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications), add a bot and copy its token. No privileged intents are needed.
2. Invite it with OAuth2 scopes `bot` and `applications.commands`, and the **View Channels** permission only.
3. Configure:
   ```bash
   cp .env.example .env
   ```
   | Variable | Description |
   |---|---|
   | `DISCORD_TOKEN` | Bot token |
   | `DISCORD_GUILD_ID` | The UC DEVS server ID |
   | `MODULES` | Comma-separated modules to enable (default `event-sync`) |
   | `SITE_SYNC_URL` | Website endpoint, e.g. `https://<backend>/api/events/sync` |
   | `SITE_SYNC_SECRET` | Shared secret (32+ chars), same as `EVENTS_SYNC_SECRET` on the website. Generate with `openssl rand -hex 32` |
   | `RECONCILE_INTERVAL_MINUTES` | Full resync interval (default 15) |
   | `LOG_LEVEL` | `trace` … `fatal` (default `info`) |
4. Run:
   ```bash
   npm install
   npm run dev        # watch mode, reads .env
   ```

## Scripts

| Command | |
|---|---|
| `npm run dev` | Run with `tsx` in watch mode |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled bot |
| `npm test` | Run the tests (vitest) |
| `npm run typecheck` | Type-check without emitting |

## Docker

```bash
docker compose up -d --build
```

Run **only one** instance per guild, otherwise every update is sent twice. The bot needs outbound access to Discord and the website backend; it opens no ports.

## Project layout

```
src/
  index.ts                 entry point: config, client, module registry
  core/                    config (zod), logger (pino), client, module interface, registry
  contract/events.v1.ts    zod schema for the sync payload
  modules/event-sync/
    index.ts               Discord listeners
    mapper.ts              Discord event → contract event (pure)
    publisher.ts           signing, retries, drop-older-on-newer
    reconcile.ts           debounced full-list sync + periodic resync
test/                      vitest tests
```

## Adding a module

1. Create `src/modules/<name>/index.ts` exporting a `BotModule` (see [`src/core/module.ts`](src/core/module.ts)) with its name, the gateway intents it needs, and `start`/`stop`.
2. Add it to `AVAILABLE_MODULES` in [`src/index.ts`](src/index.ts).
3. Enable it with `MODULES=event-sync,<name>`.

Modules never import from each other; anything shared goes in `src/core/`.

