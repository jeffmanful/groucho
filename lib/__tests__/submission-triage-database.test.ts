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

describe("persistent project submission index", () => {
  const command = <T = Record<string, unknown>>(op: string, arg: unknown = {}) =>
    scalar<T>("select submission_index_command($1,$2,$3,$4::jsonb) as value", [org, project, op, JSON.stringify(arg)])
  const sync = (rows: unknown[]) => command("sync", { rows })
  const lookup = () => command<{state: string; total: number; groups: {dismissed: boolean}[]}>("lookup", { ids: ["1"] })
  const row = { id: "1", version: 1, status: "active", snapshot: { token: "one" } }
  const group = { fingerprint: "fp", revision: "rev", category: "group", confidence: "high",
    members: ["1", "501"], evidence: ["shared_strong_id"] }
  const publish = async (groups: unknown[]) => {
    const { lease } = await command("claim")
    expect(await command("publish", { lease, groups })).toEqual({})
  }
  beforeEach(async () => {
    await db.exec("truncate submission_index_jobs cascade;")
    await db.query("insert into submission_triage_configs(organisation_id,project_id,status) values ($1,$2,'ready')", [org,project])
  })

  it("accepts replays, rejects partial conflicts, fences workers and erases review evidence", async () => {
    expect(await sync([row])).toMatchObject({ changed: true })
    expect(await sync([row])).toMatchObject({ changed: false })
    const old = await command("claim")
    expect(await command("claim")).toBeNull()
    expect(await sync([{...row, id:"501"}, {...row, snapshot:{ token:"conflict" }}])).toEqual({error:"conflict"})
    expect((await lookup()).total).toBe(1)
    await sync([{ ...row, id: "501" }])
    expect(await command("publish", { ...old, groups: [] })).toEqual({error:"conflict"})
    await publish([group])
    expect((await lookup()).groups[0].dismissed).toBe(false)
    const overview = (owner = org) => scalar("select submission_group_overview($1,$2,'group',1) as value", [owner,project])
    expect(await overview()).toMatchObject({total:1,affected:2,counts:{group:1},rows:[{members:["1","501"]}]})
    expect(await overview(crypto.randomUUID())).toBeNull()
    const review = { ...group, actor:"curator", reviewId:crypto.randomUUID(), dismissed:true }
    expect(await command("review",review)).toEqual({})
    expect(await command("review",review)).toEqual({})
    expect(await overview()).toMatchObject({total:0,rows:[]})
    expect(await command("review",{...review,dismissed:false})).toEqual({error:"conflict"})
    await sync([{...row,id:"777"}])
    expect((await lookup()).groups).toEqual([])
    await publish([group])
    expect((await lookup()).groups[0].dismissed).toBe(true)
    await sync([{...row,version:2,snapshot:{token:"new"}}])
    await publish([{...group,revision:"new"}])
    expect((await lookup()).groups[0].dismissed).toBe(false)
    expect(await command("review",{...review,reviewId:crypto.randomUUID()})).toEqual({error:"conflict"})
    await sync([{id:"1",version:3,status:"archived"}])
    await publish([])
    expect((await lookup()).total).toBe(2)
    expect(await sync([row])).toEqual({error:"conflict"})
    await sync([{...row,version:4}])
    await publish([group])
    await sync([{id:"1",version:5,status:"deleted"}])
    expect(await sync([{...row,version:6}])).toEqual({error:"erased"})
    expect(await scalar("select count(*)::int as value from submission_index_reviews")).toBe(0)
    expect(await scalar("select count(*)::int as value from submission_index_groups")).toBe(0)
    expect(await scalar("select snapshot as value from submission_index_rows where external_id='1'")).toBeNull()
  })

  it("computes earlier work only for a confirmed artist and forgets archived history", async () => {
    const key = "a".repeat(64)
    const evidence = (organisation = org) => scalar<{items: Record<string, unknown>[]}>(
      "select submission_artist_evidence($1,$2,$3) as value",
      [organisation,project,JSON.stringify({ids:["1","2","3"]})])
    const entry = (id:string, linked=true) => ({
      id, version:1, status:"active", snapshot:{
        created_at:"2026-11-0"+id+"T10:00:00Z", tracks:id==="1"?["one"]:["two","one","one"],
        artist:{key:linked?key:null,link:linked?"manual":"automatic",publishedShows:linked?2:null,
          instagram:"conflict",youtube:"missing",tiktok:"missing"},
      },
    })
    const summary = (bucket = "all", tenant = org, page = 1) =>
      scalar<{state:string,items:{id:string}[]}>("select submission_artist_overview($1,$2,$3,$4) as value",
        [tenant,project,bucket,page])
    await sync([entry("1"),entry("2"),entry("3",false)])
    expect((await summary()).state).toBe("pending")
    expect((await evidence()).items).toHaveLength(0)
    await publish([])
    expect(await summary()).toMatchObject({ state:"ready", active:3,
      counts:{all:3, profiles:3, returning:1, missing:0}, items:[{id:"3"},{id:"2"},{id:"1"}] })
    expect((await summary("returning")).items.map(r=>r.id)).toEqual(["2"])
    expect((await summary("all",org,2)).items).toEqual([])
    expect(await summary("all",crypto.randomUUID())).toEqual({state:"unavailable"})
    expect(JSON.stringify(await summary())).not.toContain(key)
    const {items} = await evidence()
    expect(items[0]).toMatchObject({previousCount:0,repeatedCount:0,recentIds:[]})
    expect(items[1]).toMatchObject({previousCount:1,repeatedCount:1,workCount:2,recentIds:["1"],
      publishedShows:2,observedAt:expect.any(String),uses:["display","comparison"]})
    expect(items[2]).toMatchObject({previousCount:null,repeatedCount:null,publishedShows:null})
    expect(JSON.stringify(items)).not.toContain(key)
    expect((await evidence(crypto.randomUUID())).items).toEqual([])
    await sync([{id:"1",version:2,status:"archived"}])
    await publish([])
    expect((await summary("returning")).items).toEqual([])
    const refreshed = await evidence()
    expect(refreshed.items).toHaveLength(2)
    expect(refreshed.items[0]).toMatchObject({id:"2",previousCount:0,recentIds:[],repeatedCount:0})
    await db.exec("set role authenticated")
    await expect(summary()).rejects.toThrow()
    await expect(evidence()).rejects.toThrow()
    await db.exec("reset role")
  })

  it("rejects browser roles, reclaims expired leases and discards stale config results", async () => {
    await db.exec("set role authenticated")
    await expect(command("lookup", {ids:[]})).rejects.toThrow()
    await db.exec("reset role")
    await sync([row])
    const first = await command("claim")
    await db.exec("update submission_index_jobs set retry_at=now()-interval '1 second'")
    const next = await command("claim")
    expect(next.lease).not.toEqual(first.lease)
    await db.exec("update submission_triage_configs set revision=revision+1")
    expect(await command("publish", {...next,groups:[]})).toEqual({error:"conflict"})
    expect((await lookup()).state).toBe("pending")
  })
})

