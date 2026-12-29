"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";
import { Badge, Button, Card, Empty, ErrorNote, Loading, PageHeader } from "@/components/ui";
import { useNow, useToday } from "@/lib/clock";
import { timeAgo } from "@/lib/format";
import { useAction } from "@/lib/useAction";

function Members() {
  const users = useQuery(api.users.listForAdmin, {});
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { busy, error, run } = useAction();

  if (users === undefined) return <Loading />;
  return (
    <Card>
      <ul className="divide-y divide-stone-100">
        {users.map((user) => (
          <li key={user._id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2 text-sm text-stone-900">
              {user.name}
              {user.role === "admin" && <Badge tone="blue">Admin</Badge>}
              {user.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
            </span>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(() => setTrusted({ userId: user._id, trusted: !user.trustedLender }))
              }
            >
              {user.trustedLender ? "Remove Trusted Lender" : "Mark as Trusted Lender"}
            </Button>
          </li>
        ))}
      </ul>
      <ErrorNote message={error} />
    </Card>
  );
}

function Failures() {
  const failures = useQuery(api.automation.recentFailures, {});
  const now = useNow();
  if (failures === undefined || now === null) return <Loading />;
  if (failures.length === 0) return <Empty>No automation failures recorded.</Empty>;
  return (
    <Card>
      <ul className="divide-y divide-stone-100 text-sm">
        {failures.map((failure) => (
          <li key={failure._id} className="flex flex-wrap justify-between gap-3 py-2">
            <span className="text-stone-800">{failure.detail}</span>
            <span className="text-stone-500">{timeAgo(failure.at, now)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AllLoans() {
  const today = useToday();
  const loans = useQuery(api.loans.listAll, today ? { today } : "skip");
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>No loans yet.</Empty>;
  return (
    <div className="space-y-3">
      {loans.map((loan) => (
        <LoanCard
          key={loan._id}
          loan={loan}
          who={`${loan.ownerName} lending to ${loan.borrowerName}`}
        />
      ))}
    </div>
  );
}

export default function AdminPage() {
  const me = useQuery(api.users.me, {});
  if (me === undefined) return <Loading />;
  // Hiding the page is a courtesy. The queries below refuse non-admins anyway.
  if (me?.role !== "admin") return <Empty>This page is for admins.</Empty>;

  const heading = "mb-3 mt-10 text-lg font-semibold text-stone-900";
  return (
    <>
      <PageHeader
        title="Admin"
        hint="Remove listings from “All tools”. Loans, members and automation health are below."
      />
      <h2 className="mb-3 text-lg font-semibold text-stone-900">Automation failures</h2>
      <Failures />
      <h2 className={heading}>Members</h2>
      <Members />
      <h2 className={heading}>All loans</h2>
      <AllLoans />
    </>
  );
}
