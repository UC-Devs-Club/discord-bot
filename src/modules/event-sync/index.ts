import { Events, GatewayIntentBits, type GuildScheduledEvent, type PartialGuildScheduledEvent } from 'discord.js';
import type { BotModule } from '../../core/module.js';
import { Publisher } from './publisher.js';
import { Syncer } from './reconcile.js';

let syncer: Syncer | null = null;
let publisher: Publisher | null = null;

export const eventSync: BotModule = {
  name: 'event-sync',
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildScheduledEvents],
  commands: [],

  start({ client, config, log }) {
    // config.ts guarantees these when event-sync is enabled.
    const url = config.siteSyncUrl!;
    const secret = config.siteSyncSecret!;

    publisher = new Publisher({ url, secret, log: log.child({ part: 'publisher' }) });
    const s = new Syncer({
      guildId: config.guildId,
      publisher,
      log: log.child({ part: 'sync' }),
      intervalMs: config.reconcileIntervalMinutes * 60_000,
      fetchEvents: async () => {
        const guild = await client.guilds.fetch(config.guildId);
        return (await guild.scheduledEvents.fetch()).values();
      },
    });
    syncer = s;

    const onChange =
      (kind: string) => (event: GuildScheduledEvent | PartialGuildScheduledEvent) => {
        if (event.guildId !== config.guildId) return;
        log.info({ kind, eventId: event.id, name: event.name ?? undefined }, 'scheduled event changed');
        s.noteChange(event.id);
      };

    client.on(Events.GuildScheduledEventCreate, onChange('create'));
    client.on(Events.GuildScheduledEventUpdate, (_old, event) => onChange('update')(event));
    client.on(Events.GuildScheduledEventDelete, onChange('delete'));

    client.once(Events.ClientReady, (c) => {
      if (!c.guilds.cache.has(config.guildId)) {
        log.error({ guildId: config.guildId }, 'bot is not in the configured guild; invite it first');
      }
      log.info('ready; running initial resync');
      s.schedule(0);
    });

    // Resync after the gateway reconnects in case changes were missed while disconnected.
    client.on(Events.ShardResume, () => {
      log.info('gateway resumed; scheduling resync');
      s.schedule();
    });

    s.start();
  },

  async stop() {
    await syncer?.stop();
    await publisher?.stop();
    syncer = publisher = null;
  },
};
