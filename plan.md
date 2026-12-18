# UC DEVS Discord bot: plan

A separate project: a Discord bot that pushes the club's Discord **scheduled events** (with cover images) to the UC DEVS website as soon as they're created, edited or deleted.

For now, syncing events is the bot's only job. It's built so that new features can be added later as self-contained modules, and so each part is easy to maintain alone.

State of Repo: Empty Repo with MIT License, create README + .gitignore

---

## 1. Goals and non-goals

**Goals**
- Changes to Discord scheduled events show up on the website within seconds.
- The cover image comes through as the event banner.
- Missed changes are recovered automatically (bot restarts, network drops).
- New features can be added as modules without touching the core or other modules.
- The bot and the website deploy separately. They share only one written format for the data (the *contract*, section 4).

**Non-goals for v1**
- Slash commands, roles, reminders and RSVPs. The structure leaves room for them, but none are built.
- A database in the bot. It doesn't store anything: Discord holds the data and the website keeps the copy.
- Hosting or resizing images in the bot. The website does that.

---

## 2. Responsibilities

```
Discord ──notifications──▶ Bot ──POST /api/events/sync──▶ Website backend ──▶ Frontend
                         (listens to Discord,            (saves events, stores
                          converts events,                images, serves them)
                          sends them)
```

| | Bot (this project) | Website backend (`UCDEVS-Website/backend`) |
|---|---|---|
| Talks to Discord | Yes | Never |
| Converts Discord data to the contract format | Yes | — |
| Downloads and resizes banner images | No: sends the Discord image URL | Yes |
| Stores events | No | Yes |
| Serves `/api/events` | — | Yes |

---

## 3. Bot project

### Stack
- Node 22 and TypeScript, matching the website.
- `discord.js` v14 (or the latest major version).
- `zod` to check the config and the contract format.
- `pino` for logging.
- Docker, the same pattern as the website's `backend/Dockerfile`.

### Structure

```
src/
  index.ts              # entry point: load config, start the core, register modules
  core/
    client.ts           # creates the Discord client with the permissions modules ask for
    config.ts           # checks environment variables with zod, fails fast on bad config
    logger.ts           # pino
    module.ts           # the BotModule interface (below)
    registry.ts         # combines module permissions, starts and stops modules
  modules/
    event-sync/
      index.ts          # the BotModule: wires up the Discord listeners
      mapper.ts         # Discord scheduled event → contract event (pure function)
      publisher.ts      # sends the update to the website: signing, retries, batching
      reconcile.ts      # full resync when the bot starts and on a timer
  contract/
    events.v1.ts        # zod schema + types for the update format (section 4)
test/
  mapper.test.ts
  publisher.test.ts
```

### The module interface

```ts
export interface BotModule {
  name: string;
  /** Discord permissions (gateway intents) this module needs. The core combines them. */
  intents: GatewayIntentBits[];
  /** Slash commands this module adds (empty for event-sync). */
  commands?: SlashCommandBuilder[];
  /** Attach listeners and start timers. */
  start(ctx: { client: Client; config: Config; log: Logger }): Promise<void> | void;
  /** Stop timers and clean up when shutting down. */
  stop?(): Promise<void> | void;
}
```

- Each module can be turned on or off with an environment variable, e.g. `MODULES=event-sync`.
- A future module, such as `reminders` or `roles`, is a new folder plus one line in `index.ts`.
- Modules never import from each other. Anything they share goes in `core/`.

### The event-sync module

**Discord permissions needed:** `Guilds` and `GuildScheduledEvents`. No message content and no privileged permissions.

**Discord notifications it listens to**
- `guildScheduledEventCreate`
- `guildScheduledEventUpdate`
- `guildScheduledEventDelete`
- `ready`: triggers a full resync when the bot starts

**What happens on any change**
1. Wait about 2 seconds so a burst of edits is sent as one update.
2. Fetch all of the guild's scheduled events with `guild.scheduledEvents.fetch()`.
3. Keep only events that are scheduled or happening now. Drop completed and cancelled ones.
4. Convert each one with `mapper.ts`.
5. Send the whole list as one update (section 4).

