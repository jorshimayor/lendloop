/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.d.ts"]);

export const TODAY = new Date().toISOString().slice(0, 10);

/** A date `days` away from today, as "YYYY-MM-DD". */
export function day(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * A fresh in-memory backend with three signed-in people: Ada and Ben are
 * ordinary users, Root is an admin. `as.x` runs functions as that person.
 */
export async function setup() {
  const t = convexTest(schema, modules);
  const person = (name: string) =>
    t.withIdentity({
      name,
      email: `${name.toLowerCase()}@example.com`,
      emailVerified: true,
      tokenIdentifier: `https://clerk.test|${name.toLowerCase()}`,
    });
  const as = { ada: person("Ada"), ben: person("Ben"), root: person("Root") };
  const ids = {
    ada: await as.ada.mutation(api.users.store, {}),
    ben: await as.ben.mutation(api.users.store, {}),
    root: await as.root.mutation(api.users.store, {}),
  };
  await t.mutation(internal.users.setRole, { email: "root@example.com", role: "admin" });
  return { t, as, ids };
}

export const drill = {
  name: "Cordless drill",
  category: "power-tools",
  condition: "good",
  description: "18V with two batteries",
} as const;

