/**
 * SHA-256 hex of a file's bytes, lowercase: the value the API's `content_hash` expects.
 *
 * Web Crypto rather than `node:crypto`, so it runs in the browser. `crypto.subtle` exists only in
 * secure contexts (https and localhost); elsewhere this throws, and the caller holds the file
 * without a fingerprint.
 */
export const fingerprintFile = async (file: File): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};
