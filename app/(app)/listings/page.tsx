"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { ToolForm } from "@/components/ToolForm";
import { Badge, Button, Card, Empty, ErrorNote, Loading, PageHeader } from "@/components/ui";
import { useToday } from "@/lib/clock";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { useAction } from "@/lib/useAction";

type Listing = FunctionReturnType<typeof api.tools.mine>[number];

function ListingCard({ tool }: { tool: Listing }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useAction();

  if (editing) {
    return (
      <Card>
        <ToolForm
          initial={tool}
          submitLabel="Save changes"
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            await update({ toolId: tool._id, ...input });
            setEditing(false);
          }}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium text-stone-900">{tool.name}</p>
          <p className="text-xs text-stone-500">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
          </p>
          {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
        </div>
        <Badge tone={tool.available ? "green" : "amber"}>
          {tool.available ? "Available" : "On loan"}
        </Badge>
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button
          variant="danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Remove "${tool.name}"? Pending requests will be declined.`)) {
              void run(() => remove({ toolId: tool._id }));
            }
          }}
        >
          Remove
        </Button>
      </div>
      <div className="mt-2">
        <ErrorNote message={error} />
      </div>
    </Card>
  );
}

export default function ListingsPage() {
  const today = useToday();
  const tools = useQuery(api.tools.mine, today ? { today } : "skip");
  const create = useMutation(api.tools.create);

  return (
    <>
      <PageHeader title="My listings" hint="Tools you are offering to lend." />
      <Card className="mb-8">
        <h2 className="mb-3 font-medium text-stone-900">List a tool</h2>
        <ToolForm submitLabel="Add listing" onSubmit={(input) => create(input)} />
      </Card>
      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>You have not listed anything yet.</Empty>
      ) : (
        <div className="space-y-3">
          {tools.map((tool) => (
            <ListingCard key={tool._id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}
