import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SyncPayloadV1 } from '../src/contract/events.v1.js';
import { Publisher, SIGNATURE_HEADER, TIMESTAMP_HEADER, sign } from '../src/modules/event-sync/publisher.js';
import { silentLog } from './helpers.js';

const SECRET = 'x'.repeat(64);
const URL = 'https://site.test/api/events/sync';

function payload(title = 'Hack Night'): SyncPayloadV1 {
  return {
    version: 1,
    source: 'discord',
    guildId: '123456789012345678',
    sentAt: '2026-12-13T05:00:00.000Z',
    events: [
      {
        id: '1',
        title,
        description: '',
        startsAt: '2027-02-24T07:00:00.000Z',
        endsAt: null,
        location: 'Room B12',
        status: 'scheduled',
        imageUrl: null,
        url: 'https://discord.com/events/1/1',
        updatedAt: '2026-12-13T05:00:00.000Z',
      },
    ],
  };
}

const ok = () => new Response(JSON.stringify({ accepted: 1 }), { status: 200 });
const status = (s: number) => new Response('nope', { status: s });

function make(fetch: typeof globalThis.fetch, extra: Partial<ConstructorParameters<typeof Publisher>[0]> = {}) {
  return new Publisher({ url: URL, secret: SECRET, log: silentLog, fetch, baseDelayMs: 1, maxDelayMs: 4, ...extra });
}

describe('sign', () => {
  it('produces sha256=<hex hmac of "timestamp.body">', () => {
    const expected = createHmac('sha256', SECRET).update('1700000000.{"a":1}').digest('hex');
    expect(sign(SECRET, 1700000000, '{"a":1}')).toBe(`sha256=${expected}`);
  });
});

describe('Publisher', () => {
  it('sends a signed request with the raw JSON body', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(ok());
    const p = make(fetch, { now: () => 1_765_600_000_123 });

    await expect(p.publish(payload())).resolves.toBe('sent');

    const [url, init] = fetch.mock.calls[0]!;
    const headers = init!.headers as Record<string, string>;
    expect(url).toBe(URL);
    expect(init!.method).toBe('POST');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[TIMESTAMP_HEADER]).toBe('1765600000');
    expect(headers[SIGNATURE_HEADER]).toBe(sign(SECRET, 1765600000, init!.body as string));
    expect(JSON.parse(init!.body as string)).toEqual(payload());
  });

  it('retries network errors and 5xx with increasing delays', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(status(502))
      .mockResolvedValueOnce(status(503))
      .mockResolvedValueOnce(ok());
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    await expect(make(fetch, { baseDelayMs: 1, maxDelayMs: 1000 }).publish(payload())).resolves.toBe('sent');

    expect(fetch).toHaveBeenCalledTimes(4);
    const delays = setTimeoutSpy.mock.calls.map((c) => c[1]).filter((d) => d !== undefined && d < 1000);
    expect(delays).toEqual([1, 2, 4]);
    setTimeoutSpy.mockRestore();
  });

  it('caps the retry delay', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    for (let i = 0; i < 6; i++) fetch.mockResolvedValueOnce(status(500));
    fetch.mockResolvedValueOnce(ok());
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    await make(fetch, { baseDelayMs: 1, maxDelayMs: 8 }).publish(payload());

    const delays = setTimeoutSpy.mock.calls.map((c) => c[1]).filter((d) => d !== undefined && d <= 8);
    expect(delays).toEqual([1, 2, 4, 8, 8, 8]);
    setTimeoutSpy.mockRestore();
  });

  it.each([400, 401, 403, 404])('does not retry %i', async (code) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(status(code));
    await expect(make(fetch).publish(payload())).resolves.toBe('rejected');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries 429', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(status(429)).mockResolvedValueOnce(ok());
    await expect(make(fetch).publish(payload())).resolves.toBe('sent');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('drops an older list that is retrying when a newer one is ready', async () => {
    const bodies: string[] = [];
    let failFirst = true;
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const body = init!.body as string;
      bodies.push(JSON.parse(body).events[0].title);
      if (failFirst) {
        failFirst = false;
        return status(500);
      }
      return ok();
    });
    const p = make(fetch, { baseDelayMs: 10_000, maxDelayMs: 10_000 });

    const older = p.publish(payload('old'));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const newer = p.publish(payload('new'));

    await expect(older).resolves.toBe('superseded');
    await expect(newer).resolves.toBe('sent');
    expect(bodies).toEqual(['old', 'new']);
  });

  it('only sends the latest of several queued lists', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const titles: string[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      titles.push(JSON.parse(init!.body as string).events[0].title);
      if (titles.length === 1) await gate;
      return ok();
    });
    const p = make(fetch);

    const a = p.publish(payload('a'));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const b = p.publish(payload('b'));
    const c = p.publish(payload('c'));
    release();

    expect(await Promise.all([a, b, c])).toEqual(['sent', 'superseded', 'sent']);
    expect(titles).toEqual(['a', 'c']);
  });

  it('rejects payloads that do not match the contract without sending', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const bad = { ...payload(), events: [{ ...payload().events[0]!, startsAt: 'tomorrow' }] };
    await expect(make(fetch).publish(bad)).resolves.toBe('rejected');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stop() ends a retry loop', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(status(500));
    const p = make(fetch, { baseDelayMs: 60_000, maxDelayMs: 60_000 });
    const result = p.publish(payload());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await p.stop();
    await expect(result).resolves.toBe('stopped');
  });
});
