import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = "packages/db/migrations";
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");
const present = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".sql")).sort();
const all = present.map(read).join("\n");
const flat = (text: string): string => text.replace(/\s+/gu, " ");
const guard = (file: string, name: string): string => read(file).match(new RegExp(`FUNCTION control\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "u"))?.[0] ?? "";
const names = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]!);

// Every PostgreSQL function that a migration may call. PostgreSQL 16 has run each of them. A new name comes in only
// after a real server has run it: a text test cannot know whether a function exists.
const FUNCTIONS = [
  "array_position", "cardinality", "char_length", "current_setting", "jsonb_agg", "jsonb_array_elements", "jsonb_array_length", "jsonb_typeof",
];
// These two are part of the SQL language.
const LANGUAGE = ["COALESCE", "NULLIF"];

function order(): string[] {
  const value = JSON.parse(readFileSync(join(ROOT, "order.json"), "utf8")) as { schemaVersion: string; files: string[] };
  expect(value.schemaVersion).toBe("planeon.control.migration-order/v1");
  return value.files;
}

// A real PostgreSQL took these three as they stand, and 005 drops two rules of 003 by the names that PostgreSQL gave them.
const UNCHANGED = {
  "001_foundation.sql": "87aa5a51a5b92eb8edb79822813e8b7a9fdaae14ae1bfa41b932c2a64985cb96",
  "questionnaire/002_questionnaire.sql": "3ad31c9b7b9f7bab61d71800aeea03718ba81c833c883015d5f704031fc153ef",
  "demand/003_demand_approval.sql": "563b38cbcc358f6053fa0a595fb7366b33d8fd295dd3f25e2dbf15d0832a5202",
};

describe("the order of the migrations", () => {
  it.each(Object.entries(UNCHANGED))("leaves %s byte for byte as it was", (file, digest) => {
    expect(createHash("sha256").update(read(file)).digest("hex")).toBe(digest);
  });

  it("names every file once", () => {
    expect([...order()].sort()).toEqual(present);
  });

  it("makes each role, table and function before anything uses it", () => {
    const roles = new Set<string>();
    const objects = new Set<string>();
    for (const file of order()) {
      const sql = read(file);
      for (const name of names(sql, /CREATE ROLE ([a-z_]+)/gu)) roles.add(name);
      for (const name of names(sql, /CREATE (?:TABLE|FUNCTION) control\.([a-z_]+)/gu)) objects.add(name);
      expect(names(sql, /\b(control_[a-z_]+)\b/gu).filter((name) => !roles.has(name)), file).toEqual([]);
      expect(names(sql, /\bcontrol\.([a-z_]+)/gu).filter((name) => !objects.has(name)), file).toEqual([]);
    }
  });
});

describe("what PostgreSQL would refuse", () => {
  it.each(present)("%s calls only functions that a real server has run", (file) => {
    const called = names(read(file), /(?<![\w.]|AS )([A-Za-z_]+)\(/gu);
    expect(called.filter((name) => !FUNCTIONS.includes(name) && !LANGUAGE.includes(name))).toEqual([]);
  });

  it.each(present)("%s repeats nothing more than 255 times in a pattern", (file) => {
    const counts = [...read(file).matchAll(/\{(\d+)(?:,(\d*))?\}/gu)].flatMap((match) => [match[1], match[2]]).filter(Boolean).map(Number);
    expect(counts.filter((count) => count > 255)).toEqual([]);
  });
});

describe("what a real server showed", () => {
  it.each(present)("%s keeps every unique rule within one organization", (file) => {
    const rules = names(read(file), /\bUNIQUE (?:INDEX [a-z_]+\s+ON control\.[a-z_]+ (?:USING [a-z]+ )?)?\(([^)]*)\)/gu);
    expect(rules.filter((rule) => !rule.startsWith("organization_id"))).toEqual([]);
  });

  it.each(present)("%s begins every key and unique rule of a tenant table with the organization", (file) => {
    const tables = names(read(file), /CREATE TABLE control\.[a-z_]+ \(\n([\s\S]*?)\n\);/gu).filter((table) => /^  organization_id /mu.test(table));
    const lines = tables.flatMap((table) => table.split("\n")).filter((line) => /\b(?:UNIQUE|PRIMARY KEY)\b/iu.test(line));
    expect(lines.filter((line) => !/^  (?:UNIQUE|PRIMARY KEY) \(organization_id\b/u.test(line) && !/^  organization_id uuid PRIMARY KEY/u.test(line))).toEqual([]);
  });

  it("changes nothing but the state's word in the guard of a demand's approval", () => {
    const before = guard("demand/003_demand_approval.sql", "guard_approval_transition");
    expect(before).toContain("APPROVAL_DECISION_PREFIX_MUTATED");
    expect(guard("profile-lock/005_profile_lock.sql", "guard_approval_transition")).toBe(before.replaceAll("'PENDING'", "'REQUESTED'"));
  });

  it("keeps each earlier decision of an approval, for a demand and for a profile", () => {
    const kept = (count: string, refusal: string) => flat(`SELECT COALESCE(jsonb_agg(value ORDER BY ordinal), '[]'::jsonb) INTO retained_prefix
      FROM jsonb_array_elements(NEW.decisions) WITH ORDINALITY AS entries(value, ordinal) WHERE ordinal <= ${count};
      IF retained_prefix <> OLD.decisions THEN RAISE EXCEPTION '${refusal}'; END IF;`);
    const body = (name: string) => flat(read("profile-lock/005_profile_lock.sql").match(new RegExp(`FUNCTION control\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "u"))![0]);
    expect(body("guard_approval_transition")).toContain(kept("old_count", "APPROVAL_DECISION_PREFIX_MUTATED"));
    expect(body("guard_profile_approval_transition")).toContain(kept("jsonb_array_length(OLD.decisions)", "PROFILE_APPROVAL_DECISION_PREFIX_MUTATED"));
  });

  it("drops the two rules of 003 that hold the old word, and no other", () => {
    const rules = names(read("demand/003_demand_approval.sql").match(/CREATE TABLE control\.approval \(\n([\s\S]*?)\n\);/u)![1]!, /^  (CHECK \(.*\)),?$/gmu);
    expect(rules.at(-1)).toBe("CHECK ((state = 'PENDING') = (reason_code IS NULL))");
    const change = read("profile-lock/005_profile_lock.sql").match(/ALTER TABLE control\.approval\n([\s\S]*?);/u)![1]!;
    expect(names(change, /DROP CONSTRAINT ([a-z0-9_]+)/gu)).toEqual(["approval_state_check", "approval_check4"]);
  });

  it("knows the same approval states as the console", () => {
    const source = readFileSync("apps/control-web/src/lib/demands/contracts.ts", "utf8");
    const states = names(source.match(/export type ApprovalState = ([^;]+);/u)![1]!, /"([A-Z]+)"/gu);
    const sql = read("profile-lock/005_profile_lock.sql");
    const list = `state IN (${states.map((state) => `'${state}'`).join(", ")})`;
    const table = sql.match(/CREATE TABLE control\.profile_approval \(([\s\S]*?)\n\);/u)![1]!;
    const demands = sql.match(/ALTER TABLE control\.approval\n([\s\S]*?);/u)?.[1] ?? "";
    for (const text of [table, demands]) {
      expect(text).toContain(list);
      expect(text).toContain(`(state = '${states[0]}') = (reason_code IS NULL)`);
    }
    for (const guard of ["guard_approval_transition", "guard_profile_approval_transition"]) {
      const body = sql.match(new RegExp(`FUNCTION control\\.${guard}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "u"))?.[0] ?? "";
      expect(body).toContain(`OLD.state <> '${states[0]}'`);
      expect(body).not.toContain("'PENDING'");
    }
  });

  it("lets no digest of an output be missing, empty or JSON null", () => {
    const six = "ARRAY['profile.json', 'bom.json', 'install-plan.json', 'evidence-plan.json', 'explanation.md', 'profile.sha256']";
    const each = names(six, /'([^']+)'/gu).map((name) => `(output_digests ->> '${name}') ~ '^sha256:[0-9a-f]{64}$'`).join(" AND ");
    expect(flat(read("compiler-jobs/004_compiler_jobs.sql"))).toContain(
      `output_digests jsonb NOT NULL CHECK (( jsonb_typeof(output_digests) = 'object' AND output_digests ?& ${six} AND output_digests - ${six} = '{}'::jsonb AND ${each} ) IS TRUE),`,
    );
  });

  it("lets no event carry a part of the compiler's fields", () => {
    const id = "'^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$'";
    const sql = flat(read("compiler-jobs/004_compiler_jobs.sql"));
    expect(sql).toContain(
      "event_inbox_compiler_envelope_closed CHECK (( (source_id IS NULL AND partition_key IS NULL AND subject_id IS NULL AND subject_sequence IS NULL AND original_envelope IS NULL) OR " +
      `(source_id ~ '^source\\.[a-z0-9.-]+$' AND partition_key ~ ${id} AND subject_id ~ ${id} AND subject_sequence > 0 AND jsonb_typeof(original_envelope) = 'object') ) IS TRUE);`,
    );
    expect(sql).toContain(
      "event_outbox_compiler_payload_closed CHECK (( (partition_key IS NULL AND subject_id IS NULL AND subject_sequence IS NULL AND payload IS NULL) OR " +
      `(partition_key ~ ${id} AND subject_id ~ ${id} AND subject_sequence > 0 AND jsonb_typeof(payload) = 'object') ) IS TRUE);`,
    );
  });

  it.each(present)("%s says for every optional column with a rule that it may be missing", (file) => {
    const tables = names(read(file), /CREATE TABLE control\.[a-z_]+ \(\n([\s\S]*?)\n\);/gu);
    const optional = tables.flatMap((table) => table.split("\n")).filter((line) => /^  [a-z_]+ [a-z]/u.test(line) && line.includes("CHECK (") && !/NOT NULL|PRIMARY KEY/u.test(line));
    expect(optional.filter((line) => !/^  ([a-z_]+) .*CHECK \(\1 IS NULL OR /u.test(line))).toEqual([]);
  });

  it("lets no list of texts hold an empty place", () => {
    const lists = names(all, /^  ([a-z_]+) text\[\]/gmu);
    expect(lists).toHaveLength(3);
    expect(lists.filter((list) => !all.includes(`CHECK (array_position(${list}, NULL) IS NULL)`))).toEqual([]);
  });

  it("lets no JSON list whose length a rule of a table checks hold a JSON null", () => {
    expect(names(all, /jsonb_array_length\(([a-z_]+)\)/gu)).toEqual(["eligible_reviewer_digests"]);
    expect(flat(read("profile-lock/005_profile_lock.sql"))).toContain(
      "eligible_reviewer_digests jsonb NOT NULL CHECK ( jsonb_typeof(eligible_reviewer_digests) = 'array' AND " +
      "jsonb_array_length(eligible_reviewer_digests) BETWEEN required_decisions AND 32 AND NOT eligible_reviewer_digests @> '[null]' ),",
    );
  });

  it("takes a source cursor of 1 to 256 characters of one closed set", () => {
    expect(read("harness-status/001_status_projection.sql")).toContain(
      "  source_cursor text NOT NULL CHECK (source_cursor ~ '^[A-Za-z0-9._:-]+$' AND char_length(source_cursor) <= 256),\n",
    );
  });

  it("fixes the search path of each function with its owner's rights: the system first, the temporary schema last", () => {
    const after = all.split(/\bSECURITY\s+DEFINER\b/iu).slice(1);
    expect(after).toHaveLength(1);
    expect(all.match(/search_path/giu)).toHaveLength(after.length);
    expect(after.filter((text) => !/^\nSET search_path = pg_catalog(?:, [a-z_]+)*, pg_temp\nAS \$\$\n/u.test(text))).toEqual([]);
  });

  it("asks for the lease's token and for its worker, both", () => {
    expect(flat(guard("compiler-jobs/004_compiler_jobs.sql", "guard_compilation_job_transition"))).toContain(
      "IF OLD.state = 'LEASED' AND NOT expired_reclaim AND NOT exhausted AND (submitted_token IS DISTINCT FROM OLD.lease_token::text OR " +
      "submitted_worker IS DISTINCT FROM OLD.lease_owner) THEN RAISE EXCEPTION 'LEASE_FENCE_REFUSED'; END IF;",
    );
  });

  it.each([
    ["compiler-jobs/004_compiler_jobs.sql", "compilation_job"],
    ["profile-lock/005_profile_lock.sql", "profile_approval"],
  ])("%s runs the guard of %s before every change of a row", (file, table) => {
    expect(flat(read(file))).toContain(
      `; CREATE TRIGGER ${table}_legal_transition BEFORE UPDATE ON control.${table} FOR EACH ROW EXECUTE FUNCTION control.guard_${table}_transition();`,
    );
  });

  it("takes the portfolio function from everybody", () => {
    expect(read("harness-status/001_status_projection.sql")).toContain(
      "\nREVOKE ALL ON FUNCTION control.read_authorized_organization_portfolio(text, text, boolean, uuid, uuid, integer, text, timestamptz, text) " +
      "FROM PUBLIC, control_runtime, control_compiler_worker, control_event_publisher;\n",
    );
  });

  it("returns no row of the portfolio unless the policy said yes, and never without a limit", () => {
    const body = read("harness-status/001_status_projection.sql").match(/FUNCTION control\.read_authorized_organization_portfolio\([\s\S]*?\n\$\$;/u)![0];
    const refusal = body.indexOf("IF p_policy_allowed IS NOT TRUE THEN\n    RETURN;");
    expect(refusal).toBeGreaterThan(0);
    expect(refusal).toBeLessThan(body.indexOf("RETURN QUERY"));
    expect(body).toContain("p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200");
  });
});
