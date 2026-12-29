import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["convex/**/*.test.ts"],
    // Closest match to the runtime Convex functions actually run in.
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
  },
});
