import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { firstName, forbidden, invalid, isAdmin, notFound, requireUser } from "./lib/auth";
import { displayDate } from "./lib/dates";
import { notifyLoanEvent } from "./automation";
import { category, condition } from "./lib/validators";

const toolFields = {
  name: v.string(),
  category,
  condition,
  description: v.string(),
};

function cleanToolInput<T extends { name: string; description: string }>(input: T): T {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 2 || name.length > 80) invalid("Name must be 2 to 80 characters.");
  if (description.length > 500) invalid("Description must be 500 characters or fewer.");
  return { ...input, name, description };
}

/** Tools that are out right now: an approved loan that has started and is not back. */
async function toolIdsOnLoan(ctx: QueryCtx, now: string): Promise<Set<Id<"tools">>> {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_status_endDate", (q) => q.eq("status", "approved"))
    .collect();
  return new Set(approved.filter((l) => l.startDate <= now).map((l) => l.toolId));
}

async function liveTools(ctx: QueryCtx): Promise<Doc<"tools">[]> {
  const tools = await ctx.db.query("tools").order("desc").take(500);
  return tools.filter((t) => t.removedAt === undefined);
}

async function loadOwnTool(ctx: MutationCtx, toolId: Id<"tools">) {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (!tool || tool.removedAt !== undefined) notFound("Tool");
  return { user, tool };
}

/**
 * The public landing page list. No sign-in needed, so it returns the bare
 * minimum: name and category. No ids, no owner, no description.
 */
export const listPublic = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const onLoan = await toolIdsOnLoan(ctx, displayDate(args.today));
    return (await liveTools(ctx))
      .filter((t) => !onLoan.has(t._id))
      .map((t) => ({ name: t.name, category: t.category }));
  },
});

/** The board for signed-in neighbours: every tool with its availability. */
export const list = query({
  args: { category: v.optional(category), today: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const onLoan = await toolIdsOnLoan(ctx, displayDate(args.today));
    const tools = (await liveTools(ctx)).filter(
      (t) => args.category === undefined || t.category === args.category,
    );
    return Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get("users", t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          available: !onLoan.has(t._id),
          ownerName: firstName(owner),
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === user._id,
        };
      }),
    );
  },
});

/** "My listings". */
export const mine = query({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const onLoan = await toolIdsOnLoan(ctx, displayDate(args.today));
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .order("desc")
      .collect();
    return tools
      .filter((t) => t.removedAt === undefined)
      .map((t) => ({
        _id: t._id,
        name: t.name,
        category: t.category,
        condition: t.condition,
        description: t.description,
        available: !onLoan.has(t._id),
      }));
  },
});

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    // ownerId always comes from the session, never from the request.
    return ctx.db.insert("tools", { ...cleanToolInput(args), ownerId: user._id });
  },
});

/** Owners edit their own listings. Admins moderate by removing, not editing. */
export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...fields }) => {
    const { user, tool } = await loadOwnTool(ctx, toolId);
    if (tool.ownerId !== user._id) forbidden("You can only edit your own listings.");
    await ctx.db.patch("tools", tool._id, cleanToolInput(fields));
  },
});

/** Owners remove their own listings; admins can remove any listing. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const { user, tool } = await loadOwnTool(ctx, toolId);
    const isOwner = tool.ownerId === user._id;
    if (!isOwner && !isAdmin(user)) forbidden("You can only remove your own listings.");

    const loansFor = (status: "approved" | "pending") =>
      ctx.db
        .query("loans")
        .withIndex("by_tool_status", (q) => q.eq("toolId", tool._id).eq("status", status))
        .collect();

    // An owner has to settle approved loans first. An admin removal goes
    // through regardless, and any loan already out still has to be returned.
    if (!isAdmin(user) && (await loansFor("approved")).length > 0) {
      invalid("This tool has an approved loan. Mark it returned before removing the listing.");
    }

    // Nobody should be left waiting on a listing that no longer exists.
    for (const loan of await loansFor("pending")) {
      await ctx.db.patch("loans", loan._id, { status: "declined", decidedAt: Date.now() });
      await notifyLoanEvent(ctx, loan._id, "loan.declined");
    }

    await ctx.db.patch("tools", tool._id, { removedAt: Date.now(), removedBy: user._id });
  },
});
