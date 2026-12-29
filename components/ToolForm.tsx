"use client";

import { useState, type FormEvent } from "react";
import { CATEGORIES, CONDITIONS, type Category, type Condition } from "@/convex/lib/validators";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { useAction } from "@/lib/useAction";
import { Button, ErrorNote, Field, inputClass } from "./ui";

export type ToolInput = {
  name: string;
  category: Category;
  condition: Condition;
  description: string;
};

const BLANK: ToolInput = { name: "", category: "power-tools", condition: "good", description: "" };

/** Create or edit a listing. The server re-validates everything entered here. */
export function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [input, setInput] = useState<ToolInput>(initial ?? BLANK);
  const { busy, error, run } = useAction();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const saved = await run(() => onSubmit(input));
    if (saved && !initial) setInput(BLANK);
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Name">
          <input
            className={inputClass}
            value={input.name}
            onChange={(e) => setInput({ ...input, name: e.target.value })}
            placeholder="Cordless drill"
            required
            minLength={2}
            maxLength={80}
          />
        </Field>
      </div>
      <Field label="Category">
        <select
          className={inputClass}
          value={input.category}
          onChange={(e) => setInput({ ...input, category: e.target.value as Category })}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Condition">
        <select
          className={inputClass}
          value={input.condition}
          onChange={(e) => setInput({ ...input, condition: e.target.value as Condition })}
        >
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {CONDITION_LABELS[c]}
            </option>
          ))}
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label="Short description">
          <textarea
            className={inputClass}
            rows={2}
            value={input.description}
            onChange={(e) => setInput({ ...input, description: e.target.value })}
            placeholder="18V, comes with two batteries and a case"
            maxLength={500}
          />
        </Field>
      </div>
      <div className="flex items-center gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      <div className="sm:col-span-2">
        <ErrorNote message={error} />
      </div>
    </form>
  );
}
