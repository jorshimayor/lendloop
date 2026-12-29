import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Only the landing page is public. Everything else redirects to sign-in.
// This keeps signed-out visitors off the member pages, but it is a
// convenience: the real access rules are enforced in the Convex functions.
const isPublicRoute = createRouteMatcher(["/"]);

export default clerkMiddleware(async (auth, request) => {
  if (!isPublicRoute(request)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
