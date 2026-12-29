import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { today } from "./lib/dates";
import { SIGNATURE_HEADER, verify } from "./lib/hmac";

/**
 * HTTP endpoints for n8n. They are served from the deployment's
 * `.convex.site` URL. There is no user session here, so every request must
 * carry a valid HMAC signature made with N8N_TO_LENDLOOP_SECRET.
 */

const MAX_BODY_BYTES = 16 * 1024;

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

type Body = Record<string, unknown>;

/** Wraps a handler so it only runs for correctly signed JSON requests. */
function signedRoute(handler: (ctx: ActionCtx, body: Body) => Promise<Response>) {
  return httpAction(async (ctx, request) => {
    const secret = env.N8N_TO_LENDLOOP_SECRET;
    if (!secret) {
      console.error("N8N_TO_LENDLOOP_SECRET is not set; refusing n8n request.");
      return json(503, { error: "not configured" });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: "payload too large" });

    // Verify against the raw text, before any parsing.
    const result = await verify(secret, raw, request.headers.get(SIGNATURE_HEADER));
    if (!result.ok) {
      // Log the reason for operators; tell the caller nothing useful.
      console.warn(`Rejected n8n request: signature ${result.reason}`);
      return json(401, { error: "invalid signature" });
    }

    let body: unknown;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return json(400, { error: "invalid JSON" });
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json(400, { error: "expected a JSON object" });
    }
    return handler(ctx, body as Body);
  });
}

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 && value.length <= 500 ? value : undefined;

const http = httpRouter();

// Daily workflow, step 1: which loans need a reminder today?
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: signedRoute(async (ctx) => {
    return json(200, await ctx.runQuery(internal.automation.overdueLoans, { asOf: today() }));
  }),
});

// Daily workflow, step 2: record that a reminder went out (or failed).
http.route({
  path: "/n8n/reminders",
  method: "POST",
  handler: signedRoute(async (ctx, body) => {
    const loanId = str(body.loanId);
    const reminderKey = str(body.reminderKey);
    const status = body.status === "sent" || body.status === "failed" ? body.status : undefined;
    if (!loanId || !reminderKey || !status) {
      return json(400, { error: "loanId, reminderKey and status are required" });
    }
    const result = await ctx.runMutation(internal.automation.recordReminder, {
      loanId,
      reminderKey,
      status,
      detail: str(body.detail),
    });
    return json(result.ok ? 200 : 422, result);
  }),
});

// Error workflow: a run failed inside n8n. Keyed by execution id.
http.route({
  path: "/n8n/errors",
  method: "POST",
  handler: signedRoute(async (ctx, body) => {
    const executionId = str(body.executionId);
    if (!executionId) return json(400, { error: "executionId is required" });
    const where = [str(body.workflow), str(body.node)].filter(Boolean).join(" / ");
    const result = await ctx.runMutation(internal.automation.recordEvent, {
      idempotencyKey: `error:${executionId}`,
      kind: "workflow_error",
      status: "failed",
      detail: `${where || "n8n"}: ${str(body.message) ?? "unknown error"}`,
    });
    return json(200, { ok: true, ...result });
  }),
});

export default http;
