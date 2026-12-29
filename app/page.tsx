import { Show, SignInButton } from "@clerk/nextjs";
import Link from "next/link";
import { Suspense } from "react";
import { PublicTools } from "@/components/PublicTools";
import { buttonClass } from "@/components/ui";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-700">LendLoop</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-stone-900">
        Borrow what you need. Lend what you don&apos;t.
      </h1>
      <p className="mt-4 max-w-prose text-stone-600">
        A lending board for the street. List the drill that sits in your cupboard, borrow a ladder
        for the weekend, and get a nudge when something is due back.
      </p>

      <div className="mt-8 min-h-9">
        {/* <Show> reads the session cookie, so it streams in after the static shell. */}
        <Suspense fallback={null}>
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/board">
              <button type="button" className={buttonClass("primary")}>
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link href="/board" className={buttonClass("primary")}>
              Go to the board
            </Link>
          </Show>
        </Suspense>
      </div>

      <section className="mt-14" aria-labelledby="available-heading">
        <h2 id="available-heading" className="mb-3 text-lg font-semibold text-stone-900">
          Available now
        </h2>
        <PublicTools />
      </section>
    </main>
  );
}
