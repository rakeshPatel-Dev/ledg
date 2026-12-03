import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Match the server's env loading order: .env.local first, then .env.
config({ path: ".env.local" });
config();

// `generate` never connects; `migrate` and `studio` use this URL. The local
// default keeps codegen working before a developer configures .env.local.
const url =
  process.env.DIRECT_URL ??
  process.env.DATABASE_URL ??
  "postgresql://postgres:postgres@127.0.0.1:5432/ledg";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
