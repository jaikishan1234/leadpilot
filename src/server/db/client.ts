import "server-only";

import { drizzle } from "drizzle-orm/neon-serverless";

import { requireDatabaseUrl } from "../../lib/env.ts";
import * as schema from "./schema.ts";

function createDb() {
  return drizzle({
    connection: requireDatabaseUrl(),
    schema,
  });
}

type Database = ReturnType<typeof createDb>;

// Reuse the pool across hot reloads in development; each reload would
// otherwise open a new pool and exhaust Neon connections.
const globalForDb = globalThis as unknown as {
  leadpilotDb?: Database;
};

export function getDb(): Database {
  if (!globalForDb.leadpilotDb) {
    globalForDb.leadpilotDb = createDb();
  }
  return globalForDb.leadpilotDb;
}

export { schema };
