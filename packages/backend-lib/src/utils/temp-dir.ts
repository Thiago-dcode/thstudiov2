import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Runs `fn` with a new temp directory of its own, removed afterwards on success or failure.
 *
 * `mkdtemp` gives every call a unique, unguessable name: parallel jobs and requests never collide,
 * and nothing can plant a symlink at the path beforehand.
 *
 * The OS temp dir is often a small tmpfs (i.e. RAM) inside a container, and a video needs room for
 * the source plus its outputs. `MEDIA_TMP_DIR` points it somewhere else.
 */
export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const base = process.env.MEDIA_TMP_DIR || os.tmpdir();
    const dir = await fs.mkdtemp(path.join(base, 'a11studio-tmp-'));
    try {
        return await fn(dir);
    } finally {
        // Swallowed on purpose: a cleanup failure must never replace the real error on the way
        // out, which for a media job is what the user sees as `failed_reason`.
        await fs.rm(dir, { recursive: true, force: true }).catch(() => { });
    }
}

/** Writes `buffer` to `name` inside `dir` and returns the full path. */
export async function writeTempFile(
    dir: string,
    name: string,
    buffer: Buffer,
): Promise<string> {
    const filePath = path.join(dir, name);
    await fs.writeFile(filePath, buffer);
    return filePath;
}
