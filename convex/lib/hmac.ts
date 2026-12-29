/**
 * HMAC-SHA256 request signing, used in both directions between Convex and n8n.
 *
 * Header:  X-LendLoop-Signature: t=<unix seconds>,v1=<hex digest>
 * Digest:  HMAC-SHA256(secret, "<t>.<raw request body>")
 *
 * Putting the timestamp inside the signed string means a captured request
 * stops being valid after TOLERANCE_SECONDS, and nobody can change the
 * timestamp without the secret.
 *
 * Uses Web Crypto only, so it runs unchanged in the Convex runtime and in tests.
 */

export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const TOLERANCE_SECONDS = 300;

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

const encoder = new TextEncoder();

async function importKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error("HMAC secret is empty.");
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (hex.length !== 64 || !/^[0-9a-f]+$/.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** Builds the signature header value for `body`. */
export async function sign(
  secret: string,
  body: string,
  nowMs: number = Date.now(),
): Promise<string> {
  const t = Math.floor(nowMs / 1000);
  const key = await importKey(secret);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${body}`));
  return `t=${t},v1=${toHex(digest)}`;
}

/** Checks a signature header against the exact bytes that were received. */
export async function verify(
  secret: string,
  body: string,
  header: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<VerifyResult> {
  if (!header) return { ok: false, reason: "missing" };

  const parts = new Map<string, string>();
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq > 0) parts.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  const t = parts.get("t") ?? "";
  const signature = fromHex(parts.get("v1") ?? "");
  if (!/^\d{1,12}$/.test(t) || !signature) return { ok: false, reason: "malformed" };

  // Reject old requests and ones dated in the future (clock skew or forgery).
  const ageSeconds = Math.abs(Math.floor(nowMs / 1000) - Number(t));
  if (ageSeconds > TOLERANCE_SECONDS) return { ok: false, reason: "stale" };

  // subtle.verify compares in constant time, so timing reveals nothing.
  const key = await importKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    encoder.encode(`${t}.${body}`),
  );
  return valid ? { ok: true } : { ok: false, reason: "mismatch" };
}
