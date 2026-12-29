# LendLoop

Borrow what you need. Lend what you don't.

LendLoop is a neighbourhood tool-lending board. Neighbours list tools, ask to borrow them for a date range, and approve or decline each other's requests. Two n8n workflows handle the notifications and the overdue reminders.

Built as a take-home project with Next.js (App Router), TypeScript, Clerk, Convex and self-hosted n8n.

## Contents

1. [What is built](#what-is-built)
2. [Architecture](#architecture)
3. [Clerk and Convex in plain terms](#clerk-and-convex-in-plain-terms)
4. [Local setup](#local-setup)
5. [Environment variables](#environment-variables)
6. [Access control](#access-control)
7. [The n8n workflows](#the-n8n-workflows)
8. [Security and data-minimisation decisions](#security-and-data-minimisation-decisions)
9. [Tests](#tests)
10. [What would change for production](#what-would-change-for-production)
11. [How this was checked](#how-this-was-checked)
12. [Known limits](#known-limits)

## What is built

| Requirement | Where |
| --- | --- |
| Public page: name, tagline, read-only list of available tools (name and category only), sign-in button | `app/page.tsx`, `convex/tools.ts` → `listPublic` |
| List a tool; request to borrow for a date range; approve or decline; mark returned | `convex/tools.ts`, `convex/loans.ts` |
| All tools with availability and a category filter | `app/(app)/board` |
| My listings, My requests, Incoming requests | `app/(app)/listings`, `requests`, `incoming` |
| Admin: remove any listing, view all loans, mark a Trusted Lender | `app/(app)/admin`, enforced in `convex/` |
| Role checks in Convex functions, not only in the UI | `convex/lib/auth.ts`, tested in `convex/access.test.ts` |
| Workflow 1: request notification from a signed Convex webhook | `n8n/workflows/loan-event-notification.json` |
| Workflow 2: daily overdue reminders with a write-back | `n8n/workflows/overdue-reminders.json` |
| Error workflow, so failed runs are visible | `n8n/workflows/error-handler.json` |
| HMAC signing in both directions | `convex/lib/hmac.ts`, the Code nodes in each workflow |
| Idempotent write-backs | `convex/automation.ts` → `recordEvent`, `recordReminder` |
| Bonus: automation activity on each loan ("Reminder sent 2 days ago") | `components/LoanCard.tsx` |

One extra that the brief did not ask for: a borrower can cancel a request that has not been answered yet.

## Architecture

```
 Browser (Next.js, React)
   │  sign-in                      │  live queries and mutations (WebSocket)
   ▼                               ▼   every call carries a Clerk-signed JWT
 ┌────────┐   public keys    ┌──────────────────────────────────────────┐
 │ Clerk  │ ───────────────▶ │ Convex                                   │
 └────────┘   (JWT check)    │  queries / mutations   ← access rules    │
                             │  tables: users, tools, loans,            │
                             │          automationEvents                │
                             │  scheduled action: deliverLoanEvent      │
                             │  HTTP routes: /n8n/*                     │
                             └───────┬──────────────────────▲───────────┘
                    signed webhook   │                      │  signed requests
                    (HMAC, secret A) ▼                      │  (HMAC, secret B)
                             ┌──────────────────────────────┴───────────┐
                             │ n8n (Docker)                             │
                             │  1. Loan event notification  (webhook)   │
                             │  2. Overdue reminders        (daily)     │
                             │  3. Error handler            (on failure)│
                             └──────────────────────────────────────────┘
```

There is no separate API server. The browser talks to Convex directly, and Convex decides what each caller may do. Next.js renders the pages and guards the routes.

### What happens when Ben asks to borrow Ada's drill

1. Ben's browser calls the `loans.request` mutation. Convex verifies his Clerk token, checks the rules (not his own tool, sane dates, no clash with an approved loan) and inserts a `pending` loan.
2. In the same transaction the mutation schedules `deliverLoanEvent`. Convex only runs scheduled work if the mutation commits, so a rolled-back request can never produce a notification.
3. `deliverLoanEvent` builds a small payload (Ada's first name and email, the tool name, the dates), signs it and POSTs it to the n8n webhook. On a timeout or a 5xx it retries itself, up to five attempts, waiting 30 seconds, 2 minutes, 8 minutes and 32 minutes between them.
4. n8n verifies the signature, "sends" the notification (a logged mock) and answers 200.
5. Convex records the outcome in `automationEvents`. Ada and Ben both see "Notification sent just now" on the loan. If every attempt fails, the failure is recorded instead and shows up on the admin page.

### Code layout

```
app/                  Next.js pages. (app)/ holds the signed-in pages.
components/, lib/     UI pieces and small client helpers.
proxy.ts              Clerk route protection (Next.js 16 calls middleware "proxy").
convex/
  schema.ts           Tables and indexes.
  lib/auth.ts         requireUser, requireAdmin. Every access check starts here.
  lib/hmac.ts         sign() and verify(), shared by both directions.
  users.ts tools.ts loans.ts   The app's functions.
  automation.ts       Everything that talks to n8n.
  http.ts             The signed HTTP routes n8n calls.
  *.test.ts           Tests.
n8n/workflows/        Exported workflow JSON.
docker-compose.yml    Self-hosted n8n.
```

## Clerk and Convex in plain terms

### Clerk

Clerk is the sign-in service. It owns the login screen, passwords, sessions and email verification, so this repo stores none of that. Three pieces of Clerk appear in the code:

- `<ClerkProvider>` in `app/layout.tsx` makes the session available to React.
- `<SignInButton>` on the landing page opens Clerk's sign-in dialog. `<UserButton>` in the header is the account menu.
- `clerkMiddleware` in `proxy.ts` redirects signed-out visitors away from every page except `/`.

When someone signs in, Clerk can issue a JWT: a short-lived token, signed with Clerk's private key, that says "this is user X".

### Convex

Convex is the database and the backend in one. You write TypeScript functions in `convex/`, and Convex hosts them. There are four kinds here:

| Kind | What it does | Example |
| --- | --- | --- |
| Query | Reads data. The browser subscribes, and the UI updates live when the data changes. | `tools.list` |
| Mutation | Reads and writes in one transaction. All of it happens or none of it does. | `loans.request` |
| Action | Can call the outside world (`fetch`). Not transactional. | `automation.deliverLoanEvent` |
| HTTP action | A plain HTTP endpoint, for callers that are not the app. | `/n8n/reminders` |

A function is either public (`query`, `mutation`), which means the browser can call it, or internal (`internalQuery`, `internalMutation`, `internalAction`), which means only other Convex code can. Everything that changes a role or records automation activity is internal.

### How the two connect

1. `ConvexProviderWithClerk` (in `components/ConvexClientProvider.tsx`) asks Clerk for a token and attaches it to the Convex connection.
2. `convex/auth.config.ts` tells Convex which Clerk instance to trust. Convex fetches that instance's public keys and verifies the token's signature on every call.
3. Inside a function, `ctx.auth.getUserIdentity()` returns the verified identity, or `null` for a visitor. The browser cannot fake this value. That is why the access rules live in Convex.
4. Convex has no user table of its own, so the app keeps one. After sign-in the browser calls `users.store`, which copies the name and verified email from the token into the `users` table. It takes no arguments, so nobody can pass in a role.

### Roles

A user's role is a field on their row in the Convex `users` table: `user` or `admin`. Everyone starts as `user`. The only way to change it is the internal function `users.setRole`, which can be run from the Convex CLI or dashboard by someone with access to the deployment:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

There is no public function that grants admin, so there is nothing for an attacker to call.

## Local setup

You need Node.js 22 or newer, Docker, a free Clerk account and a free Convex account.

### 1. Install

```bash
npm install
```

```bash
cp .env.example .env.local
```

### 2. Create the Clerk application

1. Create an application at [dashboard.clerk.com](https://dashboard.clerk.com). Email sign-in is enough.
2. Open **API keys** and copy the publishable key and the secret key into `.env.local` as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.
3. Activate the Convex integration at [dashboard.clerk.com/apps/setup/convex](https://dashboard.clerk.com/apps/setup/convex) and copy the **Frontend API URL** it shows. It looks like `https://verb-noun-00.clerk.accounts.dev`.
4. Open [**Sessions**](https://dashboard.clerk.com/~/sessions) and, under **Customize session token**, add these three claims. Keep the `aud` claim if the integration has put one there. Clerk leaves name and email out of the session token by default. Without them everyone appears as "Neighbour", notifications have no address, and `users:setRole` cannot find anyone.

   ```json
   {
     "name": "{{user.full_name}}",
     "email": "{{user.primary_email_address}}",
     "email_verified": "{{user.email_verified}}"
   }
   ```

### 3. Create the Convex project

```bash
npx convex dev
```

The first run asks you to log in and name a project. It writes `CONVEX_DEPLOYMENT` and `NEXT_PUBLIC_CONVEX_URL` into `.env.local`, then stops with a message that `CLERK_JWT_ISSUER_DOMAIN` is missing.

By default this is a cloud dev deployment. For the n8n part I recommend switching to a local one, so Convex and n8n can reach each other on your machine without a tunnel (see step 5):

```bash
npx convex deployment select local
```

Environment variables are stored per deployment, so set the ones below after choosing. First, the Clerk URL from step 2:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://verb-noun-00.clerk.accounts.dev
```

Run `npx convex dev` again and leave it running. It pushes the functions in `convex/` and re-pushes on every save.

### 4. Generate the two shared secrets

Run this twice and keep both values:

```bash
openssl rand -hex 32
```

Give them to Convex:

```bash
npx convex env set LENDLOOP_TO_N8N_SECRET <first value>
```

```bash
npx convex env set N8N_TO_LENDLOOP_SECRET <second value>
```

```bash
npx convex env set N8N_LOAN_EVENT_WEBHOOK_URL http://localhost:5678/webhook/lendloop-loan-event
```

### 5. Start n8n

```bash
cp n8n/.env.example n8n/.env
```

Fill in `n8n/.env`: the same two secrets, an `N8N_ENCRYPTION_KEY` (another `openssl rand -hex 32`), and `LENDLOOP_CONVEX_SITE_URL`.

| If Convex runs as | `LENDLOOP_CONVEX_SITE_URL` in `n8n/.env` | `N8N_LOAN_EVENT_WEBHOOK_URL` on Convex |
| --- | --- | --- |
| a local deployment | `http://host.docker.internal:3211` | `http://localhost:5678/webhook/lendloop-loan-event` |
| a cloud deployment | `https://<deployment-name>.convex.site` | a public HTTPS URL that tunnels to port 5678 |

A cloud deployment cannot reach `localhost` on your machine, so it needs a tunnel (for example `cloudflared tunnel --url http://localhost:5678`) for the webhook. The local deployment needs nothing extra.

```bash
docker compose up -d
```

Open [http://localhost:5678](http://localhost:5678) once and create the n8n owner account. Then load the workflows:

```bash
npm run n8n:import
```

That imports the three files in `n8n/workflows` and publishes them. n8n registers the webhook and the schedule a few seconds later.

### 6. Run the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000), sign in, then make yourself an admin:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### 7. Try the automations

- **Notification:** sign in as a second user in a private window and request one of the first user's tools. In n8n, open **Executions** and click the run: the output of "Send notification (mock)" is the message that would have been sent, with the address masked. The loan card in the app shows "Notification sent just now".
- **Overdue reminder:** you cannot request a loan in the past through the app, so shorten one in the Convex dashboard: open the `loans` table, pick an approved loan and set `endDate` to a past date. Then open the "LendLoop - Overdue reminders" workflow in n8n and click **Execute workflow**. The loan card shows "Reminder sent just now". Run it again and nothing new is sent or stored.
- **Failure path:** stop `npx convex dev` (local deployment) or change `N8N_TO_LENDLOOP_SECRET` in n8n, then execute the overdue workflow. The run fails, and the error handler workflow runs. Once Convex is reachable again, failures appear on the admin page.

## Environment variables

Secrets are held in three places, each next to the code that reads them. None are in the repository.

**Next.js**, in `.env.local`:

| Name | Secret? | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_CONVEX_URL` | No | The Convex deployment the browser connects to. |
| `CONVEX_DEPLOYMENT` | No | Tells the Convex CLI which deployment to push to. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | No | Identifies the Clerk application to the browser. |
| `CLERK_SECRET_KEY` | Yes | Lets `proxy.ts` verify sessions server-side. |

**Convex**, set with `npx convex env set` and declared in `convex/convex.config.ts`:

| Name | Secret? | Purpose |
| --- | --- | --- |
| `CLERK_JWT_ISSUER_DOMAIN` | No | The Clerk instance whose tokens Convex accepts. Required: a deploy fails without it. |
| `N8N_LOAN_EVENT_WEBHOOK_URL` | No | Where loan events are POSTed. |
| `LENDLOOP_TO_N8N_SECRET` | Yes | Signs webhooks from Convex to n8n. |
| `N8N_TO_LENDLOOP_SECRET` | Yes | Verifies requests from n8n to Convex. |

**n8n**, in `n8n/.env`, passed to the container by docker-compose:

| Name | Secret? | Purpose |
| --- | --- | --- |
| `N8N_ENCRYPTION_KEY` | Yes | Encrypts credentials stored inside n8n. |
| `LENDLOOP_TO_N8N_SECRET` | Yes | Verifies webhooks from Convex. Same value as on Convex. |
| `N8N_TO_LENDLOOP_SECRET` | Yes | Signs requests to Convex. Same value as on Convex. |
| `LENDLOOP_CONVEX_SITE_URL` | No | Base URL of Convex's HTTP routes. |

## Access control

Every public function starts by calling `requireUser` or `requireAdmin` from `convex/lib/auth.ts`, except `tools.listPublic`, which is deliberately open. Ownership is always derived from the verified session. No function accepts a user id as "who I am".

| Rule | Enforced in | 
| --- | --- |
| Visitors can read the public list and nothing else | every function except `tools.listPublic` |
| The public list returns name and category only, with no ids or owner | `tools.listPublic` |
| A listing is owned by whoever created it | `tools.create` |
| Only the owner can edit a listing | `tools.update` |
| Only the owner or an admin can remove a listing | `tools.remove` |
| Nobody can borrow their own tool | `loans.request` |
| Only the tool's owner can approve, decline or mark returned | `loans.approve`, `decline`, `markReturned` |
| Only the borrower can cancel their request | `loans.cancel` |
| Users see only loans where they are the owner or the borrower | `loans.myRequests`, `loans.incoming` |
| Only admins see all loans, the member list and automation failures | `loans.listAll`, `users.listForAdmin`, `automation.recentFailures` |
| Only admins can mark a Trusted Lender | `users.setTrustedLender` |
| Nobody can change a role from the browser | `users.setRole` is internal |

Three decisions that the brief left open:

- **Admins moderate, they do not impersonate.** An admin can remove a listing but cannot edit it, and cannot approve or decline someone else's request. The brief gives admins three powers, and I kept to those.
- **Only the owner marks a loan returned.** If the borrower could, an overdue borrower could clear their own reminder.
- **Listings are soft-deleted.** A removed tool disappears from every list, but past loans still show its name. Removing a listing declines its pending requests, and the people waiting are notified.

The UI hides buttons a user cannot use, and `proxy.ts` keeps signed-out visitors off the member pages. Both are for convenience. The tests call the Convex functions directly, with no UI involved, and each rule above has a test.

## The n8n workflows

The three files in `n8n/workflows` were exported from a running n8n 2.50 instance after testing. I trimmed the fields that only mean something on that instance (owner project, version ids, timestamps) so they import cleanly elsewhere. They contain no secrets and no credentials.

### 1. Loan event notification

`Webhook → Verify signature → Signature valid? → Send notification (mock) → Respond 200`

Convex calls this webhook when a request is created, approved, declined, cancelled or marked returned. The Verify node checks the HMAC over the raw request body, then passes on only seven named fields. Headers and anything else in the request stop there. The mock node sends nothing. It returns the message, with the email address masked, as its output, which n8n keeps in the execution log. A request with a bad signature gets a 401 and then fails the run on purpose, so it reaches the error workflow and somebody sees it.

The recipient is always the other party: the owner hears about new and cancelled requests, the borrower hears about decisions and returns.

### 2. Overdue reminders

`Every day at 09:00 → Sign fetch request → Fetch overdue loans → One item per loan → Send reminder (mock) and sign write-back → Record reminder in Convex`

Convex decides what is overdue (approved, end date before today, no successful reminder yet today) and returns, per loan, the borrower's first name and email, the tool name, the due date and a `reminderKey`. After the mock send, the workflow writes back the loan id, the key and the outcome. The borrower's details are dropped before the write-back.

### 3. Error handler

`On workflow error → Sign failure report → Record failure in Convex`

Both workflows above name this one as their error workflow. It reports the workflow name, the node, the execution id and the error text to Convex, where admins see it in the app.

### Signing

Both directions use the same scheme, implemented once in `convex/lib/hmac.ts` and mirrored in the workflow Code nodes:

```
X-LendLoop-Signature: t=<unix seconds>,v1=<hex>
v1 = HMAC-SHA256(secret, "<t>.<raw request body>")
```

- The signature covers the raw bytes. Both sides verify before parsing JSON.
- The timestamp is inside the signed string. A request more than 5 minutes old, or dated in the future, is rejected, which limits replay.
- Comparison is constant-time (`crypto.subtle.verify` in Convex, `crypto.timingSafeEqual` in n8n).
- Each direction has its own secret. A leak of one does not let the holder forge traffic the other way. A test checks that the outbound secret is rejected inbound.
- If the inbound secret is not configured, the Convex routes answer 503 to everything.

### Idempotency

| Write | Key | Effect of a retry |
| --- | --- | --- |
| Notification outcome | `<loanId>:<event>` | Second write is ignored. |
| Reminder write-back | `reminder:<loanId>:<date>` | Second write is ignored. Convex also rejects a key that does not match the loan. |
| Workflow failure | `error:<executionId>` | Second write is ignored. |

All three go through one rule: the first write for a key inserts a row, and later writes with the same key change nothing, with one exception. A `sent` may replace an earlier `failed`, never the reverse. So a reminder that failed in the morning and succeeded on a rerun ends up `sent`, and a late, out-of-order failure cannot undo it.

The reminder key is also what stops double sends. Once a reminder is recorded as sent, Convex stops returning that loan for the rest of the day, so running the workflow five times sends one reminder.

### Retries and visible failures

| Failure | What happens |
| --- | --- |
| n8n is down or slow when Convex calls the webhook | Convex retries up to five times with backoff, then records a failed notification. |
| n8n rejects the webhook (4xx) | No retry, because retrying will not fix a bad secret. Recorded as failed at once. |
| The webhook URL or secret is not set on Convex | Recorded as failed with that reason. |
| Convex is down or slow when n8n calls it | The HTTP Request nodes retry three times, five seconds apart. Then the run fails and the error workflow runs. |
| A bad signature arrives at n8n | 401, then the run fails on purpose and the error workflow runs. |
| A Code node throws | The run fails and the error workflow runs. |

Failures end up in two places: the n8n Executions list, and the **Automation failures** panel on the app's admin page.

### Secrets in n8n

The brief asks for secrets in environment variables and n8n credentials. The two HMAC secrets are environment variables on the n8n container, read in Code nodes through `$env`. They are not n8n credentials, because a Code node cannot read a credential and HMAC over a request body is not something the built-in credential types do. The exported JSON therefore holds only the variable names.

This needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, which means anyone who can edit workflows on this n8n instance can read its environment. That is acceptable for a single-purpose, single-owner instance and is called out in the production notes. `NODE_FUNCTION_ALLOW_BUILTIN=crypto` allows the one built-in module the Code nodes need and nothing else.

When the mock nodes are replaced with real Send Email or Slack nodes, those would use n8n credentials, which n8n encrypts with `N8N_ENCRYPTION_KEY` and never includes in an export.

## Security and data-minimisation decisions

**Authentication and authorisation**

- Identity comes only from the Clerk token that Convex has verified. Functions never accept a caller-supplied user id.
- Roles live server-side and can only be changed through an internal function.
- A test pins the exact list of public functions. Adding a public function without reviewing it fails the test run.
- Arguments are validated twice: by Convex validators (types, enums, ids) and then by explicit rules (lengths, real calendar dates, date order, a 30-day cap).
- Only an email address that Clerk reports as verified is stored, because notifications go to it.

**What each audience receives**

| Audience | Receives | Does not receive |
| --- | --- | --- |
| Visitors | Tool name, category | Ids, owner, description, condition |
| Signed-in users | Tool details, owner's first name, Trusted Lender badge. On their own loans, the other party's name. | Any email address. Other people's loans. |
| Admins | All loans with both names, member names and roles | Email addresses |
| n8n, per notification | One recipient's first name and email, tool name, dates | The other party, the description, roles, user ids |
| n8n, per overdue loan | Borrower's first name and email, tool name, due date | The owner, anything else |
| Convex, on write-back | Loan id, reminder key, status | The borrower's details |

Email addresses never reach a browser. They are read in exactly two server-side places, both in `convex/automation.ts`, to address a notification.

**Other choices**

- The mock nodes mask email addresses in their output. n8n does keep execution data, which includes the incoming webhook payload, so execution history is pruned after 14 days.
- Failure reports carry the error text only, never the item that failed.
- The n8n port is bound to `127.0.0.1`.
- The n8n image is pinned to an exact version.
- Convex's HTTP routes cap the request body at 16 KB and return the same 401 for every kind of bad signature. The specific reason goes to the server log only.
- Unsigned or wrongly signed requests write nothing. There is a test for that.

**Time**

Dates are calendar days in UTC. Queries take "today" from the browser, because a Convex query is cached and would go stale at midnight if it read the clock itself. That value only affects labels ("Available", "Overdue"). Every decision that matters, such as whether a request may start today or which loans get a reminder, uses the server clock.

## Tests

```bash
npm test
```

68 tests, run with Vitest and `convex-test`, which executes the real Convex functions against an in-memory database.

| File | Covers |
| --- | --- |
| `convex/hmac.test.ts` | Signing format, a known HMAC-SHA256 vector, tampered body, tampered timestamp, wrong secret, stale and future timestamps, malformed headers, empty secret. |
| `convex/access.test.ts` | Every rule in the access-control table, for visitors, users and admins. Roles cannot be self-assigned. The public API surface matches a reviewed list. |
| `convex/http.test.ts` | The signed HTTP routes reject unsigned, wrongly signed, tampered and replayed requests. Overdue selection and field minimisation. Idempotent write-backs. The outbound webhook: payload contents, a signature the receiver can verify, retries, giving up visibly. |

```bash
npm run typecheck
```

```bash
npm run lint
```

## What would change for production

- **Real notification channel.** Replace the two mock Code nodes with Send Email (or Slack) nodes that use n8n credentials. Add an unsubscribe or notification preference per user.
- **n8n hardening.** Put n8n behind TLS on a private network, with only `/webhook/*` reachable from Convex. Move from SQLite to Postgres, and to queue mode if volume grows. Turn `N8N_BLOCK_ENV_ACCESS_IN_NODE` back on by moving signing into a small custom n8n node or a sidecar that holds the secrets, so workflow editors cannot read them. Turn off saving of successful execution data for the notification workflow, since it contains an email address.
- **Secret handling.** Keep secrets in a secret manager and inject them at deploy time. Rotate the HMAC secrets on a schedule. To rotate without downtime, have each verifier accept two secrets for a window; the `v1=` prefix in the header leaves room to add a `v2`.
- **Replay protection.** The 5-minute window plus idempotent writes is enough here because every signed write is safe to repeat. An endpoint that is not would need a stored nonce per request, and the signed string should then include the method and path.
- **Delivery guarantees.** Notifications are at-least-once. If n8n processes a webhook and its 200 is lost, Convex retries and the neighbour could be notified twice. The payload already carries a stable `eventId`, so the fix is a de-duplication step in n8n keyed on it. The same applies to a reminder that is sent but whose write-back fails three times.
- **Roles.** Add an audit table for admin actions (who removed which listing, who granted Trusted Lender) and an admin screen for role changes, protected by Clerk step-up verification. For several neighbourhoods, Clerk Organizations would map naturally to tenants.
- **Rate limiting and abuse.** Rate-limit mutations per user (Convex has a rate-limiter component) and put a WAF or rate limit in front of the HTTP routes.
- **Scale.** The list queries read up to a few hundred rows and filter in code, which is fine for a street and wrong for a city. Add pagination, a stored availability flag kept current by the loan mutations, and an index for it.
- **Time zones.** Store a time zone per neighbourhood and compute "overdue" in it. Today everything is UTC.
- **Observability.** Ship Convex logs and n8n logs to one place, alert on any row in the failures list, and add an uptime check on the n8n webhook.
- **Privacy.** A retention policy for finished loans and automation events, account deletion that removes the user row and anonymises their loans, and a short privacy notice at sign-up.
- **Delivery pipeline.** CI that runs typecheck, lint and tests on every push, Convex preview deployments per branch, and separate Clerk and Convex production instances.

## How this was checked

- `npm test`, `npm run typecheck`, `npm run lint` and `next build` all pass.
- The integration was run end to end on one machine: a local Convex backend and n8n 2.50.21, with the three workflows imported from the files in this repo. A new loan in Convex produced a signed webhook that n8n verified and answered, and Convex recorded it as sent. An unsigned call to the webhook got a 401, triggered the error workflow, and appeared in Convex as a failure. The overdue pipeline fetched one overdue loan, wrote the reminder back, and on two further runs found nothing to send and stored nothing new.
- The pages were clicked through in a browser against a Clerk development app and a Convex cloud dev deployment, with three test users. The lender listed a tool, the borrower requested it, the lender approved it and marked it returned. The admin marked the lender as trusted and removed the listing. Signed-out visitors were redirected to sign-in, and a non-admin was refused the admin page. n8n was not connected to that deployment, so its notifications showed as failed.
- Not exercised: that machine had no Docker, so n8n was started directly with Node using the same environment variables as `docker-compose.yml`. The compose file itself has not been run.

## Known limits


- Tools are either available or on loan. There is no calendar view of future bookings, although the server does reject overlapping approved loans.
- The notification and reminder senders are mocks. They record the message in the n8n execution log and send nothing.
- No image uploads, search or messaging between neighbours.
- The frontend has no automated tests. The rules it relies on are tested at the Convex layer.
