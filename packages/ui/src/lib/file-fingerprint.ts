import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/**
 * SHA-256 hex of a file's bytes, lowercase: the value the API's `content_hash` expects.
 *
 * Streamed, so only one chunk of the file is in memory at a time, whatever its size. That is why
 * this uses `@noble/hashes`: Web Crypto's `digest` only takes the whole file at once. Throws if
 * the file cannot be read, and the caller holds it without a fingerprint.
 */
export const fingerprintFile = async (file: File): Promise<string> => {
  const hash = sha256.create();
  // A reader rather than `for await`: Safari cannot iterate a ReadableStream.
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return bytesToHex(hash.digest());
};
