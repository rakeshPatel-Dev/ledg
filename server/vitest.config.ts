import { defineConfig } from "vitest/config";

const DEFAULT_TEST_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:5433/ledg_test";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 30_000,
    globalSetup: ["./src/test/global-setup.ts"],
    // Modules that build clients at import time (e.g. Resend) must not depend
    // on a real deployment secret while unit tests are loading them.
    env: {
      RESEND_API_KEY: "re_test_key",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL,
    },
    // Test files share one Postgres database, so run them in sequence instead
    // of racing on the same tables.
    fileParallelism: false,
  },
});
