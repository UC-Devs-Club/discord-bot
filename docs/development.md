# Development

## Setup

You'll need Node 22 or newer (the Docker image uses Node 22) and npm 10 or newer.

```bash
npm install
cp .env.example .env
```

Fill in `.env` with a **test** bot and a **test** server ([Discord setup](discord-setup.md#test-servers)), never the real ones.

**npm install scripts:** newer npm versions block install scripts until you approve them, so you may see a warning about `esbuild`. It's harmless: the binary comes from an optional platform package. To silence it, run `npm install-scripts approve esbuild`.

## Configuration

Settings are environment variables. `npm run dev` and `npm start` read them from `.env` if it exists.

| Variable | Default | Purpose |
|---|---|---|
| `DISCORD_TOKEN` | — | Bot token. **Required** |
| `DISCORD_GUILD_ID` | — | The server to read events from. **Required** |
| `MODULES` | `event-sync` | Comma-separated modules to run |
| `SITE_SYNC_URL` | — | The website's sync endpoint. Required when `event-sync` is on |
| `SITE_SYNC_SECRET` | — | Shared with the website's `EVENTS_SYNC_SECRET`, at least 32 characters. Required when `event-sync` is on |
| `RECONCILE_INTERVAL_MINUTES` | `15` | Full resync interval |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` or `silent` |

Empty values (`FOO=`) count as unset. A bad or missing setting stops the bot at startup with a list of every problem:

```
Invalid configuration:
  - DISCORD_GUILD_ID: DISCORD_GUILD_ID must be a Discord snowflake
  - SITE_SYNC_SECRET: SITE_SYNC_SECRET must be at least 32 characters
```

## Running

### With the website on your laptop

This is the normal way to test a change end to end.

1. Start the website's backend (in `../UCDEVS-Website/backend`) with a secret:
   ```bash
   openssl rand -hex 32
   ```
   Put it in `backend/.env` as `EVENTS_SYNC_SECRET`, then `npm run dev` there.
2. In this repo's `.env`, set `SITE_SYNC_URL=http://localhost:9000/api/events/sync` and the same secret as `SITE_SYNC_SECRET`.
3. Start the bot:
   ```bash
   npm run dev
   ```
4. Create an event in your test server. Within a few seconds the bot logs `sync sent`, and `http://localhost:9000/api/events` lists it.

### Without the website

To see the exact payload and headers, run a throwaway receiver that prints each request and answers `200`:

```bash
node -e "require('http').createServer((q,s)=>{let b='';q.on('data',c=>b+=c).on('end',()=>{console.log(q.headers,b);s.end('{\"accepted\":0}')})}).listen(9999)"
```

Then set `SITE_SYNC_URL=http://localhost:9999/api/events/sync`. It doesn't check the signature, so any 32-character secret will do.

To just watch what the bot would send, set `LOG_LEVEL=debug`: it logs how many events it fetched and is publishing on each sync.

## Scripts

| Script | Does |
|---|---|
| `npm run dev` | Run with `tsx`, restarting on save |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run `dist/index.js` |
| `npm test` | Tests (vitest) |
| `npm run test:watch` | Tests, re-running on save |
| `npm run typecheck` | Type-check `src/` and `test/` |

**Before you push:** run `npm run typecheck`, `npm test` and `npm run build`. There's no CI yet, so these are the safety net.

## Common tasks

### Change how an event is converted

Edit `src/modules/event-sync/mapper.ts` and add a case to `test/mapper.test.ts`. If the change affects what the website receives, read [Event sync → Changing the contract](event-sync.md#changing-the-contract) first.

### Add a field to the contract

See [Event sync → Changing the contract](event-sync.md#changing-the-contract). Both repos' `events.v1.ts` must stay identical.

### Add a module

1. Create `src/modules/<name>/index.ts`:
   ```ts
   import { Events, GatewayIntentBits } from 'discord.js';
   import type { BotModule } from '../../core/module.js';

   export const welcome: BotModule = {
     name: 'welcome',
     intents: [GatewayIntentBits.Guilds],
     start({ client, config, log }) {
       client.on(Events.GuildCreate, (guild) => log.info({ guild: guild.id }, 'joined a server'));
     },
     stop() {
       // clear any timers started in start()
     },
   };
   ```
2. Add it to `AVAILABLE_MODULES` in `src/index.ts`.
3. Turn it on with `MODULES=event-sync,welcome`.
4. Add tests in `test/`. Keep Discord-free logic in plain functions (like `mapper.ts`) so it can be tested without a client.

Rules:
- **Ask for the fewest intents.** If a module needs a privileged intent (members, presences, message content), it also has to be turned on in the Developer Portal, and that's a decision for the committee.
- **Modules never import from each other.** Shared code goes in `src/core/`.
- **Settings:** add them to the schema in `src/core/config.ts` and to `.env.example`. If only one module needs a setting, make it optional and require it in `superRefine` when that module is on (see how `SITE_SYNC_URL` is done).
- **Clean up in `stop()`.** Clear timers and finish in-flight work, so shutdown is quick and nothing runs after the client is gone.

### Add a slash command

Not built yet. `BotModule.commands` is there for it, and the invite already includes `applications.commands`. Registering commands with Discord (and deciding per-server vs global) is the missing piece.

## Code conventions

- TypeScript strict mode, ES modules with `NodeNext` resolution, so **imports between files need a `.js` extension** (e.g. `./mapper.js`).
- `import type` for type-only imports (`verbatimModuleSyntax` is on).
- Log with the `log` passed to the module (a pino child logger), never `console.log`. Put data in the first argument and a short, stable message in the second: `log.info({ eventId }, 'scheduled event changed')`. The messages are what people search for in [Maintenance → Log messages](maintenance.md#log-messages).
- Never log the token or the secret. The logger redacts the usual names, but don't rely on it.
