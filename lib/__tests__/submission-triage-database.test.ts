import { PGlite } from "@electric-sql/pglite"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

let db: PGlite
let org: string
let project: string

async function scalar<T>(sql: string, args: unknown[] = []): Promise<T> {
  const { rows } = await db.query<{ value: T }>(sql, args)
  return rows[0].value
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION extensions.digest(text,text) RETURNS bytea LANGUAGE sql AS 'SELECT sha256(convert_to($1, ''UTF8''))';
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid';
    CREATE SCHEMA cron; CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS 'SELECT 1::bigint';
    CREATE PUBLICATION supabase_realtime;`)
  const directory = path.resolve("supabase/migrations")
  for (const file of (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = (await readFile(path.join(directory, file), "utf8")).replace(
      /CREATE EXTENSION IF NOT EXISTS (pgcrypto|pg_cron);/gi,
      "",
    )
    try {
      await db.exec(sql)
    } catch (error) {
      throw new Error(
        `Migration ${file}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  org = await scalar("SELECT id AS value FROM organisations WHERE slug='dev'")
  project = await scalar("SELECT id AS value FROM projects WHERE organisation_id=$1 LIMIT 1", [org])
}, 30_000)

beforeEach(async () => {
  await db.exec(
    `RESET ROLE; TRUNCATE submission_triage_configs, submission_triage_dismissals, submission_triage_runs, submission_triage_actions CASCADE;`,
  )
})

afterAll(async () => {
  await db?.close()
})

describe("submission triage database migration", () => {
  it("allows submissions scope on api_keys and rejects multi-scope or unknown scopes", async () => {
    const id = await scalar<string>(
      `INSERT INTO public.api_keys(organisation_id, project_id, key_hash, key_prefix, scopes)
       VALUES($1, $2, 'hash_sub_1', 'gk_test_', ARRAY['submissions']::text[]) RETURNING id AS value`,
      [org, project],
    )
    expect(id).toBeTruthy()

    await expect(
      db.query(
        `INSERT INTO public.api_keys(organisation_id, project_id, key_hash, key_prefix, scopes)
         VALUES($1, $2, 'hash_multi', 'gk_test_', ARRAY['submissions', 'applications']::text[])`,
        [org, project],
      ),
    ).rejects.toThrow()

    await expect(
      db.query(
        `INSERT INTO public.api_keys(organisation_id, project_id, key_hash, key_prefix, scopes)
         VALUES($1, $2, 'hash_bad', 'gk_test_', ARRAY['admin']::text[])`,
        [org, project],
      ),
    ).rejects.toThrow()
  })

  it("enforces uniqueness, category checks, and service-only access on triage tables", async () => {
    await db.query(
      `INSERT INTO public.submission_triage_configs(organisation_id, project_id, status, project_context)
       VALUES($1, $2, 'ready', 'COLORS test')`,
      [org, project],
    )

    await expect(
      db.query(
        `INSERT INTO public.submission_triage_dismissals(organisation_id, project_id, fingerprint, category, submission_ids)
         VALUES($1, $2, 'fp-1', 'invalid_category', ARRAY['s1'])`,
        [org, project],
      ),
    ).rejects.toThrow()

    await db.query(
      `INSERT INTO public.submission_triage_dismissals(organisation_id, project_id, fingerprint, category, submission_ids)
       VALUES($1, $2, 'fp-1', 'collision', ARRAY['s1', 's2'])`,
      [org, project],
    )

    await expect(
      db.query(
        `INSERT INTO public.submission_triage_dismissals(organisation_id, project_id, fingerprint, category, submission_ids)
         VALUES($1, $2, 'fp-1', 'collision', ARRAY['s1', 's2'])`,
        [org, project],
      ),
    ).rejects.toThrow()

    await db.exec("SET ROLE anon")
    await expect(db.query("SELECT * FROM public.submission_triage_configs")).rejects.toThrow()
    await expect(db.query("SELECT * FROM public.submission_triage_dismissals")).rejects.toThrow()
    await expect(db.query("SELECT * FROM public.submission_triage_runs")).rejects.toThrow()

    await db.exec("RESET ROLE; SET ROLE authenticated")
    await expect(db.query("SELECT * FROM public.submission_triage_configs")).rejects.toThrow()

    await db.exec("RESET ROLE; SET ROLE service_role")
    const { rows } = await db.query("SELECT status FROM public.submission_triage_configs")
    expect(rows).toHaveLength(1)
  })

  it("enforces squash/flag/note constraints and service-only access on submission_triage_actions", async () => {
    await db.query(
      `INSERT INTO public.submission_triage_actions(organisation_id, project_id, action_type, primary_submission_id, target_submission_ids, flag, note)
       VALUES($1, $2, 'squash', 'sub-1', ARRAY['sub-1', 'sub-2', 'sub-3'], 'spam', 'Spammed artist')`,
      [org, project],
    )

    // Invalid squash: primary not in target_submission_ids
    await expect(
      db.query(
        `INSERT INTO public.submission_triage_actions(organisation_id, project_id, action_type, primary_submission_id, target_submission_ids)
         VALUES($1, $2, 'squash', 'sub-9', ARRAY['sub-1', 'sub-2'])`,
        [org, project],
      ),
    ).rejects.toThrow()

    // Invalid flag action without flag
    await expect(
      db.query(
        `INSERT INTO public.submission_triage_actions(organisation_id, project_id, action_type, target_submission_ids)
         VALUES($1, $2, 'flag', ARRAY['sub-1'])`,
        [org, project],
      ),
    ).rejects.toThrow()

    // Invalid note action with blank note
    await expect(
      db.query(
        `INSERT INTO public.submission_triage_actions(organisation_id, project_id, action_type, target_submission_ids, note)
         VALUES($1, $2, 'note', ARRAY['sub-1'], '   ')`,
        [org, project],
      ),
    ).rejects.toThrow()

    await db.exec("SET ROLE anon")
    await expect(db.query("SELECT * FROM public.submission_triage_actions")).rejects.toThrow()
    await db.exec("RESET ROLE; SET ROLE authenticated")
    await expect(db.query("SELECT * FROM public.submission_triage_actions")).rejects.toThrow()
    await db.exec("RESET ROLE; SET ROLE service_role")
    const { rows } = await db.query("SELECT action_type FROM public.submission_triage_actions")
    expect(rows).toHaveLength(1)
  })
})
