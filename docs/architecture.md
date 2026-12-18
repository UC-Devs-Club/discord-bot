# Architecture

```
                        ┌──────────────────── bot process ────────────────────┐
 Discord gateway ──────▶│ discord.js Client                                   │
 (scheduled event       │    │  events                                        │
  create/update/delete) │    ▼                                                │
                        │ core/registry ──starts──▶ modules/event-sync         │
                        │                             listeners → Syncer       │
 Discord REST API ◀─────│── fetch all scheduled events ◀──┘    │              │
                        │                             mapper → Publisher ─────│──▶ POST /api/events/sync
                        └──────────────────────────────────────────────────────┘     (website backend)
```

## Pieces

| Piece | Where | What it does |
|---|---|---|
| **Entry point** | `src/index.ts` | Loads config, picks the enabled modules, creates the Discord client with the intents they need, starts the modules, logs in, and shuts down cleanly on `SIGINT`/`SIGTERM` |
| **Core** | `src/core/` | Shared plumbing that every module uses: config, logging, the Discord client, the `BotModule` interface and the registry that starts and stops modules |
| **Contract** | `src/contract/events.v1.ts` | The zod schema for what the bot sends the website. The website keeps an identical copy |
| **event-sync module** | `src/modules/event-sync/` | The bot's only feature so far: keeps the website's event list in step with Discord. See [Event sync](event-sync.md) |

### Core files

| File | Does |
|---|---|
| `config.ts` | Reads environment variables with zod. Bad or missing settings stop the bot at startup with a list of what's wrong |
| `logger.ts` | pino. Pretty output in a terminal during development, JSON lines in Docker. Redacts the token and secret |
| `client.ts` | Creates the discord.js `Client` with the combined intents |
| `module.ts` | The `BotModule` interface (below) |
| `registry.ts` | Selects modules from `MODULES`, combines their intents, starts them in order, stops them in reverse |

## Modules

Every feature is a module: a folder in `src/modules/` that exports a `BotModule`.

```ts
interface BotModule {
  name: string;                       // the name used in MODULES
  intents: GatewayIntentBits[];       // what this module needs from Discord
  commands?: SlashCommandBuilder[];   // slash commands (none yet)
  start(ctx: { client, config, log }): Promise<void> | void;  // attach listeners, start timers
  stop?(): Promise<void> | void;      // clear timers, finish in-flight work
}
```

- `MODULES` (comma-separated) decides which modules run. An unknown name stops the bot at startup.
- The core asks Discord only for the intents the enabled modules list, so the bot never receives more than it needs.
- `start` runs **before** login, so modules can attach listeners for the `clientReady` event.
- **Modules never import from each other.** Anything two modules need goes in `src/core/`.

How to write one: [Development → Add a module](development.md#add-a-module).

## The website connection

The bot and the website are separate projects that deploy separately. The only thing linking them is the **sync contract**:

- The bot sends `POST /api/events/sync` with the full list of upcoming events, signed with a shared secret.
- The schema lives in `src/contract/events.v1.ts` here and in `backend/src/contract/events.v1.ts` in the website repo. **The two must stay identical.**
- Adding an optional field keeps version 1. Changing or removing a field means `version: 2`, with the website accepting both while the change rolls out.

Details: [Event sync → The contract](event-sync.md#the-contract-v1).

## Design decisions

- **Send the full list every time.** The bot never sends "this event changed". It sends every upcoming event, and the website replaces what it had. Sending the same list twice does no harm, retries are always safe, and a deleted event needs no special handling: it's just missing from the next list.
- **The bot stores nothing.** Discord holds the data and the website keeps the copy. A restart loses nothing; the startup resync catches up.
- **The website handles images.** The bot sends Discord's cover image URL; the backend downloads, resizes and serves it.
- **Only the latest list matters.** If the website is down and a newer list is ready, the older one is dropped rather than queued.
- **Small permissions.** The bot needs only the `Guilds` and `GuildScheduledEvents` intents and the View Channels permission. No message content, no privileged intents.
