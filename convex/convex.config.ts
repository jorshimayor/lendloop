import { defineApp } from "convex/server";
import { v } from "convex/values";

// Every environment variable the backend reads is declared here. Convex
// generates a typed `env` object from this, and refuses to deploy if a
// required variable is missing. Values are set with `npx convex env set`,
// never committed.
const app = defineApp({
  env: {
    // Clerk "Frontend API URL". Convex uses it to verify sign-in tokens.
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // The n8n variables are optional so the app still runs without n8n;
    // a missing value is recorded as a visible delivery failure.
    N8N_LOAN_EVENT_WEBHOOK_URL: v.optional(v.string()),
    // Signs Convex -> n8n webhooks.
    LENDLOOP_TO_N8N_SECRET: v.optional(v.string()),
    // Verifies n8n -> Convex requests.
    N8N_TO_LENDLOOP_SECRET: v.optional(v.string()),
  },
});

export default app;
