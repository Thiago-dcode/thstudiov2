import { errorDetails } from '../logging.js';

describe('errorDetails', () => {
  it('leaves out extra properties, such as the URL of an invalid-URL error', () => {
    let error: unknown;
    try {
      new URL('redis://user:hunter2@host:not-a-port');
    } catch (thrown) {
      error = thrown;
    }

    expect(errorDetails(error)).toMatchObject({
      error_code: 'ERR_INVALID_URL',
    });
    expect(JSON.stringify(errorDetails(error))).not.toContain('hunter2');
  });

  it.each([new Error('Invalid to: ross@example.com'), 'ross@example.com'])(
    'masks email addresses',
    (thrown) => {
      expect(JSON.stringify(errorDetails(thrown))).not.toContain(
        'ross@example.com',
      );
    },
  );
});
