import { describe, expect, test } from "vitest";
import { sign, TOLERANCE_SECONDS, verify } from "./lib/hmac";

const SECRET = "test-secret-not-a-real-one";
const BODY = JSON.stringify({ loanId: "abc", status: "sent" });
const NOW = 1_800_000_000_000;

describe("HMAC signing", () => {
  test("produces the documented header format", async () => {
    expect(await sign(SECRET, BODY, NOW)).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
  });

  test("matches a known HMAC-SHA256 vector", async () => {
    // RFC 4231 test case 2. Confirms the runtime primitive is real HMAC-SHA256.
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode("Jefe"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode("what do ya want for nothing?"),
    );
    const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(hex).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
  });

  test("a signature made by sign() is accepted by verify()", async () => {
    const header = await sign(SECRET, BODY, NOW);
    expect(await verify(SECRET, BODY, header, NOW)).toEqual({ ok: true });
  });

  test("is deterministic for the same secret, body and time", async () => {
    expect(await sign(SECRET, BODY, NOW)).toBe(await sign(SECRET, BODY, NOW));
  });
});

describe("HMAC verification rejects", () => {
  test("a missing header", async () => {
    expect(await verify(SECRET, BODY, null, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(await verify(SECRET, BODY, "", NOW)).toEqual({ ok: false, reason: "missing" });
  });

  test("a body changed after signing", async () => {
    const header = await sign(SECRET, BODY, NOW);
    const tampered = BODY.replace("sent", "failed");
    expect(await verify(SECRET, tampered, header, NOW)).toEqual({ ok: false, reason: "mismatch" });
  });

  test("a signature made with a different secret", async () => {
    const header = await sign("some-other-secret", BODY, NOW);
    expect(await verify(SECRET, BODY, header, NOW)).toEqual({ ok: false, reason: "mismatch" });
  });

  test("a timestamp changed after signing", async () => {
    const header = (await sign(SECRET, BODY, NOW)).replace("t=1800000000", "t=1800000001");
    expect(await verify(SECRET, BODY, header, NOW)).toEqual({ ok: false, reason: "mismatch" });
  });

  test("a replay after the tolerance window", async () => {
    const header = await sign(SECRET, BODY, NOW);
    const later = NOW + (TOLERANCE_SECONDS + 1) * 1000;
    expect(await verify(SECRET, BODY, header, later)).toEqual({ ok: false, reason: "stale" });
  });

  test("a timestamp from the future", async () => {
    const header = await sign(SECRET, BODY, NOW + (TOLERANCE_SECONDS + 60) * 1000);
    expect(await verify(SECRET, BODY, header, NOW)).toEqual({ ok: false, reason: "stale" });
  });

  test("accepts a request just inside the tolerance window", async () => {
    const header = await sign(SECRET, BODY, NOW);
    const later = NOW + (TOLERANCE_SECONDS - 1) * 1000;
    expect(await verify(SECRET, BODY, header, later)).toEqual({ ok: true });
  });

  test.each([
    ["no version part", "t=1800000000"],
    ["no timestamp", `v1=${"a".repeat(64)}`],
    ["a short digest", "t=1800000000,v1=abc123"],
    ["a non-hex digest", `t=1800000000,v1=${"z".repeat(64)}`],
    ["a non-numeric timestamp", `t=soon,v1=${"a".repeat(64)}`],
    ["garbage", "hello"],
  ])("a malformed header: %s", async (_label, header) => {
    expect(await verify(SECRET, BODY, header, NOW)).toEqual({ ok: false, reason: "malformed" });
  });

  test("an empty secret is a programming error, not a pass", async () => {
    await expect(sign("", BODY, NOW)).rejects.toThrow();
    const header = await sign(SECRET, BODY, NOW);
    await expect(verify("", BODY, header, NOW)).rejects.toThrow();
  });
});
