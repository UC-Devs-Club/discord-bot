import { GatewayIntentBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import type { BotModule } from '../src/core/module.js';
import { ModuleRegistry } from '../src/core/registry.js';
import { silentLog } from './helpers.js';

const mod = (name: string, intents: GatewayIntentBits[], order: string[]): BotModule => ({
  name,
  intents,
  start: () => void order.push(`start:${name}`),
  stop: () => void order.push(`stop:${name}`),
});

describe('ModuleRegistry', () => {
  it('combines intents, starts in order and stops in reverse', async () => {
    const order: string[] = [];
    const a = mod('a', [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents], order);
    const b = mod('b', [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers], order);
    const reg = ModuleRegistry.select([a, b, mod('c', [], order)], ['a', 'b'], silentLog);

    expect(reg.intents.sort()).toEqual(
      [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents, GatewayIntentBits.GuildMembers].sort(),
    );
    await reg.startAll({ client: {} as never, config: {} as never });
    await reg.stopAll();
    expect(order).toEqual(['start:a', 'start:b', 'stop:b', 'stop:a']);
  });

  it('rejects unknown module names', () => {
    expect(() => ModuleRegistry.select([], ['nope'], silentLog)).toThrow(/Unknown module/);
  });

  it('keeps stopping other modules when one throws', async () => {
    const stopped = vi.fn();
    const bad: BotModule = { name: 'bad', intents: [], start() {}, stop: () => { throw new Error('x'); } };
    const good: BotModule = { name: 'good', intents: [], start() {}, stop: stopped };
    const reg = ModuleRegistry.select([good, bad], ['good', 'bad'], silentLog);
    await reg.startAll({ client: {} as never, config: {} as never });
    await reg.stopAll();
    expect(stopped).toHaveBeenCalled();
  });
});
