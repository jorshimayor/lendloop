"use client";

import { useCallback, useState } from "react";
import { errorMessage } from "./format";

/**
 * Wraps a mutation call with the two bits of state every button needs:
 * whether it is in flight, and the server's error message if it failed.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(errorMessage(caught));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, run };
}
