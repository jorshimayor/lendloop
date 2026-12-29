import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { notifyLoanEvent } from "./automation";
import { forbidden, invalid, notFound, requireAdmin, requireUser } from "./lib/auth";
import { assertIsoDate, daysBetween, displayDate, rangesOverlap, today } from "./lib/dates";

const MAX_LOAN_DAYS = 30;

async function assertToolIsFree(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  range: { startDate: string; endDate: string },
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  if (approved.some((loan) => rangesOverlap(loan, range))) {
    invalid("The tool is already booked for some of those dates.");
  }
}

/** Loads a loan and checks the caller is the party allowed to act on it. */
async function loadLoanAs(ctx: MutationCtx, loanId: Id<"loans">, party: "owner" | "borrower") {
  const user = await requireUser(ctx);
  const loan = (await ctx.db.get("loans", loanId)) ?? notFound("Request");
  const allowedId = party === "owner" ? loan.ownerId : loan.borrowerId;
  if (allowedId !== user._id) {
    forbidden(
      party === "owner"
        ? "Only the tool's owner can do that."
        : "Only the person who made the request can do that.",
    );
  }
  return loan;
}

function assertStatus(loan: Doc<"loans">, expected: Doc<"loans">["status"]) {
  if (loan.status !== expected) invalid(`This request is ${loan.status}, not ${expected}.`);
}

/** Ask to borrow a tool for an inclusive date range. */
export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Tool");
    if (tool.ownerId === user._id) invalid("You cannot borrow your own tool.");

    assertIsoDate(startDate, "Start date");
    assertIsoDate(endDate, "End date");
    if (startDate < today()) invalid("Start date cannot be in the past.");
    if (endDate < startDate) invalid("End date must be on or after the start date.");
    if (daysBetween(startDate, endDate) >= MAX_LOAN_DAYS) {
      invalid(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
    }
    await assertToolIsFree(ctx, toolId, { startDate, endDate });

    const mine = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    if (mine.some((loan) => loan.borrowerId === user._id)) {
      invalid("You already have a pending request for this tool.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate,
      endDate,
      status: "pending",
    });
    await notifyLoanEvent(ctx, loanId, "loan.requested");
    return loanId;
  },
});

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadLoanAs(ctx, loanId, "owner");
    assertStatus(loan, "pending");
    // Two pending requests can cover the same days; only one can be approved.
    await assertToolIsFree(ctx, loan.toolId, loan);
    await ctx.db.patch("loans", loan._id, { status: "approved", decidedAt: Date.now() });
    await notifyLoanEvent(ctx, loan._id, "loan.approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadLoanAs(ctx, loanId, "owner");
    assertStatus(loan, "pending");
    await ctx.db.patch("loans", loan._id, { status: "declined", decidedAt: Date.now() });
    await notifyLoanEvent(ctx, loan._id, "loan.declined");
  },
});

/** A borrower withdraws a request that has not been answered yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadLoanAs(ctx, loanId, "borrower");
    assertStatus(loan, "pending");
    await ctx.db.patch("loans", loan._id, { status: "cancelled", decidedAt: Date.now() });
    await notifyLoanEvent(ctx, loan._id, "loan.cancelled");
  },
});

/**
 * The owner confirms the tool is back. Borrowers cannot do this themselves,
 * otherwise an overdue borrower could clear their own reminder.
 */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await loadLoanAs(ctx, loanId, "owner");
    assertStatus(loan, "approved");
    await ctx.db.patch("loans", loan._id, { status: "returned", returnedAt: Date.now() });
    await notifyLoanEvent(ctx, loan._id, "loan.returned");
  },
});

/** Shapes a loan for the UI, including its recent automation activity. */
async function present(ctx: QueryCtx, loan: Doc<"loans">, now: string) {
  const [tool, owner, borrower, events] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", loan.ownerId),
    ctx.db.get("users", loan.borrowerId),
    ctx.db
      .query("automationEvents")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(3),
  ]);
  return {
    _id: loan._id,
    toolName: tool?.name ?? "Removed tool",
    ownerName: owner?.name ?? "Unknown",
    borrowerName: borrower?.name ?? "Unknown",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < now,
    activity: events.map((e) => ({ kind: e.kind, status: e.status, at: e._creationTime })),
  };
}

/** "My requests": loans where the caller is the borrower. */
export const myRequests = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const now = displayDate(args.today);
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .take(100);
    return Promise.all(loans.map((loan) => present(ctx, loan, now)));
  },
});

/** "Incoming requests": loans on tools the caller owns. */
export const incoming = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const now = displayDate(args.today);
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .take(100);
    return Promise.all(loans.map((loan) => present(ctx, loan, now)));
  },
});

/** Admin: every loan on the board. */
export const listAll = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const now = displayDate(args.today);
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return Promise.all(loans.map((loan) => present(ctx, loan, now)));
  },
});
