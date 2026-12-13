import type { GatewayIntentBits } from 'discord.js';
import type { BotModule, ModuleContext } from './module.js';
import type { Logger } from './logger.js';

export class ModuleRegistry {
  private readonly started: BotModule[] = [];

  private constructor(
    readonly modules: readonly BotModule[],
    private readonly log: Logger,
  ) {}

  /** Picks the enabled modules out of everything available. Unknown names are a config error. */
  static select(available: readonly BotModule[], enabled: readonly string[], log: Logger): ModuleRegistry {
    const byName = new Map(available.map((m) => [m.name, m]));
    const unknown = enabled.filter((n) => !byName.has(n));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown module(s) in MODULES: ${unknown.join(', ')}. Available: ${[...byName.keys()].join(', ')}`,
      );
    }
    const modules = [...new Set(enabled)].map((n) => byName.get(n)!);
    return new ModuleRegistry(modules, log);
  }

  /** Union of every enabled module's gateway intents. */
  get intents(): GatewayIntentBits[] {
    return [...new Set(this.modules.flatMap((m) => m.intents))];
  }

  async startAll(ctx: Omit<ModuleContext, 'log'>): Promise<void> {
    for (const mod of this.modules) {
      const log = this.log.child({ module: mod.name });
      await mod.start({ ...ctx, log });
      this.started.push(mod);
      log.info({ commands: mod.commands?.length ?? 0 }, 'module started');
    }
  }

  /** Stops modules in reverse start order. One module failing to stop doesn't block the others. */
  async stopAll(): Promise<void> {
    for (const mod of [...this.started].reverse()) {
      try {
        await mod.stop?.();
        this.log.info({ module: mod.name }, 'module stopped');
      } catch (err) {
        this.log.error({ module: mod.name, err }, 'module failed to stop cleanly');
      }
    }
    this.started.length = 0;
  }
}
