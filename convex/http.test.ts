import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SIGNATURE_HEADER, sign, verify } from "./lib/hmac";
import { day, drill, setup, TODAY } from "./test.setup";

/**
 * The n8n integration, in both directions: the signed HTTP endpoints n8n
 * calls, and the signed webhook Convex sends.
 */

const INBOUND_SECRET = "test-inbound-secret";
const OUTBOUND_SECRET = "test-outbound-secret";
const WEBHOOK_URL = "https://n8n.test/webhook/lendloop-loan-event";

beforeEach(() => {
  process.env.N8N_TO_LENDLOOP_SECRET = INBOUND_SECRET;
  process.env.LENDLOOP_TO_N8N_SECRET = OUTBOUND_SECRET;
  process.env.N8N_LOAN_EVENT_WEBHOOK_URL = WEBHOOK_URL;
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

type T = Awaited<ReturnType<typeof setup>>["t"];

async function post(t: T, path: string, body: unknown, secret: string | null = INBOUND_SECRET) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret) headers[SIGNATURE_HEADER] = await sign(secret, raw);
  return t.fetch(path, { method: "POST", headers, body: raw });
}

/** Ada's drill, lent to Ben, due back three days ago. */
async function withOverdueLoan() {
  const ctx = await setup();
  const toolId = await ctx.as.ada.mutation(api.tools.create, drill);
  const loanId = await ctx.t.run((db) =>
    db.db.insert("loans", {
      toolId,
      ownerId: ctx.ids.ada,
      borrowerId: ctx.ids.ben,
      startDate: day(-10),
      endDate: day(-3),
      status: "approved",
    }),
  );
  return { ...ctx, toolId, loanId };
}

const events = (t: T) => t.run((ctx) => ctx.db.query("automationEvents").collect());

describe("n8n -> Convex: signature checks", () => {
  const paths = ["/n8n/overdue-loans", "/n8n/reminders", "/n8n/errors"];

  test.each(paths)("%s rejects an unsigned request", async (path) => {
    const { t } = await setup();
    const response = await post(t, path, {}, null);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid signature" });
  });

  test.each(paths)("%s rejects a request signed with the wrong secret", async (path) => {
    const { t } = await setup();
    expect((await post(t, path, {}, "wrong-secret")).status).toBe(401);
    // The outbound secret must not work inbound either.
    expect((await post(t, path, {}, OUTBOUND_SECRET)).status).toBe(401);
  });

  test("rejects a body changed after signing", async () => {
    const { t, loanId } = await withOverdueLoan();
    const signed = JSON.stringify({ loanId, reminderKey: "x", status: "failed" });
    const response = await t.fetch("/n8n/reminders", {
      method: "POST",
      headers: { [SIGNATURE_HEADER]: await sign(INBOUND_SECRET, signed) },
      body: signed.replace("failed", "sent"),
    });
    expect(response.status).toBe(401);
    expect(await events(t)).toEqual([]);
  });

  test("rejects a replayed request once it is older than the tolerance", async () => {
    const { t } = await setup();
    const raw = "{}";
    const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
    const response = await t.fetch("/n8n/overdue-loans", {
      method: "POST",
      headers: { [SIGNATURE_HEADER]: await sign(INBOUND_SECRET, raw, tenMinutesAgo) },
      body: raw,
    });
    expect(response.status).toBe(401);
  });

  test("refuses everything when the secret is not configured", async () => {
    const { t } = await setup();
    delete process.env.N8N_TO_LENDLOOP_SECRET;
    // Even a request "signed" with an empty secret must not get through.
    expect((await post(t, "/n8n/overdue-loans", {}, null)).status).toBe(503);
  });

  test("an unsigned request writes nothing", async () => {
    const { t, loanId } = await withOverdueLoan();
    const body = { loanId, reminderKey: `reminder:${loanId}:${TODAY}`, status: "sent" };
    expect((await post(t, "/n8n/reminders", body, null)).status).toBe(401);
    expect(await events(t)).toEqual([]);
  });
});