Sending the full list every time means sending the same thing twice does no harm and retries are safe. Deleting an event needs no special handling: it's simply missing from the next list.

**Timer:** every 15 minutes, do steps 2–5 anyway. This catches anything missed while the bot was offline.

**Sending (`publisher.ts`)**
- Signs every request (section 5).
- Retries with increasing waits (1s, 2s, 4s… up to about 5 minutes) on network errors and 5xx responses. It doesn't retry 4xx responses: those are logged as bad config or a mismatched contract.
- Only the latest list matters. If a newer one is ready while an older one is still retrying, the older one is dropped.

**Converting Discord events to the contract (`mapper.ts`)**

| Contract field | Discord source |
|---|---|
| `id` | `event.id` |
| `title` | `event.name` |
| `description` | `event.description ?? ''` |
| `startsAt` | `event.scheduledStartAt.toISOString()` |
| `endsAt` | `event.scheduledEndAt?.toISOString() ?? null` |
| `location` | `entityMetadata.location` for external events; `"Discord: #<channel name>"` for voice and stage events |
| `status` | `'scheduled'` or `'active'` |
| `imageUrl` | `event.coverImageURL({ size: 2048, extension: 'png' }) ?? null` |
| `url` | `event.url` |
| `updatedAt` | time of the last change the bot saw, falling back to the time the list is sent |

### Configuration (environment variables)

```
DISCORD_TOKEN=                 # bot token
DISCORD_GUILD_ID=              # the UC DEVS server
MODULES=event-sync
SITE_SYNC_URL=https://<backend>/api/events/sync
SITE_SYNC_SECRET=              # shared with the website backend, 32+ random bytes
RECONCILE_INTERVAL_MINUTES=15
LOG_LEVEL=info
```

### Inviting the bot
- OAuth2 scopes: `bot`. Add `applications.commands` now so future commands don't need a re-invite.
- Permissions: **View Channels** only. Reading scheduled events needs nothing more.

---

## 4. The contract (v1)

`POST {SITE_SYNC_URL}` with `Content-Type: application/json`

```json
{
  "version": 1,
  "source": "discord",
  "guildId": "123…",
  "sentAt": "2026-12-13T05:00:00.000Z",
  "events": [
    {
      "id": "1180…",
      "title": "Hack Night",
      "description": "Three hours, free pizza…",
      "startsAt": "2027-02-24T07:00:00.000Z",
      "endsAt": "2027-02-24T10:00:00.000Z",
      "location": "Building 11, Room B12",
      "status": "scheduled",
      "imageUrl": "https://cdn.discordapp.com/guild-events/1180…/abc….png?size=2048",
      "url": "https://discord.com/events/123…/1180…",
      "updatedAt": "2026-12-13T04:59:58.000Z"
    }
  ]
}
```

Rules:
- All times are UTC in ISO 8601 format. The website converts them to Canberra time for display.
- `events` is the **complete** set of upcoming and current events. Anything the website has from source `discord` that isn't in the list gets removed.
- Adding new optional fields doesn't change the version, and the receiving side ignores fields it doesn't know. Changing or removing a field means `version: 2`. The website accepts both versions while the change rolls out.
- The schema lives in `contract/events.v1.ts`, and the website keeps its own copy. If the duplication starts to hurt, move it into a small shared package.

**Responses from the website**

| Status | Meaning | What the bot does |
|---|---|---|
| `200 { "accepted": n }` | Saved | — |
| `400` | Doesn't match the schema | Log as an error, don't retry |
| `401` | Bad signature or out-of-date timestamp | Log as an error, don't retry |
| `5xx` | Website problem | Retry with increasing waits |

---

## 5. Request signing

The bot signs each request with HMAC-SHA256, so the website can check it really came from the bot and wasn't replayed.

```
X-UCDEVS-Timestamp: <unix seconds>
X-UCDEVS-Signature: sha256=<hex HMAC(SITE_SYNC_SECRET, `${timestamp}.${rawBody}`)>
```

