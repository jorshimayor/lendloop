import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// Tells Convex which identity provider to trust. Convex fetches Clerk's public
// keys from this domain and uses them to check the JWT sent with each request.
// The value is set on the Convex deployment (npx convex env set), not in Next.js.
export default {
  providers: [
    {
      domain: env.CLERK_JWT_ISSUER_DOMAIN,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
