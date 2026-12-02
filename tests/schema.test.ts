import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";

import {
  aiCache,
  campaignFiles,
  campaigns,
  leadIssues,
} from "../src/server/db/schema.ts";

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "src", "server", "db", "migrations");

interface IndexInfo {
  name: string;
  unique: boolean;
  columns: string[];
}

function indexColumnName(column: unknown): string {
  if (typeof column === "object" && column !== null && "name" in column) {
    return String((column as { name: unknown }).name);
  }
  return String(column);
}

function columnNames(table: PgTable): string[] {
  return getTableConfig(table).columns.map((column) => column.name);
}

function indexesOf(table: PgTable): IndexInfo[] {
  return getTableConfig(table).indexes.map((index) => ({
    name: index.config.name ?? "",
    unique: Boolean(index.config.unique),
    columns: index.config.columns.map(indexColumnName),
  }));
}

function findIndex(table: PgTable, name: string): IndexInfo {
  const found = indexesOf(table).find((index) => index.name === name);
  assert.ok(found, `expected index ${name} on ${getTableConfig(table).name}`);
  return found;
}

function readMigrationSql(): string {
  const files = readdirSync(migrationsDir).filter((file) =>
    file.endsWith(".sql"),
  );
  assert.equal(
    files.length,
    1,
    `expected exactly one initial migration, found: ${files.join(", ")}`,
  );
  return readFileSync(join(migrationsDir, files[0]), "utf8");
}

function tableSql(sql: string, table: string): string {
  const start = sql.indexOf(`CREATE TABLE "${table}" (`);
  assert.ok(start >= 0, `missing CREATE TABLE for ${table}`);
  const end = sql.indexOf(");", start);
  assert.ok(end > start, `unterminated CREATE TABLE for ${table}`);
  return sql.slice(start, end);
}

describe("P0 schema fixes", () => {
  it("1. snapshots the prompts and model actually used", () => {
    const columns = columnNames(campaigns);
    for (const column of [
      "company_prompt_used",
      "title_prompt_used",
      "prompt_hash_used",
      "llm_model_used",
    ]) {
      assert.ok(columns.includes(column), `campaigns is missing ${column}`);
    }
  });

  it("2. stores CSV headers in order plus the row count", () => {
    const columns = columnNames(campaignFiles);
    assert.ok(columns.includes("columns"), "campaign_files is missing columns");
    assert.ok(columns.includes("row_count"), "campaign_files is missing row_count");

    // Header order matters, so the column must be JSON (ordered array), not a
    // Postgres array column that would be reordered or a set.
    const columnsColumn = getTableConfig(campaignFiles).columns.find(
      (column) => column.name === "columns",
    );
    assert.equal(columnsColumn?.dataType, "json");
  });

  it("3. enforces one active CSV and one active ICP per campaign", () => {
    const index = findIndex(campaignFiles, "campaign_files_campaign_kind_uq");
    assert.equal(index.unique, true);
    assert.deepEqual(index.columns, ["campaign_id", "kind"]);
  });

  it("4. makes lead issue insertion idempotent", () => {
    const rowNumber = getTableConfig(leadIssues).columns.find(
      (column) => column.name === "row_number",
    );
    assert.equal(rowNumber?.notNull, true);

    const index = findIndex(
      leadIssues,
      "lead_issues_campaign_row_reason_uq",
    );
    assert.equal(index.unique, true);
    assert.deepEqual(index.columns, [
      "campaign_id",
      "row_number",
      "reason",
    ]);
  });

  it("5. includes input_hash in AI cache uniqueness", () => {
    const index = findIndex(aiCache, "ai_cache_stage_prompt_key_hash_uq");
    assert.equal(index.unique, true);
    assert.deepEqual(index.columns, [
      "stage",
      "prompt_hash",
      "input_key",
      "input_hash",
    ]);
  });
});

describe("initial migration matches the schema", () => {
  const sql = readMigrationSql();

  it("contains the prompt snapshot columns", () => {
    for (const column of [
      "company_prompt_used",
      "title_prompt_used",
      "prompt_hash_used",
      "llm_model_used",
    ]) {
      assert.ok(
        tableSql(sql, "campaigns").includes(`"${column}" text`),
        `migration is missing campaigns.${column}`,
      );
    }
  });

  it("contains the ordered CSV headers and row count", () => {
    const filesTable = tableSql(sql, "campaign_files");
    assert.ok(filesTable.includes('"columns" jsonb'));
    assert.ok(filesTable.includes('"row_count" integer'));
  });

  it("enforces one file per campaign and kind", () => {
    assert.match(
      sql,
      /CREATE UNIQUE INDEX "campaign_files_campaign_kind_uq" ON "campaign_files" USING btree \("campaign_id","kind"\);/,
    );
    assert.ok(
      !sql.includes("campaign_files_campaign_kind_idx"),
      "old non-unique campaign_files index should be gone",
    );
  });

  it("makes lead_issues.row_number required and uniquely keyed", () => {
    assert.ok(tableSql(sql, "lead_issues").includes('"row_number" integer NOT NULL'));
    assert.match(
      sql,
      /CREATE UNIQUE INDEX "lead_issues_campaign_row_reason_uq" ON "lead_issues" USING btree \("campaign_id","row_number","reason"\);/,
    );
  });

  it("includes input_hash in the AI cache key", () => {
    assert.match(
      sql,
      /CREATE UNIQUE INDEX "ai_cache_stage_prompt_key_hash_uq" ON "ai_cache" USING btree \("stage","prompt_hash","input_key","input_hash"\);/,
    );
    assert.ok(
      !sql.includes("ai_cache_stage_prompt_key_uq"),
      "old three-column cache index should be gone",
    );
  });
});
