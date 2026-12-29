"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard, type Loan } from "@/components/LoanCard";
import { Button, Empty, ErrorNote, Loading, PageHeader } from "@/components/ui";
import { useToday } from "@/lib/clock";
import { useAction } from "@/lib/useAction";

function RequestCard({ loan }: { loan: Loan }) {
  const cancel = useMutation(api.loans.cancel);
  const { busy, error, run } = useAction();
  return (
    <LoanCard
      loan={loan}
      who={`Owned by ${loan.ownerName}`}
      actions={
        loan.status === "pending" ? (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run(() => cancel({ loanId: loan._id }))}
            >
              Cancel request
            </Button>
            <ErrorNote message={error} />
          </>
        ) : loan.overdue ? (
          <span className="text-sm text-red-700">Please return this to {loan.ownerName}.</span>
        ) : undefined
      }
    />
  );
}

export default function RequestsPage() {
  const today = useToday();
  const loans = useQuery(api.loans.myRequests, today ? { today } : "skip");
  return (
    <>
      <PageHeader title="My requests" hint="Tools you have asked to borrow." />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>You have not requested anything yet. Browse “All tools” to start.</Empty>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <RequestCard key={loan._id} loan={loan} />
          ))}
        </div>
      )}
    </>
  );
}
