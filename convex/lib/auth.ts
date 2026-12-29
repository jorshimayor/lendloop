import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Every access decision in LendLoop goes through this file.
 *
 * `ctx.auth.getUserIdentity()` returns the claims of the Clerk JWT that Convex
 * has already verified. It cannot be set or spoofed by the browser, which is
 * why these checks live here and the UI checks are only for convenience.
 */

type Ctx = QueryCtx | MutationCtx;

export function unauthenticated(): never {
  throw new ConvexError({ code: "UNAUTHENTICATED", message: "Please sign in." });
}

export function forbidden(message = "You are not allowed to do that."): never {
  throw new ConvexError({ code: "FORBIDDEN", message });
}

export function notFound(what: string): never {
  throw new ConvexError({ code: "NOT_FOUND", message: `${what} not found.` });
}

export function invalid(message: string): never {
  throw new ConvexError({ code: "INVALID", message });
}

/** The signed-in user's row, or null for visitors. */
export async function currentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  return (await currentUser(ctx)) ?? unauthenticated();
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") forbidden("Admins only.");
  return user;
}

export function isAdmin(user: Doc<"users">): boolean {
  return user.role === "admin";
}

/** First name only, for places where a full name is more than is needed. */
export function firstName(user: Doc<"users"> | null): string {
  return user?.name.trim().split(/\s+/)[0] || "Neighbour";
}
