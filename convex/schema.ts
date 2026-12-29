import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  automationKind,
  automationStatus,
  category,
  condition,
  loanStatus,
  role,
} from "./lib/validators";

export default defineSchema({
  // One row per Clerk user. Clerk owns identity (password, sessions, MFA);
  // this table only holds what LendLoop itself needs.
  users: defineTable({
    // Clerk's stable identifier for the user ("<issuer>|<user id>").
    tokenIdentifier: v.string(),
    name: v.string(),
    // Only ever read server-side, to address notifications.
    email: v.optional(v.string()),
    role,
    trustedLender: v.boolean(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_email", ["email"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
    // Soft delete, so past loans keep a readable tool name.
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id("users")),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  // A borrow request and the loan it turns into are the same row.
  loans: defineTable({
    toolId: v.id("tools"),
    // Copied from the tool so "incoming requests" is one indexed read.
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    // Calendar dates as "YYYY-MM-DD" (UTC). endDate is the last day of the loan.
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatus,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_endDate", ["status", "endDate"]),

  // What the automations did. Feeds "Reminder sent 2 days ago" on each loan
  // and the admin failures list. idempotencyKey makes every write a no-op on retry.
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    kind: automationKind,
    status: automationStatus,
    loanId: v.optional(v.id("loans")),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),
});
