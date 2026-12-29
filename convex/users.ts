import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentUser, notFound, requireAdmin, unauthenticated } from "./lib/auth";
import { role } from "./lib/validators";

/**
 * Called by the browser once after sign-in. Copies the few identity fields
 * LendLoop needs from the verified Clerk token into the users table.
 *
 * It takes no arguments on purpose: everything comes from the token, so a
 * caller cannot choose their own name, email or role.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = (await ctx.auth.getUserIdentity()) ?? unauthenticated();
    const name = identity.name ?? identity.givenName ?? "Neighbour";
    // Only keep an address Clerk says is verified; notifications go to it.
    // A token without the claim counts as unverified.
    const email = identity.emailVerified === true ? identity.email : undefined;

    const existing = await currentUser(ctx);
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch("users", existing._id, { name, email });
      }
      return existing._id;
    }
    return ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

/** The signed-in user's own profile. Null until `store` has run. */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await currentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** Admin: everyone on the board. Emails are left out; admins do not need them. */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

/** Admin: add or remove the "Trusted Lender" badge. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = (await ctx.db.get("users", userId)) ?? notFound("User");
    await ctx.db.patch("users", target._id, { trustedLender: trusted });
  },
});

/**
 * Makes someone an admin (or a user again). Internal: it is not reachable from
 * the browser at all, only from the Convex dashboard or CLI by someone with
 * deploy access:
 *
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 */
export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();
    if (!user) throw new Error(`No user with email ${args.email}. Have they signed in once?`);
    await ctx.db.patch("users", user._id, { role: args.role });
    return { userId: user._id, role: args.role };
  },
});
