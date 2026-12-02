import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "../client";

export type DatabaseCheck =
  | { ok: true }
  | { ok: false; message: string };

export async function checkDatabaseConnection(): Promise<DatabaseCheck> {
  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "Unknown database error.",
    };
  }
}
