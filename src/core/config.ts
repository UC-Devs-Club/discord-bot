import { z } from 'zod';

const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'] as const;

const configSchema = z
  .object({
    DISCORD_TOKEN: z.string().min(1, 'DISCORD_TOKEN is required'),
    DISCORD_GUILD_ID: z.string().regex(/^\d{17,20}$/, 'DISCORD_GUILD_ID must be a Discord snowflake'),
    MODULES: z
      .string()
      .default('event-sync')
      .transform((s) =>
        s
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean),
      ),
    SITE_SYNC_URL: z.url().optional(),
    SITE_SYNC_SECRET: z.string().min(32, 'SITE_SYNC_SECRET must be at least 32 characters').optional(),
    RECONCILE_INTERVAL_MINUTES: z.coerce.number().positive().default(15),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  })
  .superRefine((env, ctx) => {
    if (env.MODULES.includes('event-sync')) {
      if (!env.SITE_SYNC_URL) {
        ctx.addIssue({ code: 'custom', path: ['SITE_SYNC_URL'], message: 'required when event-sync is enabled' });
      }
      if (!env.SITE_SYNC_SECRET) {
        ctx.addIssue({ code: 'custom', path: ['SITE_SYNC_SECRET'], message: 'required when event-sync is enabled' });
      }
    }
  })
  .transform((env) => ({
    discordToken: env.DISCORD_TOKEN,
    guildId: env.DISCORD_GUILD_ID,
    modules: env.MODULES,
    siteSyncUrl: env.SITE_SYNC_URL,
    siteSyncSecret: env.SITE_SYNC_SECRET,
    reconcileIntervalMinutes: env.RECONCILE_INTERVAL_MINUTES,
    logLevel: env.LOG_LEVEL,
  }));

export type Config = z.output<typeof configSchema>;

/** Parses environment variables. Throws with a readable message on bad config. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Treat empty strings (e.g. `FOO=` in .env) as unset so defaults/optionals apply.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const result = configSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return result.data;
}
