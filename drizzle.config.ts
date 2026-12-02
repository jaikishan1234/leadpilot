import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// Load local env files for the CLI. .env.local wins over .env because dotenv
// does not override values that are already set.
config({ path: ".env.local" });
config({ path: ".env" });

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;

// `generate` works offline; `migrate`/`push` need a real connection string.
const needsDatabase = process.argv.some(
  (arg) => arg === "migrate" || arg === "push",
);

if (needsDatabase && !url) {
  throw new Error(
    "DATABASE_URL_UNPOOLED (or DATABASE_URL) is not set. Copy .env.example to .env.local and add your Neon connection string.",
  );
}

export default defineConfig({
  schema: "./src/server/db/schema.ts",
  out: "./src/server/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: url ?? "",
  },
  strict: true,
  verbose: true,
});
