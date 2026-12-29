"use client";

import { useSyncExternalStore } from "react";

// One shared timer that ticks once a minute, so "today" rolls over at
// midnight and "3 minutes ago" labels stay fresh without each component
// reading the clock during render.
function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 60_000);
  return () => clearInterval(id);
}

const currentMinute = () => Math.floor(Date.now() / 60_000) * 60_000;
const currentDay = () => new Date().toISOString().slice(0, 10);

const never = () => () => {};

/** False during server rendering and hydration, true afterwards. */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false);
}

/** Today's UTC date as "YYYY-MM-DD", or null during server rendering. */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, currentDay, () => null);
}

/** The current time rounded down to the minute, or null during server rendering. */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, currentMinute, () => null);
}
