import { GuildScheduledEventEntityType, GuildScheduledEventStatus } from 'discord.js';
import { pino } from 'pino';
import type { ScheduledEventLike } from '../src/modules/event-sync/mapper.js';

export const silentLog = pino({ level: 'silent' });

export function fakeEvent(overrides: Partial<Omit<ScheduledEventLike, 'coverImageURL'>> & { cover?: string | null } = {}): ScheduledEventLike {
  const { cover = 'abc123', ...rest } = overrides;
  const id = rest.id ?? '1180000000000000001';
  return {
    id,
    name: 'Hack Night',
    description: 'Three hours, free pizza',
    scheduledStartAt: new Date('2027-02-24T07:00:00.000Z'),
    scheduledEndAt: new Date('2027-02-24T10:00:00.000Z'),
    status: GuildScheduledEventStatus.Scheduled,
    entityType: GuildScheduledEventEntityType.External,
    entityMetadata: { location: 'Building 11, Room B12' },
    channel: null,
    url: `https://discord.com/events/123456789012345678/${id}`,
    ...rest,
    coverImageURL: (opts) =>
      cover ? `https://cdn.discordapp.com/guild-events/${id}/${cover}.${opts?.extension ?? 'webp'}?size=${opts?.size ?? 1024}` : null,
  } as ScheduledEventLike;
}
