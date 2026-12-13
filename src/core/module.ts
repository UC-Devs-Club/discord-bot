import type { Client, GatewayIntentBits, SlashCommandBuilder } from 'discord.js';
import type { Config } from './config.js';
import type { Logger } from './logger.js';

export interface ModuleContext {
  client: Client;
  config: Config;
  log: Logger;
}

export interface BotModule {
  name: string;
  /** Discord permissions (gateway intents) this module needs. The core combines them. */
  intents: GatewayIntentBits[];
  /** Slash commands this module adds (empty for event-sync). */
  commands?: Pick<SlashCommandBuilder, 'name' | 'toJSON'>[];
  /** Attach listeners and start timers. Called before the client logs in. */
  start(ctx: ModuleContext): Promise<void> | void;
  /** Stop timers and clean up when shutting down. */
  stop?(): Promise<void> | void;
}
