"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@/convex/_generated/api";
import { useNow } from "@/lib/clock";
import { formatRange, STATUS_LABELS, timeAgo } from "@/lib/format";
import { Badge, Card } from "./ui";

export type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

const STATUS_TONES = {
  pending: "amber",
  approved: "green",
  declined: "red",
  cancelled: "neutral",
  returned: "blue",
} as const;

const ACTIVITY_LABELS = {
  request_notification: "Notification",
  overdue_reminder: "Reminder",
  workflow_error: "Automation",
} as const;

/** "Reminder sent 2 days ago": what the n8n workflows last did for this loan. */
function Activity({ loan }: { loan: Loan }) {
  const now = useNow();
  if (loan.activity.length === 0 || now === null) return null;
  return (
    <ul className="mt-3 space-y-0.5 border-t border-stone-100 pt-2 text-xs text-stone-500">
      {loan.activity.map((entry, index) => (
        <li key={index} className={entry.status === "failed" ? "text-red-700" : undefined}>
          {ACTIVITY_LABELS[entry.kind]} {entry.status} {timeAgo(entry.at, now)}
        </li>
      ))}
    </ul>
  );
}

export function LoanCard({
  loan,
  who,
  actions,
}: {
  loan: Loan;
  /** The line describing the other party, e.g. "Requested by Ben". */
  who: string;
  actions?: ReactNode;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium text-stone-900">{loan.toolName}</p>
          <p className="text-sm text-stone-600">
            {formatRange(loan.startDate, loan.endDate)} · {who}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {loan.overdue && <Badge tone="red">Overdue</Badge>}
          <Badge tone={STATUS_TONES[loan.status]}>{STATUS_LABELS[loan.status]}</Badge>
        </div>
      </div>
      {actions && <div className="mt-3 flex flex-wrap items-center gap-2">{actions}</div>}
      <Activity loan={loan} />
    </Card>
  );
}
