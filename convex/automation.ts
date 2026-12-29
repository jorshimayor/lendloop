import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
} from "./_generated/server";
import { firstName, requireAdmin } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { SIGNATURE_HEADER, sign } from "./lib/hmac";
import {
  automationKind,
  automationStatus,
  loanEvent,
  type LoanEvent,
} from "./lib/validators";

/**
 * Everything that talks to n8n, in either direction, goes through here.
 *
 * Outbound (Convex -> n8n): a mutation schedules `deliverLoanEvent`, which
 * signs a minimal payload and POSTs it to the n8n webhook, retrying with
 * backoff. Inbound (n8n -> Convex): the HTTP routes in http.ts verify the
 * signature and then call the internal functions below.
 */

const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 10_000;
/** 30s, 2m, 8m, 32m between attempts. */
const backoffMs = (attempt: number) => 30_000 * 4 ** (attempt - 1);

/**
 * Queue a notification for a loan event. Call from inside the mutation that
 * changed the loan: Convex only runs scheduled work if the mutation commits,
 * so we never notify about a change that was rolled back.
 */
export async function notifyLoanEvent(ctx: MutationCtx, loanId: Id<"loans">, event: LoanEvent) {
  await ctx.scheduler.runAfter(0, internal.automation.deliverLoanEvent, {
    loanId,
    event,
    attempt: 1,
  });
}

/** Who should hear about each event: always the other party. */
const RECIPIENT: Record<LoanEvent, "owner" | "borrower"> = {
  "loan.requested": "owner",
  "loan.cancelled": "owner",
  "loan.approved": "borrower",
  "loan.declined": "borrower",
  "loan.returned": "borrower",
};

/**
 * Builds the webhook payload. This is the data-minimisation boundary: n8n
 * gets one recipient's first name and email, the tool name and the dates.
 * It never sees the other party, the description, roles or user ids.
 */
export const loanEventPayload = internalQuery({
  args: { loanId: v.id("loans"), event: loanEvent },
  handler: async (ctx, { loanId, event }) => {
    const loan = await ctx.db.get("loans", loanId);
    if (!loan) return null;
    const recipientId = RECIPIENT[event] === "owner" ? loan.ownerId : loan.borrowerId;
    const [recipient, tool] = await Promise.all([ctx.db.get("users", recipientId), ctx.db.get("tools", loan.toolId)]);
    if (!recipient?.email) return null;
    return {
      // Stable per loan and event, so n8n and Convex can both de-duplicate.
      eventId: `${loanId}:${event}`,
      event,
      loanId,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { firstName: firstName(recipient), email: recipient.email },
    };
  },
});

/** Signs and sends one loan event to n8n. Retries itself on failure. */
export const deliverLoanEvent = internalAction({
  args: { loanId: v.id("loans"), event: loanEvent, attempt: v.number() },
  handler: async (ctx, { loanId, event, attempt }) => {
    const record = (status: "sent" | "failed", detail?: string) =>
      ctx.runMutation(internal.automation.recordEvent, {
        idempotencyKey: `${loanId}:${event}`,
        kind: "request_notification",
        status,
        loanId,
        detail,
      });

    const url = env.N8N_LOAN_EVENT_WEBHOOK_URL;
    const secret = env.LENDLOOP_TO_N8N_SECRET;
    if (!url || !secret) {
      // Misconfiguration is recorded, not swallowed. It shows up for admins.
      await record("failed", "n8n webhook URL or secret is not configured");
      return;
    }

    const payload = await ctx.runQuery(internal.automation.loanEventPayload, { loanId, event });
    if (!payload) {
      await record("failed", "Recipient has no verified email address");
      return;
    }

    // Sign the exact string that is sent, so the receiver can verify the bytes.
    const body = JSON.stringify(payload);
    let failure: string;
    let retryable = true;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [SIGNATURE_HEADER]: await sign(secret, body),
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) {
        await record("sent");
        return;
      }
      failure = `n8n responded ${response.status}`;
      // A 4xx (bad signature, unknown webhook) will not fix itself on retry.
      retryable = response.status >= 500 || response.status === 408 || response.status === 429;
    } catch (error) {
      failure = error instanceof Error ? error.message : "request failed";
    }

    if (retryable && attempt < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(backoffMs(attempt), internal.automation.deliverLoanEvent, {
        loanId,
        event,
        attempt: attempt + 1,
      });
      return;
    }
    await record("failed", `${failure} (attempt ${attempt} of ${MAX_ATTEMPTS})`);
  },
});

/**
 * The single write path for automation activity. Idempotent: the same key
 * never creates a second row, so a retried webhook or write-back is harmless.
 * A later success may replace an earlier failure, never the other way round.
 */
export const recordEvent = internalMutation({
  args: {
    idempotencyKey: v.string(),
    kind: automationKind,
    status: automationStatus,
    loanId: v.optional(v.id("loans")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationEvents", existing._id, { status: "sent", detail: undefined });
      }
      return { duplicate: true };
    }
    await ctx.db.insert("automationEvents", { ...args, detail: args.detail?.slice(0, 300) });
    return { duplicate: false };
  },
});

export const reminderKey = (loanId: Id<"loans">, date: string) => `reminder:${loanId}:${date}`;

/**
 * Loans past their end date that have not had a successful reminder today.
 * Served to the daily n8n workflow. Only what a reminder needs is returned.
 */
export const overdueLoans = internalQuery({
  args: { asOf: v.string() },
  handler: async (ctx, { asOf }) => {
    const overdue = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", asOf))
      .take(200);

    const loans = [];
    for (const loan of overdue) {
      const key = reminderKey(loan._id, asOf);
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (already?.status === "sent") continue;

      const [borrower, tool] = await Promise.all([
        ctx.db.get("users", loan.borrowerId),
        ctx.db.get("tools", loan.toolId),
      ]);
      if (!borrower?.email) continue;
      loans.push({
        loanId: loan._id,
        reminderKey: key,
        toolName: tool?.name ?? "a tool",
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, asOf),
        borrower: { firstName: firstName(borrower), email: borrower.email },
      });
    }
    return { asOf, loans };
  },
});

/** Write-back from the overdue workflow. Rejects keys it did not hand out. */
export const recordReminder = internalMutation({
  args: {
    loanId: v.string(),
    reminderKey: v.string(),
    status: automationStatus,
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    const loan = loanId && (await ctx.db.get("loans", loanId));
    if (!loanId || !loan) return { ok: false, error: "unknown loan" };
    const date = args.reminderKey.slice(-10);
    if (args.reminderKey !== reminderKey(loanId, date) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { ok: false, error: "reminderKey does not match loan" };
    }
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.reminderKey))
      .unique();
    if (existing) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationEvents", existing._id, { status: "sent", detail: undefined });
      }
      return { ok: true, duplicate: true };
    }
    await ctx.db.insert("automationEvents", {
      idempotencyKey: args.reminderKey,
      kind: "overdue_reminder",
      status: args.status,
      loanId,
      detail: args.detail?.slice(0, 300),
    });
    return { ok: true, duplicate: false };
  },
});

/** Admin: recent automation failures, so a broken integration is visible in the app. */
export const recentFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failures = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(20);
    return failures.map((e) => ({
      _id: e._id,
      kind: e.kind,
      detail: e.detail ?? "",
      at: e._creationTime,
    }));
  },
});
