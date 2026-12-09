import { redactJobData } from '../job-trace';

describe('redactJobData: edit values never reach the logs', () => {
  it('keeps the key names of an edit payload and drops its values (title and place)', () => {
    const data = {
      batch_id: 12,
      update: {
        title: 'Dusk over the bay',
        location: { formatted: 'Rua X, Lisbon', latitude: 38.7, longitude: -9.1 },
        is_active: false,
      },
    };

    const loggable = redactJobData(data) as typeof data;

    expect(loggable.batch_id).toBe(12);
    expect(loggable.update).toEqual({ title: '[redacted]', location: '[redacted]', is_active: '[redacted]' });
    expect(JSON.stringify(loggable)).not.toMatch(/Dusk|Lisbon|38\.7/);
  });

  it('leaves other data as it was', () => {
    expect(redactJobData({ user_id: 7, folder_id: 42 })).toEqual({ user_id: 7, folder_id: 42 });
  });
});
