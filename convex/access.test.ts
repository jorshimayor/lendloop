import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { day, drill, modules, setup, TODAY } from "./test.setup";

/**
 * Access-control rules, tested against the Convex functions themselves.
 * Nothing here goes through the UI, so a pass means the rule holds even for
 * someone calling the API directly.
 */

const today = { today: TODAY };

describe("visitors (not signed in)", () => {
  test("see only name and category on the public list", async () => {
    const { t, as } = await setup();
    await as.ada.mutation(api.tools.create, drill);

    const tools = await t.query(api.tools.listPublic, today);
    expect(tools).toEqual([{ name: "Cordless drill", category: "power-tools" }]);
    expect(Object.keys(tools[0]).sort()).toEqual(["category", "name"]);
  });

  test("do not see tools that are out on loan", async () => {
    const { t, as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    const loanId = await as.ben.mutation(api.loans.request, {
      toolId,
      startDate: TODAY,
      endDate: day(2),
    });
    await as.ada.mutation(api.loans.approve, { loanId });
    expect(await t.query(api.tools.listPublic, today)).toEqual([]);
  });

  test("cannot read the member board or any loan list", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.list, today)).rejects.toThrow("Please sign in");
    await expect(t.query(api.tools.mine, today)).rejects.toThrow("Please sign in");
    await expect(t.query(api.loans.myRequests, today)).rejects.toThrow("Please sign in");
    await expect(t.query(api.loans.incoming, today)).rejects.toThrow("Please sign in");
    await expect(t.query(api.loans.listAll, today)).rejects.toThrow("Please sign in");
    await expect(t.query(api.users.listForAdmin, {})).rejects.toThrow("Please sign in");
  });

  test("cannot write anything", async () => {
    const { t, as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await expect(t.mutation(api.tools.create, drill)).rejects.toThrow("Please sign in");
    await expect(t.mutation(api.tools.remove, { toolId })).rejects.toThrow("Please sign in");
    await expect(
      t.mutation(api.loans.request, { toolId, startDate: TODAY, endDate: TODAY }),
    ).rejects.toThrow("Please sign in");
    await expect(t.mutation(api.users.store, {})).rejects.toThrow("Please sign in");
  });
});

describe("listings", () => {
  test("a new listing is always owned by the caller", async () => {
    const { as } = await setup();
    await as.ada.mutation(api.tools.create, drill);
    expect(await as.ada.query(api.tools.mine, today)).toHaveLength(1);
    expect(await as.ben.query(api.tools.mine, today)).toHaveLength(0);
  });

  test("a user can edit and remove their own listing", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await as.ada.mutation(api.tools.update, { toolId, ...drill, name: "Hammer drill" });
    expect((await as.ada.query(api.tools.mine, today))[0].name).toBe("Hammer drill");
    await as.ada.mutation(api.tools.remove, { toolId });
    expect(await as.ada.query(api.tools.mine, today)).toEqual([]);
  });

  test("a user cannot edit someone else's listing", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await expect(
      as.ben.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" }),
    ).rejects.toThrow("only edit your own");
    expect((await as.ada.query(api.tools.mine, today))[0].name).toBe("Cordless drill");
  });

  test("a user cannot remove someone else's listing", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await expect(as.ben.mutation(api.tools.remove, { toolId })).rejects.toThrow(
      "only remove your own",
    );
    expect(await as.ada.query(api.tools.mine, today)).toHaveLength(1);
  });

  test("an admin can remove any listing but cannot edit it", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await expect(
      as.root.mutation(api.tools.update, { toolId, ...drill, name: "Edited by admin" }),
    ).rejects.toThrow("only edit your own");
    await as.root.mutation(api.tools.remove, { toolId });
    expect(await as.ada.query(api.tools.mine, today)).toEqual([]);
  });

  test("removing a listing declines its pending requests", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await as.ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await as.root.mutation(api.tools.remove, { toolId });
    expect((await as.ben.query(api.loans.myRequests, today))[0].status).toBe("declined");
  });
});