describe("n8n -> Convex: overdue loans", () => {
  test("returns overdue loans with only the fields a reminder needs", async () => {
    const { t, loanId } = await withOverdueLoan();
    const response = await post(t, "/n8n/overdue-loans", {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      asOf: TODAY,
      loans: [
        {
          loanId,
          reminderKey: `reminder:${loanId}:${TODAY}`,
          toolName: "Cordless drill",
          dueDate: day(-3),
          daysOverdue: 3,
          borrower: { firstName: "Ben", email: "ben@example.com" },
        },
      ],
    });
  });

  test("leaves out loans that are not overdue, returned, or only pending", async () => {
    const { t, as, ids, toolId, loanId } = await withOverdueLoan();
    await as.ada.mutation(api.loans.markReturned, { loanId });
    const insert = (status: "approved" | "pending", endDate: string) =>
      t.run((ctx) =>
        ctx.db.insert("loans", {
          toolId,
          ownerId: ids.ada,
          borrowerId: ids.ben,
          startDate: day(-10),
          endDate,
          status,
        }),
      );
    await insert("approved", TODAY); // due today is not overdue yet
    await insert("pending", day(-5)); // never approved
    const { loans } = await (await post(t, "/n8n/overdue-loans", {})).json();
    expect(loans).toEqual([]);
  });
});

describe("n8n -> Convex: reminder write-back is idempotent", () => {
  test("the same write-back sent three times creates one record", async () => {
    const { t, loanId } = await withOverdueLoan();
    const body = { loanId, reminderKey: `reminder:${loanId}:${TODAY}`, status: "sent" };

    const first = await post(t, "/n8n/reminders", body);
    expect(await first.json()).toEqual({ ok: true, duplicate: false });
    for (let i = 0; i < 2; i++) {
      const retry = await post(t, "/n8n/reminders", body);
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ ok: true, duplicate: true });
    }

    const stored = await events(t);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ kind: "overdue_reminder", status: "sent", loanId });
  });

  test("a reminded loan is not offered again the same day", async () => {
    const { t, loanId } = await withOverdueLoan();
    await post(t, "/n8n/reminders", {
      loanId,
      reminderKey: `reminder:${loanId}:${TODAY}`,
      status: "sent",
    });
    const { loans } = await (await post(t, "/n8n/overdue-loans", {})).json();
    expect(loans).toEqual([]);
  });

  test("a failed reminder is offered again, and a later success replaces it", async () => {
    const { t, loanId } = await withOverdueLoan();
    const body = { loanId, reminderKey: `reminder:${loanId}:${TODAY}` };
    await post(t, "/n8n/reminders", { ...body, status: "failed", detail: "SMTP down" });
    expect((await (await post(t, "/n8n/overdue-loans", {})).json()).loans).toHaveLength(1);

    await post(t, "/n8n/reminders", { ...body, status: "sent" });
    const stored = await events(t);
    expect(stored).toHaveLength(1);
    expect(stored[0].status).toBe("sent");

    // A late, out-of-order "failed" must not undo the success.
    await post(t, "/n8n/reminders", { ...body, status: "failed" });
    expect((await events(t))[0].status).toBe("sent");
  });

  test("rejects a key that does not belong to the loan, and unknown loans", async () => {
    const { t, loanId } = await withOverdueLoan();
    const wrongKey = await post(t, "/n8n/reminders", {
      loanId,
      reminderKey: `reminder:someone-else:${TODAY}`,
      status: "sent",
    });
    expect(wrongKey.status).toBe(422);
    const unknown = await post(t, "/n8n/reminders", {
      loanId: "not-a-loan",
      reminderKey: `reminder:not-a-loan:${TODAY}`,
      status: "sent",
    });
    expect(unknown.status).toBe(422);
    const incomplete = await post(t, "/n8n/reminders", { loanId, status: "maybe" });
    expect(incomplete.status).toBe(400);
    expect(await events(t)).toEqual([]);
  });

  test("the reminder shows up as activity on the loan", async () => {
    const { t, as, loanId } = await withOverdueLoan();
    await post(t, "/n8n/reminders", {
      loanId,
      reminderKey: `reminder:${loanId}:${TODAY}`,
      status: "sent",
    });
    const [loan] = await as.ben.query(api.loans.myRequests, { today: TODAY });
    expect(loan.overdue).toBe(true);
    expect(loan.activity).toMatchObject([{ kind: "overdue_reminder", status: "sent" }]);
  });
});

