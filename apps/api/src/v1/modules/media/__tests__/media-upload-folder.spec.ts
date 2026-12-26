import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from '../media.repository';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

/** An upload is always filed somewhere: the folder asked for when it is the user's, else their root. */
describe('MediaRepository.resolveUploadFolderId', () => {
  const repository = new MediaRepository({ pagination: null } as unknown as RequestService);

  beforeEach(() => {
    mockRaw.mockReset();
  });

  it('uses the requested folder when it is the user\'s own, looked up by public id and user', async () => {
    mockRaw.mockResolvedValueOnce({ rows: [{ id: '42' }] });

    await expect(repository.resolveUploadFolderId(7, 'pub-1')).resolves.toEqual({ id: 42, fellBackToRoot: false });

    const [sql, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/WHERE user_id = \$1 AND public_id = \$2/);
    expect(params).toEqual([7, 'pub-1']);
  });

  it('falls back to the root when the folder is not theirs, and says so', async () => {
    mockRaw
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 1 }] });

    await expect(repository.resolveUploadFolderId(7, 'someone-elses')).resolves.toEqual({
      id: 1,
      fellBackToRoot: true,
    });
  });

  it('uses (and creates on first use) the root when no folder is asked for', async () => {
    mockRaw.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: 1 }] });

    await expect(repository.resolveUploadFolderId(7)).resolves.toEqual({ id: 1, fellBackToRoot: false });

    // Insert first, then a separate read, so a concurrent first upload can't make it come back empty.
    const [insertSql, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    expect(insertSql).toMatch(/ON CONFLICT \(user_id\) WHERE is_root DO NOTHING/);
    expect(params).toEqual([7]);
    expect(mockRaw).toHaveBeenCalledTimes(2);
  });
});
