import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';

const base = {
  DISCORD_TOKEN: 'token',
  DISCORD_GUILD_ID: '123456789012345678',
  SITE_SYNC_URL: 'https://site.test/api/events/sync',
  SITE_SYNC_SECRET: 'x'.repeat(64),
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(base)).toMatchObject({
      modules: ['event-sync'],
      reconcileIntervalMinutes: 15,
      logLevel: 'info',
    });
  });

  it('parses MODULES and numbers', () => {
    const c = loadConfig({ ...base, MODULES: ' event-sync , other ', RECONCILE_INTERVAL_MINUTES: '5' });
    expect(c.modules).toEqual(['event-sync', 'other']);
    expect(c.reconcileIntervalMinutes).toBe(5);
  });

  it('requires the site settings only when event-sync is enabled', () => {
    expect(() => loadConfig({ ...base, SITE_SYNC_URL: '' })).toThrow(/SITE_SYNC_URL/);
    expect(() => loadConfig({ DISCORD_TOKEN: 't', DISCORD_GUILD_ID: base.DISCORD_GUILD_ID, MODULES: 'other' })).not.toThrow();
  });

  it('rejects short secrets and bad guild ids', () => {
    expect(() => loadConfig({ ...base, SITE_SYNC_SECRET: 'short' })).toThrow(/SITE_SYNC_SECRET/);
    expect(() => loadConfig({ ...base, DISCORD_GUILD_ID: 'ucdevs' })).toThrow(/DISCORD_GUILD_ID/);
  });

  it('fails without a token', () => {
    expect(() => loadConfig({ ...base, DISCORD_TOKEN: undefined })).toThrow(/DISCORD_TOKEN/);
  });
});
