"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORIES, type Category } from "@/convex/lib/validators";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorNote,
  Field,
  inputClass,
  Loading,
  PageHeader,
} from "@/components/ui";
import { useToday } from "@/lib/clock";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { useAction } from "@/lib/useAction";

type Tool = FunctionReturnType<typeof api.tools.list>[number];

function BorrowForm({ tool, today, onDone }: { tool: Tool; today: string; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const { busy, error, run } = useAction();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (await run(() => request({ toolId: tool._id, startDate, endDate }))) onDone();
  }

  return (
    <form onSubmit={handleSubmit} className="mt-3 space-y-3 border-t border-stone-100 pt-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">
          <input
            type="date"
            className={inputClass}
            value={startDate}
            min={today}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
        </Field>
        <Field label="Until">
          <input
            type="date"
            className={inputClass}
            value={endDate}
            min={startDate}
            onChange={(e) => setEndDate(e.target.value)}
            required
          />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Sending…" : "Send request"}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ErrorNote message={error} />
    </form>
  );
}

function ToolCard({ tool, today, isAdmin }: { tool: Tool; today: string; isAdmin: boolean }) {
  const remove = useMutation(api.tools.remove);
  const [borrowing, setBorrowing] = useState(false);
  const [requested, setRequested] = useState(false);
  const { busy, error, run } = useAction();

  function handleRemove() {
    if (window.confirm(`Remove "${tool.name}" from the board?`)) {
      void run(() => remove({ toolId: tool._id }));
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-medium text-stone-900">{tool.name}</h2>
        <Badge tone={tool.available ? "green" : "amber"}>
          {tool.available ? "Available" : "On loan"}
        </Badge>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
      </p>
      {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
      <p className="mt-3 flex items-center gap-2 text-sm text-stone-600">
        {tool.isMine ? "Your listing" : `Lent by ${tool.ownerName}`}
        {tool.ownerTrusted && <Badge tone="green">Trusted Lender</Badge>}
      </p>

      {borrowing ? (
        <BorrowForm
          tool={tool}
          today={today}
          onDone={() => {
            setBorrowing(false);
            setRequested(true);
          }}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!tool.isMine && (
            <Button
              onClick={() => {
                setRequested(false);
                setBorrowing(true);
              }}
            >
              Request to borrow
            </Button>
          )}
          {isAdmin && !tool.isMine && (
            <Button variant="danger" onClick={handleRemove} disabled={busy}>
              Remove listing
            </Button>
          )}
          {requested && <span className="text-sm text-stone-600">See “My requests”.</span>}
        </div>
      )}
      <div className="mt-2">
        <ErrorNote message={error} />
      </div>
    </Card>
  );
}

export default function BoardPage() {
  const today = useToday();
  const [category, setCategory] = useState<Category | undefined>();
  const me = useQuery(api.users.me, {});
  const tools = useQuery(api.tools.list, today ? { category, today } : "skip");

  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${
      active
        ? "border-emerald-700 bg-emerald-700 text-white"
        : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
    }`;

  return (
    <>
      <PageHeader title="All tools" hint="Everything your neighbours are lending right now." />
      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
        <button
          type="button"
          className={chip(category === undefined)}
          aria-pressed={category === undefined}
          onClick={() => setCategory(undefined)}
        >
          All
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            className={chip(category === c)}
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {CATEGORY_LABELS[c]}
          </button>
        ))}
      </div>

      {tools === undefined || today === null ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>
          {category ? "Nothing in this category yet." : "No tools yet. List one under “My listings”."}
        </Empty>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} today={today} isAdmin={me?.role === "admin"} />
          ))}
        </div>
      )}
    </>
  );
}