describe("n8n -> Convex: error workflow", () => {
  test("records a failed run once per execution and shows it to admins", async () => {
    const { t, as } = await setup();
    const body = {
      executionId: "4711",
      workflow: "LendLoop - Overdue reminders",
      node: "Fetch overdue loans",
      message: "connect ECONNREFUSED",
    };
    await post(t, "/n8n/errors", body);
    await post(t, "/n8n/errors", body);
    const failures = await as.root.query(api.automation.recentFailures, {});
    expect(failures).toHaveLength(1);
    expect(failures[0].detail).toBe(
      "LendLoop - Overdue reminders / Fetch overdue loans: connect ECONNREFUSED",
    );
  });
});

describe("Convex -> n8n: loan event webhook", () => {
  type Call = { url: string; body: string; signature: string | null };

  /** Replaces fetch with a recorder that answers with the given statuses in turn. */
  function mockN8n(...statuses: number[]) {
    const calls: Call[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        body: String(init?.body),
        signature: headers.get(SIGNATURE_HEADER),
      });
      const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
      return new Response("{}", { status });
    }) as typeof fetch;
    return calls;
  }

  async function requestLoan() {
    const ctx = await setup();
    const toolId = await ctx.as.ada.mutation(api.tools.create, drill);
    const loanId: Id<"loans"> = await ctx.as.ben.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(3),
    });
    return { ...ctx, loanId };
  }

  test("sends a signed payload with only the recipient's details", async () => {
    vi.useFakeTimers();
    const calls = mockN8n(200);
    const { t, loanId } = await requestLoan();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(WEBHOOK_URL);
    // The receiver can verify the exact bytes with the shared secret.
    expect(await verify(OUTBOUND_SECRET, calls[0].body, calls[0].signature)).toEqual({ ok: true });
    expect(await verify(INBOUND_SECRET, calls[0].body, calls[0].signature)).toMatchObject({
      ok: false,
    });

    // A new request notifies the owner (Ada). Nothing about Ben is sent.
    expect(JSON.parse(calls[0].body)).toEqual({
      eventId: `${loanId}:loan.requested`,
      event: "loan.requested",
      loanId,
      toolName: "Cordless drill",
      startDate: day(1),
      endDate: day(3),
      recipient: { firstName: "Ada", email: "ada@example.com" },
    });
    expect(calls[0].body).not.toContain("ben@example.com");
    expect(calls[0].body).not.toContain("18V");

    expect(await events(t)).toMatchObject([
      { kind: "request_notification", status: "sent", loanId },
    ]);
  });

  test("each status change notifies the other party", async () => {
    vi.useFakeTimers();
    const calls = mockN8n(200);
    const { t, as, loanId } = await requestLoan();
    await as.ada.mutation(api.loans.approve, { loanId });
    await as.ada.mutation(api.loans.markReturned, { loanId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const sent = calls.map((c) => JSON.parse(c.body)).map((p) => [p.event, p.recipient.email]);
    expect(sent).toEqual([
      ["loan.requested", "ada@example.com"],
      ["loan.approved", "ben@example.com"],
      ["loan.returned", "ben@example.com"],
    ]);
  });

  test("retries a failing webhook and records success once", async () => {
    vi.useFakeTimers();
    const calls = mockN8n(503, 503, 200);
    const { t, loanId } = await requestLoan();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(3);
    // Every attempt carries the same eventId, so the receiver can de-duplicate.
    expect(new Set(calls.map((c) => JSON.parse(c.body).eventId)).size).toBe(1);
    expect(await events(t)).toMatchObject([{ status: "sent", loanId }]);
  });

  test("gives up after five attempts and leaves a visible failure", async () => {
    vi.useFakeTimers();
    const calls = mockN8n(500);
    const { t, as } = await requestLoan();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(5);
    const failures = await as.root.query(api.automation.recentFailures, {});
    expect(failures).toMatchObject([
      { kind: "request_notification", detail: "n8n responded 500 (attempt 5 of 5)" },
    ]);
  });

  test("does not retry a rejection that retrying cannot fix", async () => {
    vi.useFakeTimers();
    const calls = mockN8n(401);
    const { t } = await requestLoan();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toHaveLength(1);
    expect(await events(t)).toMatchObject([{ status: "failed" }]);
  });

  test("a missing webhook configuration is recorded, not ignored", async () => {
    vi.useFakeTimers();
    delete process.env.LENDLOOP_TO_N8N_SECRET;
    const calls = mockN8n(200);
    const { t } = await requestLoan();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(calls).toHaveLength(0);
    expect(await events(t)).toMatchObject([
      { status: "failed", detail: "n8n webhook URL or secret is not configured" },
    ]);
  });
});
