"use client";

import { UserButton, useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/convex/_generated/api";
import { useHydrated } from "@/lib/clock";
import { Badge, ErrorNote, Loading } from "@/components/ui";

const LINKS = [
  { href: "/board", label: "All tools" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming requests" },
];

export default function AppLayout({ children }: LayoutProps<"/">) {
  const pathname = usePathname();
  const hydrated = useHydrated();
  // True only once Convex has received and accepted the Clerk token.
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isSignedIn } = useAuth();
  // Signed in to Clerk, but Convex got no token it accepts: a setup problem, not a slow load.
  const tokenRejected = Boolean(isSignedIn) && !isLoading && !isAuthenticated;
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const storeUser = useMutation(api.users.store);

  // First visit after sign-in: create (or refresh) this user's row in Convex.
  useEffect(() => {
    if (isAuthenticated) void storeUser({});
  }, [isAuthenticated, storeUser]);

  const links = me?.role === "admin" ? [...LINKS, { href: "/admin", label: "Admin" }] : LINKS;

  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Link href="/" className="font-semibold tracking-tight text-emerald-800">
            LendLoop
          </Link>
          <nav aria-label="Main" className="flex flex-1 flex-wrap gap-1 text-sm">
            {links.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-md px-2.5 py-1.5 ${
                    active
                      ? "bg-stone-100 font-medium text-stone-900"
                      : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3">
            {me?.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
            {/* Clerk may already be loaded in the browser, so its markup would not match the server's. */}
            {hydrated && <UserButton />}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        {/* Pages render only once the user row exists, so their queries never race sign-in. */}
        {tokenRejected ? (
          <ErrorNote message="You are signed in, but the backend did not accept your session. Check that Clerk's Convex integration is activated and CLERK_JWT_ISSUER_DOMAIN matches your Clerk app." />
        ) : me ? (
          children
        ) : (
          <Loading />
        )}
      </main>
    </>
  );
}
