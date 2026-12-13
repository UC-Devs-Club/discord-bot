import {
  GuildScheduledEventEntityType,
  GuildScheduledEventStatus,
  type GuildScheduledEvent,
} from 'discord.js';
import type { ContractEventV1 } from '../../contract/events.v1.js';

/** The parts of a discord.js GuildScheduledEvent the mapper reads. Keeps the mapper testable. */
export type ScheduledEventLike = Pick<
  GuildScheduledEvent,
  | 'id'
  | 'name'
  | 'description'
  | 'scheduledStartAt'
  | 'scheduledEndAt'
  | 'status'
  | 'entityType'
  | 'entityMetadata'
  | 'url'
> & {
  readonly channel: { readonly name: string } | null;
  coverImageURL(options?: { size?: number; extension?: 'png' }): string | null;
};

const STATUS: Partial<Record<GuildScheduledEventStatus, ContractEventV1['status']>> = {
  [GuildScheduledEventStatus.Scheduled]: 'scheduled',
  [GuildScheduledEventStatus.Active]: 'active',
};

/** True for events that belong on the website: scheduled or happening now, with a start time. */
export function isPublishable(event: ScheduledEventLike): boolean {
  return STATUS[event.status] !== undefined && event.scheduledStartAt !== null;
}

export function mapLocation(event: ScheduledEventLike): string {
  if (event.entityType === GuildScheduledEventEntityType.External) {
    return event.entityMetadata?.location?.trim() ?? '';
  }
  return event.channel ? `Discord: #${event.channel.name}` : 'Discord';
}

/**
 * Discord scheduled event → contract event. Pure function.
 * Returns null for events that shouldn't be published (completed, cancelled, no start time).
 */
export function mapEvent(event: ScheduledEventLike, updatedAt: Date): ContractEventV1 | null {
  const status = STATUS[event.status];
  if (!status || !event.scheduledStartAt) return null;

  return {
    id: event.id,
    title: event.name,
    description: event.description ?? '',
    startsAt: event.scheduledStartAt.toISOString(),
    endsAt: event.scheduledEndAt?.toISOString() ?? null,
    location: mapLocation(event),
    status,
    imageUrl: event.coverImageURL({ size: 2048, extension: 'png' }) ?? null,
    url: event.url,
    updatedAt: updatedAt.toISOString(),
  };
}
