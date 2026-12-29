"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useToday } from "@/lib/clock";
import { CATEGORY_LABELS } from "@/lib/format";
import { Badge, Empty, Loading } from "./ui";

/** The read-only list on the landing page. Name and category only. */
export function PublicTools() {
  const today = useToday();
  const tools = useQuery(api.tools.listPublic, today ? { today } : "skip");

  if (tools === undefined) return <Loading />;
  if (tools.length === 0) {
    return <Empty>No tools are listed yet. Sign in and be the first to lend one.</Empty>;
  }
  return (
    <ul className="divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
      {tools.map((tool, index) => (
        <li key={index} className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="font-medium text-stone-900">{tool.name}</span>
          <Badge>{CATEGORY_LABELS[tool.category]}</Badge>
        </li>
      ))}
    </ul>
  );
}
