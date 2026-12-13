import { GuildScheduledEventEntityType, GuildScheduledEventStatus } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { contractEventV1 } from '../src/contract/events.v1.js';
import { isPublishable, mapEvent } from '../src/modules/event-sync/mapper.js';
import { fakeEvent } from './helpers.js';

const now = new Date('2026-12-13T05:00:00.000Z');

describe('mapEvent', () => {
  it('maps an external event with every field', () => {
    const out = mapEvent(fakeEvent(), now);
    expect(out).toEqual({
      id: '1180000000000000001',
      title: 'Hack Night',
      description: 'Three hours, free pizza',
      startsAt: '2027-02-24T07:00:00.000Z',
      endsAt: '2027-02-24T10:00:00.000Z',
      location: 'Building 11, Room B12',
      status: 'scheduled',
      imageUrl: 'https://cdn.discordapp.com/guild-events/1180000000000000001/abc123.png?size=2048',
      url: 'https://discord.com/events/123456789012345678/1180000000000000001',
      updatedAt: '2026-12-13T05:00:00.000Z',
    });
    expect(contractEventV1.safeParse(out).success).toBe(true);
  });

  it.each([
    ['voice', GuildScheduledEventEntityType.Voice],
    ['stage', GuildScheduledEventEntityType.StageInstance],
  ])('uses the channel name for %s events', (_label, entityType) => {
    const out = mapEvent(fakeEvent({ entityType, entityMetadata: null, channel: { name: 'general-vc' } }), now);
    expect(out?.location).toBe('Discord: #general-vc');
  });

  it('falls back to "Discord" when the channel is not cached', () => {
    const out = mapEvent(fakeEvent({ entityType: GuildScheduledEventEntityType.Voice, entityMetadata: null, channel: null }), now);
    expect(out?.location).toBe('Discord');
  });

  it('handles events without an image, end time or description', () => {
    const out = mapEvent(fakeEvent({ cover: null, scheduledEndAt: null, description: null }), now);
    expect(out).toMatchObject({ imageUrl: null, endsAt: null, description: '' });
    expect(contractEventV1.safeParse(out).success).toBe(true);
  });

  it('maps active events', () => {
    expect(mapEvent(fakeEvent({ status: GuildScheduledEventStatus.Active }), now)?.status).toBe('active');
  });

  it.each([
    ['completed', GuildScheduledEventStatus.Completed],
    ['cancelled', GuildScheduledEventStatus.Canceled],
  ])('filters out %s events', (_label, status) => {
    const e = fakeEvent({ status });
    expect(isPublishable(e)).toBe(false);
    expect(mapEvent(e, now)).toBeNull();
  });

  it('filters out events with no start time', () => {
    expect(mapEvent(fakeEvent({ scheduledStartAt: null }), now)).toBeNull();
  });
});