The website:
- recomputes the HMAC over the **raw** request body and compares it with a constant-time check (`crypto.timingSafeEqual`), and
- rejects the request if the timestamp is more than 5 minutes off.

---

## 6. Website backend changes (done in the `UCDEVS-Website` repo, not the bot project)

1. **`POST /api/events/sync`**
   - Needs access to the raw request body (`express.raw` on this route) to check the signature, then checks the body against the contract schema.
   - Saves the list of Discord events.
   - This endpoint is server-to-server only: no CORS needed, and the frontend never calls it.
2. **Image storage**
   - For each `imageUrl` that's new or has changed, download it. Limit it to 10 MB and only accept `image/*` files.
   - Resize with `sharp` to 1600px wide WebP and save as `media/events/<id>.webp`.
   - Serve `media/` with `express.static` and long-lived caching. Add the image's hash to the filename so the cache can be cleared when it changes.
   - Delete images of events that are no longer in the list.
   - If a download fails, keep the event without an image and try again on the next update.
3. **Storage**
   - Swap `src/data/events.json` for a small store: SQLite (`better-sqlite3`), or an atomically written JSON file to start with.
   - Keep a hand-edited overrides file that's merged on top, for fixing a typo or hiding an event without touching Discord.
4. **`GET /api/events`**
   - Add `image?: string` and `endsAt?: string` to the event data (`ClubEvent`).
   - Fill in the existing `date`, `time` and `link` fields from `startsAt` (Canberra time) and `url`.
5. **Frontend**
   - Add a banner slot to the event rows in `EventsBrief.tsx`.
   - Allow the backend's media address in `next.config` (`images.remotePatterns`) so `next/image` can load it.
6. **Docker**
   - Add a volume for `media/` and the store to `docker-compose.yml`.
   - Add `EVENTS_SYNC_SECRET` to `backend/.env.example`.

---

## 7. Deployment
- The bot runs as one long-lived container. Only one copy may run per guild, otherwise updates get sent twice.
- It needs to reach the website backend over the network. It doesn't need any open ports itself, unless a health check is added.
- **Decided:** it runs on the club's server as the `discord-bot` service in the website's `docker-compose.yml`, built from this repo's GitHub `main` branch. It sits behind the `discord` compose profile (`COMPOSE_PROFILES=discord` in the website's root `.env`), so local site work doesn't need a token.
- It reaches the backend over the compose network at `http://backend:9000/api/events/sync`, so the sync endpoint doesn't have to be public. `EVENTS_SYNC_SECRET` in the website's root `.env` feeds both the backend and the bot's `SITE_SYNC_SECRET`.

---

## 8. Testing
- `mapper.test.ts`: external, voice and stage events; events without an image or end time; completed and cancelled events filtered out.
- `publisher.test.ts`: signature format, retry and backoff behaviour, older lists dropped when a newer one is ready (with a mocked `fetch`).
- Contract test: run the payloads the bot produces through the website's copy of the schema.
- Manual end-to-end:
  1. Create an event with a cover image in a test server.
  2. Check it appears on the local site within a few seconds.
  3. Edit it, then delete it.
  4. Stop the bot, make a change, restart the bot, and check the change comes through on the resync.

---

## 9. Milestones
1. **Project setup**: core (config, logger, client, module registry) and a do-nothing module that proves the bot logs in.
2. **Event sync, read only**: the bot listens to Discord, converts events and logs the update it would send.
3. **Contract and sending**: schema, signing and retries; tested against a mock endpoint.
4. **Website side**: sync endpoint, store, image storage, `/api/events` changes (section 6).
5. **Frontend banner**: done in the website repo.
6. **Deploy**: Docker image, environment variables, invite the bot, run the end-to-end test.

## 10. Open questions
- Should past events stay visible on the site (an archive), or disappear once completed? This affects whether the website deletes events or keeps them when they're missing from the list.
- Should events in Discord-only places (voice or stage channels) show on the public site at all?