describe("borrow requests", () => {
  async function withRequest() {
    const ctx = await setup();
    const toolId = await ctx.as.ada.mutation(api.tools.create, drill);
    const loanId = await ctx.as.ben.mutation(api.loans.request, {
      toolId,
      startDate: day(1),
      endDate: day(3),
    });
    return { ...ctx, toolId, loanId };
  }

  test("a user cannot borrow their own tool", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await expect(
      as.ada.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) }),
    ).rejects.toThrow("your own tool");
  });

  test("bad date ranges are rejected on the server", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    const request = (startDate: string, endDate: string) =>
      as.ben.mutation(api.loans.request, { toolId, startDate, endDate });
    await expect(request(day(-1), day(1))).rejects.toThrow("in the past");
    await expect(request(day(3), day(1))).rejects.toThrow("on or after");
    await expect(request(day(1), day(60))).rejects.toThrow("at most 30 days");
    await expect(request("tomorrow", day(1))).rejects.toThrow("must be a date");
    await expect(request("2026-02-31", day(1))).rejects.toThrow("must be a date");
  });

  test("only the tool's owner can approve", async () => {
    const { as, loanId } = await withRequest();
    await expect(as.ben.mutation(api.loans.approve, { loanId })).rejects.toThrow("owner");
    await expect(as.root.mutation(api.loans.approve, { loanId })).rejects.toThrow("owner");
    await as.ada.mutation(api.loans.approve, { loanId });
    expect((await as.ada.query(api.loans.incoming, today))[0].status).toBe("approved");
  });

  test("only the tool's owner can decline", async () => {
    const { as, loanId } = await withRequest();
    await expect(as.ben.mutation(api.loans.decline, { loanId })).rejects.toThrow("owner");
    await expect(as.root.mutation(api.loans.decline, { loanId })).rejects.toThrow("owner");
    await as.ada.mutation(api.loans.decline, { loanId });
    expect((await as.ben.query(api.loans.myRequests, today))[0].status).toBe("declined");
  });

  test("only the borrower can cancel their request", async () => {
    const { as, loanId } = await withRequest();
    await expect(as.ada.mutation(api.loans.cancel, { loanId })).rejects.toThrow("made the request");
    await expect(as.root.mutation(api.loans.cancel, { loanId })).rejects.toThrow(
      "made the request",
    );
    await as.ben.mutation(api.loans.cancel, { loanId });
    expect((await as.ben.query(api.loans.myRequests, today))[0].status).toBe("cancelled");
  });

  test("only the owner can mark a loan returned, and only once approved", async () => {
    const { as, loanId } = await withRequest();
    await expect(as.ada.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("pending");
    await as.ada.mutation(api.loans.approve, { loanId });
    await expect(as.ben.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("owner");
    await expect(as.root.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("owner");
    await as.ada.mutation(api.loans.markReturned, { loanId });
    expect((await as.ada.query(api.loans.incoming, today))[0].status).toBe("returned");
  });

  test("a decided request cannot be decided again", async () => {
    const { as, loanId } = await withRequest();
    await as.ada.mutation(api.loans.decline, { loanId });
    await expect(as.ada.mutation(api.loans.approve, { loanId })).rejects.toThrow("declined");
    await expect(as.ben.mutation(api.loans.cancel, { loanId })).rejects.toThrow("declined");
  });

  test("two overlapping requests cannot both be approved", async () => {
    const { as, ids, t, toolId, loanId } = await withRequest();
    // A second borrower asks for overlapping days while the first is pending.
    const second = await t.run((ctx) =>
      ctx.db.insert("loans", {
        toolId,
        ownerId: ids.ada,
        borrowerId: ids.root,
        startDate: day(2),
        endDate: day(4),
        status: "pending",
      }),
    );
    await as.ada.mutation(api.loans.approve, { loanId });
    await expect(as.ada.mutation(api.loans.approve, { loanId: second })).rejects.toThrow(
      "already booked",
    );
  });

  test("users see only loans they are part of", async () => {
    const { as, loanId } = await withRequest();
    expect((await as.ben.query(api.loans.myRequests, today)).map((l) => l._id)).toEqual([loanId]);
    expect((await as.ada.query(api.loans.incoming, today)).map((l) => l._id)).toEqual([loanId]);
    // Ada borrowed nothing, Ben owns nothing, Root is in neither.
    expect(await as.ada.query(api.loans.myRequests, today)).toEqual([]);
    expect(await as.ben.query(api.loans.incoming, today)).toEqual([]);
    expect(await as.root.query(api.loans.myRequests, today)).toEqual([]);
    expect(await as.root.query(api.loans.incoming, today)).toEqual([]);
  });
});

describe("admin-only functions", () => {
  test("only an admin can view all loans", async () => {
    const { as } = await setup();
    const toolId = await as.ada.mutation(api.tools.create, drill);
    await as.ben.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await expect(as.ada.query(api.loans.listAll, today)).rejects.toThrow("Admins only");
    await expect(as.ben.query(api.loans.listAll, today)).rejects.toThrow("Admins only");
    expect(await as.root.query(api.loans.listAll, today)).toHaveLength(1);
  });

  test("only an admin can list users or see automation failures", async () => {
    const { as } = await setup();
    await expect(as.ada.query(api.users.listForAdmin, {})).rejects.toThrow("Admins only");
    await expect(as.ada.query(api.automation.recentFailures, {})).rejects.toThrow("Admins only");
    const users = await as.root.query(api.users.listForAdmin, {});
    expect(users).toHaveLength(3);
    expect(users.every((u) => !("email" in u) && !("tokenIdentifier" in u))).toBe(true);
  });

  test("only an admin can mark a Trusted Lender", async () => {
    const { as, ids } = await setup();
    await expect(
      as.ada.mutation(api.users.setTrustedLender, { userId: ids.ada, trusted: true }),
    ).rejects.toThrow("Admins only");
    expect((await as.ada.query(api.users.me, {}))?.trustedLender).toBe(false);

    await as.root.mutation(api.users.setTrustedLender, { userId: ids.ada, trusted: true });
    expect((await as.ada.query(api.users.me, {}))?.trustedLender).toBe(true);
  });
});

describe("roles cannot be self-assigned", () => {
  test("signing in again never changes a role", async () => {
    const { as } = await setup();
    await as.ada.mutation(api.users.store, {});
    await as.root.mutation(api.users.store, {});
    expect((await as.ada.query(api.users.me, {}))?.role).toBe("user");
    expect((await as.root.query(api.users.me, {}))?.role).toBe("admin");
  });

  test("store takes no arguments, so a role cannot be passed in", async () => {
    const { as } = await setup();
    await expect(
      // @ts-expect-error role is deliberately not an accepted argument
      as.ada.mutation(api.users.store, { role: "admin" }),
    ).rejects.toThrow();
    expect((await as.ada.query(api.users.me, {}))?.role).toBe("user");
  });

  test("the public API surface is exactly the reviewed list", async () => {
    // Anything not listed here must be internal (unreachable from a browser).
    // Adding a public function without updating this list fails the build.
    const expected = [
      "automation:recentFailures",
      "loans:approve",
      "loans:cancel",
      "loans:decline",
      "loans:incoming",
      "loans:listAll",
      "loans:markReturned",
      "loans:myRequests",
      "loans:request",
      "tools:create",
      "tools:list",
      "tools:listPublic",
      "tools:mine",
      "tools:remove",
      "tools:update",
      "users:listForAdmin",
      "users:me",
      "users:setTrustedLender",
      "users:store",
    ];
    const found: string[] = [];
    const internalFound: string[] = [];
    for (const file of ["automation", "loans", "tools", "users"]) {
      const mod = (await modules[`./${file}.ts`]()) as Record<string, unknown>;
      for (const [name, fn] of Object.entries(mod)) {
        const flags = fn as { isPublic?: boolean; isInternal?: boolean };
        if (flags?.isPublic) found.push(`${file}:${name}`);
        if (flags?.isInternal) internalFound.push(`${file}:${name}`);
      }
    }
    expect(found.sort()).toEqual(expected);
    expect(internalFound.sort()).toEqual([
      "automation:deliverLoanEvent",
      "automation:loanEventPayload",
      "automation:overdueLoans",
      "automation:recordEvent",
      "automation:recordReminder",
      "users:setRole",
    ]);
  });

  test.each([
    ["Clerk says it is unverified", { emailVerified: false }],
    ["the token does not say", {}],
  ])("an email is not stored when %s", async (_case, claims) => {
    const { t } = await setup();
    const eve = t.withIdentity({
      name: "Eve",
      email: "root@example.com",
      ...claims,
      tokenIdentifier: "https://clerk.test|eve",
    });
    await eve.mutation(api.users.store, {});
    const stored = await t.run((ctx) =>
      ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", "https://clerk.test|eve"))
        .unique(),
    );
    expect(stored?.email).toBeUndefined();
    expect(stored?.role).toBe("user");
  });
});
