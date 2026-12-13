import { createClient } from './core/client.js';
import { loadConfig } from './core/config.js';
import { createLogger } from './core/logger.js';
import type { BotModule } from './core/module.js';
import { ModuleRegistry } from './core/registry.js';
import { eventSync } from './modules/event-sync/index.js';

/** Every module the bot knows about. Add new modules here; enable them with MODULES. */
const AVAILABLE_MODULES: BotModule[] = [eventSync];

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }

  const log = createLogger(config.logLevel);
  const registry = ModuleRegistry.select(AVAILABLE_MODULES, config.modules, log);
  const client = createClient(registry.intents);

  client.on('error', (err) => log.error({ err }, 'discord client error'));
  client.on('warn', (msg) => log.warn(msg));
  client.once('clientReady', (c) => log.info({ user: c.user.tag, guilds: c.guilds.cache.size }, 'logged in'));

  await registry.startAll({ client, config });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    const force = setTimeout(() => process.exit(1), 20_000);
    force.unref();
    await registry.stopAll();
    await client.destroy();
    log.flush();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  log.info({ modules: registry.modules.map((m) => m.name) }, 'logging in');
  await client.login(config.discordToken);
}

main().catch((err) => {
  console.error('fatal:', err);
  process.exit(1);
});
