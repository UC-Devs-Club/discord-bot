import type { Logger } from '../../core/logger.js';
import { CONTRACT_VERSION, type SyncPayloadV1 } from '../../contract/events.v1.js';
import { mapEvent, type ScheduledEventLike } from './mapper.js';
import type { PublishResult } from './publisher.js';

export interface SyncerOptions {
  guildId: string;
  /** Fetches every scheduled event in the guild from Discord. */
  fetchEvents: () => Promise<Iterable<ScheduledEventLike>>;
  publisher: { publish(payload: SyncPayloadV1): Promise<PublishResult> };
  log: Logger;
  /** How long to gather a burst of changes before syncing. */
  debounceMs?: number;
  /** Full resync interval. */
  intervalMs: number;
  /** Retry delay when fetching from Discord fails. */
  fetchRetryMs?: number;
  now?: () => number;
}

/** Builds the full contract payload from Discord events. Exported for tests. */
export function buildPayload(
  guildId: string,
  events: Iterable<ScheduledEventLike>,
  lastSeen: ReadonlyMap<string, Date>,
  sentAt: Date,
): SyncPayloadV1 {
  const mapped = [];
  for (const event of events) {
    const m = mapEvent(event, lastSeen.get(event.id) ?? sentAt);
    if (m) mapped.push(m);
  }
  mapped.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  return { version: CONTRACT_VERSION, source: 'discord', guildId, sentAt: sentAt.toISOString(), events: mapped };
}

/**
 * Full-list sync: on any change (debounced), on startup and on a timer, fetch every
 * scheduled event, convert, and send the whole list. Runs are serialized so an older
 * fetch can never be published after a newer one.
 */
export class Syncer {
  private readonly debounceMs: number;
  private readonly fetchRetryMs: number;
  private readonly now: () => number;
  /** Event id → when the bot last saw it change. Used for `updatedAt`. */
  private readonly lastSeen = new Map<string, Date>();

  private debounceTimer: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(private readonly opts: SyncerOptions) {
    this.debounceMs = opts.debounceMs ?? 2_000;
    this.fetchRetryMs = opts.fetchRetryMs ?? 30_000;
    this.now = opts.now ?? Date.now;
  }

  /** Start the periodic resync. Call `schedule(0)` (e.g. on ready) for the initial sync. */
  start(): void {
    this.interval = setInterval(() => {
      this.opts.log.debug('periodic resync');
      this.schedule(0);
    }, this.opts.intervalMs);
    this.interval.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.interval) clearInterval(this.interval);
    this.debounceTimer = this.interval = null;
    await this.running;
  }

  /** Record that an event changed, then schedule a sync. */
  noteChange(eventId: string): void {
    this.lastSeen.set(eventId, new Date(this.now()));
    this.schedule();
  }

  /**
   * Schedule a sync. Changes arriving while a sync is already scheduled join it,
   * so a burst of edits becomes one update.
   */
  schedule(delayMs: number = this.debounceMs): void {
    if (this.stopped) return;
    if (this.debounceTimer) {
      if (delayMs > 0) return; // already scheduled; this change rides along
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, delayMs);
  }

  /** Run a sync now. If one is already running, another runs right after it. */
  syncNow(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce();
        } while (this.again && !this.stopped);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async runOnce(): Promise<void> {
    const { log } = this.opts;
    let events: ScheduledEventLike[];
    try {
      events = [...(await this.opts.fetchEvents())];
    } catch (err) {
      log.error({ err, retryInMs: this.fetchRetryMs }, 'failed to fetch scheduled events from Discord');
      this.schedule(this.fetchRetryMs);
      return;
    }

    const payload = buildPayload(this.opts.guildId, events, this.lastSeen, new Date(this.now()));

    // Forget ids that are gone from Discord so the map doesn't grow forever.
    const live = new Set(events.map((e) => e.id));
    for (const id of this.lastSeen.keys()) if (!live.has(id)) this.lastSeen.delete(id);

    log.debug({ fetched: events.length, publishing: payload.events.length }, 'built event list');
    // Don't await delivery: retries can take minutes and a newer list should be able to replace it.
    void this.opts.publisher.publish(payload);
  }
}
