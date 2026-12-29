"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard, type Loan } from "@/components/LoanCard";
import { Button, Empty, ErrorNote, Loading, PageHeader } from "@/components/ui";
import { useToday } from "@/lib/clock";
import { useAction } from "@/lib/useAction";

function IncomingCard({ loan }: { loan: Loan }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const markReturned = useMutation(api.loans.markReturned);
  const { busy, error, run } = useAction();
  const loanId = loan._id;

  return (
    <LoanCard
      loan={loan}
      who={`Requested by ${loan.borrowerName}`}
      actions={
        loan.status === "pending" ? (
          <>
            <Button disabled={busy} onClick={() => void run(() => approve({ loanId }))}>
              Approve
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void run(() => decline({ loanId }))}
            >
              Decline
            </Button>
            <ErrorNote message={error} />
          </>
        ) : loan.status === "approved" ? (
          <>
            <Button disabled={busy} onClick={() => void run(() => markReturned({ loanId }))}>
              Mark as returned
            </Button>
            <ErrorNote message={error} />
          </>
        ) : undefined
      }
    />
  );
}

export default function IncomingPage() {
  const today = useToday();
  const loans = useQuery(api.loans.incoming, today ? { today } : "skip");
  return (
    <>
      <PageHeader title="Incoming requests" hint="Requests and loans on tools you own." />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <Empty>No one has asked to borrow your tools yet.</Empty>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <IncomingCard key={loan._id} loan={loan} />
          ))}
        </div>
      )}
    </>
  );
}