it("allows only service-side append and read access to assessment revisions", async () => {
  const insert = "insert into submission_artist_profiles(project_id,organisation_id,revision,profile,published_by) values($1,$2,1,'{}','test')"
  try {
    await db.exec("set role service_role")
    await db.query(insert, [project, org])
    await expect(db.query(insert, [project, org])).rejects.toThrow(/duplicate key/)
    await expect(db.exec("update submission_artist_profiles set revision=2")).rejects.toThrow(/permission denied/)
    await db.exec("reset role; set role authenticated")
    await expect(db.exec("select * from submission_artist_profiles")).rejects.toThrow(/permission denied/)
  } finally { await db.exec("reset role") }
})

it("issues one scoped test wave atomically and never recreates revoked links",async()=>{
  const id = crypto.randomUUID()
  const settings = {archived:false,application_invitation_required:true,conversation_engine:"colors_forum",
    decision_policy:{automatic_acceptance_enabled:false,automatic_decline_enabled:false}}
  await db.query("insert into projects(id,organisation_id,name,slug,settings) values($1,$2,'Wave test',$1::uuid::text,$3)",[id,org,JSON.stringify(settings)])
  const item = { email:"ada@example.invalid",audience:"community",token_hash:"a".repeat(64),expires_at:"2099-01-01" }
  const artist = { ...item,email:"nia@example.invalid",audience:"artist",token_hash:"b".repeat(64) }
  const issue = (rows = [item,artist], fingerprint="c", tenant=org) =>
    scalar("select issue_forum_wave($1,$2,'pilot',$3,$4,null,null) as value",[tenant,id,fingerprint.repeat(64),JSON.stringify(rows)])
  try {
    await db.exec("set role authenticated")
    await expect(issue()).rejects.toThrow()
    await db.exec("reset role; set role service_role")
    expect(await issue(undefined,"c",crypto.randomUUID())).toBe("closed")
    await expect(issue([item,{...artist,email:item.email}])).rejects.toThrow()
    expect(await issue()).toBe("issued")
    await db.query("update application_invitations set revoked_at=now() where project_id=$1",[id])
    expect(await issue()).toBe("replay")
    expect(await issue(undefined,"d")).toBe("conflict")
    expect(await scalar("select count(*)::int as value from application_invitations where project_id=$1 and revoked_at is not null",[id])).toBe(2)
  } finally { await db.exec("reset role") }
})
