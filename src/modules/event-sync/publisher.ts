import { createHmac } from 'node:crypto';
import type { Logger } from '../../core/logger.js';
import { syncPayloadV1, syncResponseV1, type SyncPayloadV1 } from '../../contract/events.v1.js';

export const TIMESTAMP_HEADER = 'X-UCDEVS-Timestamp';
export const SIGNATURE_HEADER = 'X-UCDEVS-Signature';

/** `sha256=<hex HMAC(secret, `${timestamp}.${rawBody}`)>` (plan.md section 5). */
export function sign(secret: string, timestamp: number, rawBody: string): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export type PublishResult =
  | 'sent' // the website accepted it
  | 'rejected' // 4xx or invalid payload: not retried
  | 'superseded' // a newer list arrived before this one got through
  | 'stopped'; // the publisher was stopped

export interface PublisherOptions {
  url: string;
  secret: string;
  log: Logger;
  fetch?: typeof globalThis.fetch;
  /** Base retry delay in ms. Doubles each attempt. */
  baseDelayMs?: number;
  /** Cap on the retry delay in ms. */
  maxDelayMs?: number;
  /** Per-request timeout in ms. */
  requestTimeoutMs?: number;
  now?: () => number;
}

interface Job {
  payload: SyncPayloadV1;
  resolve: (r: PublishResult) => void;
}

/** Statuses that are worth retrying even though they're 4xx. */
const RETRYABLE_4XX = new Set([408, 429]);

/**
 * Sends sync payloads to the website. Only the latest list matters: if a newer list
 * is published while an older one is waiting to retry, the older one is dropped.
 */
export class Publisher {
  private readonly fetch: typeof globalThis.fetch;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly requestTimeoutMs: number;
  private readonly now: () => number;

  private pending: Job | null = null;
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private stopped = false;

  constructor(private readonly opts: PublisherOptions) {
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.baseDelayMs = opts.baseDelayMs ?? 1_000;
    this.maxDelayMs = opts.maxDelayMs ?? 5 * 60_000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 15_000;
    this.now = opts.now ?? Date.now;
  }

  /** Queue a payload. Resolves once it's sent, rejected, superseded or the publisher stops. */
  publish(payload: SyncPayloadV1): Promise<PublishResult> {
    if (this.stopped) return Promise.resolve('stopped');

    const parsed = syncPayloadV1.safeParse(payload);
    if (!parsed.success) {
      this.opts.log.error({ issues: parsed.error.issues }, 'payload does not match contract v1; not sending');
      return Promise.resolve('rejected');
    }

    return new Promise<PublishResult>((resolve) => {
      this.pending?.resolve('superseded');
      this.pending = { payload: parsed.data, resolve };
      this.wake?.();
      this.loop ??= this.run().finally(() => {
        this.loop = null;
      });
    });
  }

  /** Stop retrying and drop anything queued. Waits for an in-flight request to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.pending?.resolve('stopped');
    this.pending = null;
    this.wake?.();
    await this.loop;
  }

  private async run(): Promise<void> {
    while (this.pending && !this.stopped) {
      const job = this.pending;
      this.pending = null;
      await this.deliver(job);
    }
  }

  private async deliver(job: Job): Promise<void> {
    const log = this.opts.log;
    const body = JSON.stringify(job.payload);
    const count = job.payload.events.length;

    for (let attempt = 0; ; attempt++) {
      const outcome = await this.attempt(body);

      if (outcome.kind === 'ok') {
        log.info({ events: count, accepted: outcome.accepted }, 'sync sent');
        return job.resolve('sent');
      }
      if (outcome.kind === 'fatal') {
        log.error(
          { status: outcome.status, body: outcome.detail },
          'website rejected sync (check SITE_SYNC_SECRET / contract version); not retrying',
        );
        return job.resolve('rejected');
      }

      // A newer list (or stop) may have arrived while the request was in flight.
      if (this.abandon(job)) return;

      const delay = Math.min(this.baseDelayMs * 2 ** attempt, this.maxDelayMs);
      log.warn({ status: outcome.status, err: outcome.detail, attempt: attempt + 1, retryInMs: delay }, 'sync failed; will retry');

      await this.sleep(delay);
      if (this.abandon(job)) return;
    }
  }

  /** Resolves and returns true if this job should give up retrying. */
  private abandon(job: Job): boolean {
    if (this.stopped) {
      job.resolve('stopped');
      return true;
    }
    if (this.pending) {
      this.opts.log.info('newer event list ready; dropping the older one');
      job.resolve('superseded');
      return true;
    }
    return false;
  }

  private async attempt(
    body: string,
  ): Promise<
    | { kind: 'ok'; accepted: number | undefined }
    | { kind: 'fatal'; status: number; detail: string }
    | { kind: 'retry'; status?: number; detail: string }
  > {
    // Fresh timestamp per attempt: the website rejects timestamps more than 5 minutes off.
    const timestamp = Math.floor(this.now() / 1000);
    let res: Response;
    try {
      res = await this.fetch(this.opts.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [TIMESTAMP_HEADER]: String(timestamp),
          [SIGNATURE_HEADER]: sign(this.opts.secret, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
    } catch (err) {
      return { kind: 'retry', detail: err instanceof Error ? err.message : String(err) };
    }

    const text = await res.text().catch(() => '');
    if (res.ok) {
      let accepted: number | undefined;
      try {
        accepted = syncResponseV1.parse(JSON.parse(text)).accepted;
      } catch {
        this.opts.log.warn({ body: text.slice(0, 200) }, 'unexpected response body from website');
      }
      return { kind: 'ok', accepted };
    }
    if (res.status >= 400 && res.status < 500 && !RETRYABLE_4XX.has(res.status)) {
      return { kind: 'fatal', status: res.status, detail: text.slice(0, 500) };
    }
    return { kind: 'retry', status: res.status, detail: text.slice(0, 200) };
  }

  /** Sleep that a newer publish() or stop() can cut short. */
  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, ms);
      this.wake = done;
      function done() {
        clearTimeout(timer);
        resolve();
      }
    }).finally(() => {
      this.wake = null;
    });
  }
}
