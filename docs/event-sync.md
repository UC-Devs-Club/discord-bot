# Event sync

The `event-sync` module keeps the website's event list in step with the Discord server's **scheduled events** (Server name → Events in Discord).

```
src/modules/event-sync/
  index.ts       the BotModule: Discord listeners, wires up the Syncer and Publisher
  reconcile.ts   Syncer: batches changes, fetches every event, builds the payload, resyncs on a timer
  mapper.ts      one Discord event → one contract event (pure function)
  publisher.ts   Publisher: signs, sends and retries; drops older lists when a newer one is ready
```

**Needs:** the `Guilds` and `GuildScheduledEvents` intents, and the `SITE_SYNC_URL` and `SITE_SYNC_SECRET` settings.

## When it syncs

| Trigger | Delay |
|---|---|
| An event is created, edited or deleted in the configured server | about 2 seconds, so a burst of edits becomes one sync |
| The bot logs in (`clientReady`) | straight away |
| The gateway reconnects after a drop (`shardResume`) | about 2 seconds |
| Every `RECONCILE_INTERVAL_MINUTES` (default 15) | straight away |
| Fetching from Discord failed | retried after 30 seconds |

Events from any other server the bot is in are ignored.

## What a sync does

1. Fetch **every** scheduled event in the server from Discord (`guild.scheduledEvents.fetch()`).
2. Keep the ones that are **scheduled** or **active**. Completed and cancelled events are dropped.
3. Convert each one with `mapper.ts` (table below) and sort by start time.
4. Hand the list to the Publisher, which sends it to the website.

Only one sync runs at a time. A change that arrives during a sync causes one more sync straight after, so an older list can never overtake a newer one.

## Field mapping

| Contract field | From the Discord event |
|---|---|
| `id` | `event.id` |
| `title` | `event.name` |
| `description` | `event.description`, or `''` |
| `startsAt` | `scheduledStartAt`, UTC ISO 8601 |
| `endsAt` | `scheduledEndAt`, or `null` |
| `location` | External events: the location typed in Discord. Voice and stage events: `Discord: #<channel name>`, or `Discord` if the channel isn't known |
| `status` | `scheduled` or `active` |
| `imageUrl` | The cover image as a 2048px PNG URL, or `null` |
| `url` | The Discord event page |
| `updatedAt` | When the bot last saw this event change. After a restart, the time the list was sent |

An event with no start time is skipped (Discord always gives one, so this is only a safety check).

## The contract (v1)

`POST {SITE_SYNC_URL}`, `Content-Type: application/json`:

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
- All times are UTC. The website converts them to Canberra time.
- `events` is the **complete** set of upcoming and current events. The website removes any Discord event that isn't in it.
- The Publisher checks every payload against the schema before sending. A payload that fails is logged and never sent, so a bug in the bot can't wipe the website's events with bad data.

### Changing the contract

1. **Adding an optional field:** add it to both `events.v1.ts` files (here and `backend/src/contract/events.v1.ts`). Deploy the website first, then the bot. The version stays 1.
2. **Changing or removing a field:** create `events.v2.ts` in both repos. Make the website accept both versions, deploy it, then switch the bot to v2. Remove v1 from the website once the bot is on v2.

## Signing

Every request carries two headers:

```
X-UCDEVS-Timestamp: <unix seconds>
X-UCDEVS-Signature: sha256=<hex HMAC-SHA256(SITE_SYNC_SECRET, `${timestamp}.${rawBody}`)>
```

The website recomputes the HMAC over the raw body, compares in constant time, and rejects timestamps more than 5 minutes off. The bot makes a fresh timestamp for every attempt, so a retry minutes later is still accepted.

`SITE_SYNC_SECRET` here must equal `EVENTS_SYNC_SECRET` on the website.

## Responses and retries

| Website answers | Bot does |
|---|---|
| `200 {"accepted": n}` | Logs `sync sent` |
| `400` | Logs an error, **doesn't retry**. The bot and website disagree on the contract |
| `401` | Logs an error, **doesn't retry**. Wrong secret, or clocks more than 5 minutes apart |
| Other 4xx (e.g. `404`) | Logs an error, doesn't retry. Usually a wrong `SITE_SYNC_URL` |
| `408`, `429` | Retries |
| `5xx` (including `503`: the website has no secret set) | Retries |
| No answer (network error, 15-second timeout) | Retries |

Retries wait 1 s, 2 s, 4 s, 8 s… doubling up to 5 minutes, and keep going until the list is delivered or replaced. A list that isn't retried is not lost for good: the next change or the 15-minute resync sends a fresh one.

**Only the latest list matters.** If a newer list is ready while an older one is waiting to retry (or in flight), the older one is dropped and the newer one is sent next. The website also ignores any list whose `sentAt` is older than the one it already has.

## Tests

| File | Covers |
|---|---|
| `test/mapper.test.ts` | External, voice and stage events; no image, no end time, no description; active events; completed, cancelled and start-less events filtered out |
| `test/reconcile.test.ts` | Building the payload; batching a burst into one sync; the periodic resync; deleted events disappearing; retry after a Discord failure; no overlapping syncs |
| `test/publisher.test.ts` | Signature format and headers; retry delays and the 5-minute cap; no retry on 400/401/403/404; retry on 429; older lists dropped; payloads that fail the schema never sent; `stop()` |
