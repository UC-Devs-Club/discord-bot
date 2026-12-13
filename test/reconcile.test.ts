import { GuildScheduledEventStatus } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncPayloadV1, type SyncPayloadV1 } from '../src/contract/events.v1.js';
import type { ScheduledEventLike } from '../src/modules/event-sync/mapper.js';
import { Syncer, buildPayload } from '../src/modules/event-sync/reconcile.js';
import { fakeEvent, silentLog } from './helpers.js';

const GUILD = '123456789012345678';

describe('buildPayload', () => {
  it('includes only upcoming/active events, sorted by start time, and matches the contract', () => {
    const sentAt = new Date('2026-12-13T05:00:00.000Z');
    const seen = new Date('2026-12-13T04:59:58.000Z');
    const events = [
      fakeEvent({ id: '3', scheduledStartAt: new Date('2027-03-01T00:00:00Z') }),
      fakeEvent({ id: '1', scheduledStartAt: new Date('2027-01-01T00:00:00Z') }),
      fakeEvent({ id: '2', status: GuildScheduledEventStatus.Completed }),
      fakeEvent({ id: '4', status: GuildScheduledEventStatus.Canceled }),
    ];
    const p = buildPayload(GUILD, events, new Map([['3', seen]]), sentAt);

    expect(syncPayloadV1.safeParse(p).success).toBe(true);
    expect(p).toMatchObject({ version: 1, source: 'discord', guildId: GUILD, sentAt: sentAt.toISOString() });
    expect(p.events.map((e) => e.id)).toEqual(['1', '3']);
    expect(p.events[0]!.updatedAt).toBe(sentAt.toISOString());
    expect(p.events[1]!.updatedAt).toBe(seen.toISOString());
  });
});

describe('Syncer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(events: () => ScheduledEventLike[] | Promise<ScheduledEventLike[]>) {
    const sent: SyncPayloadV1[] = [];
    const fetchEvents = vi.fn(async () => events());
    const syncer = new Syncer({
      guildId: GUILD,
      fetchEvents,
      publisher: { publish: async (p) => (sent.push(p), 'sent') },
      log: silentLog,
      intervalMs: 15 * 60_000,
      debounceMs: 2_000,
      fetchRetryMs: 30_000,
    });
    return { syncer, sent, fetchEvents };
  }

  it('batches a burst of changes into one update after ~2s', async () => {
    const { syncer, sent, fetchEvents } = setup(() => [fakeEvent()]);
    syncer.noteChange('a');
    await vi.advanceTimersByTimeAsync(500);
    syncer.noteChange('b');
    syncer.noteChange('c');
    await vi.advanceTimersByTimeAsync(1_499);
    expect(fetchEvents).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it('resyncs on the timer', async () => {
    const { syncer, fetchEvents } = setup(() => []);
    syncer.start();
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 1);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(fetchEvents).toHaveBeenCalledTimes(2);
    await syncer.stop();
  });

  it('a deleted event is simply missing from the next list', async () => {
    let events = [fakeEvent({ id: '1' }), fakeEvent({ id: '2' })];
    const { syncer, sent } = setup(() => events);
    await syncer.syncNow();
    events = [fakeEvent({ id: '1' })];
    await syncer.syncNow();
    expect(sent.map((p) => p.events.map((e) => e.id))).toEqual([['1', '2'], ['1']]);
  });

  it('retries after a Discord fetch failure', async () => {
    let fail = true;
    const { syncer, sent, fetchEvents } = setup(() => {
      if (fail) {
        fail = false;
        throw new Error('discord down');
      }
      return [fakeEvent()];
    });
    await syncer.syncNow();
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchEvents).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(1);
  });

  it('never runs two fetches at once; a request during a run triggers one more run', async () => {
    let resolveFirst!: (v: ScheduledEventLike[]) => void;
    let calls = 0;
    const { syncer, sent } = setup(() => {
      calls++;
      return calls === 1 ? new Promise((r) => (resolveFirst = r)) : [fakeEvent({ id: 'new' })];
    });
    const first = syncer.syncNow();
    syncer.syncNow();
    syncer.syncNow();
    expect(calls).toBe(1);
    resolveFirst([fakeEvent({ id: 'old' })]);
    await first;
    expect(calls).toBe(2);
    expect(sent.map((p) => p.events[0]!.id)).toEqual(['old', 'new']);
  });
});
