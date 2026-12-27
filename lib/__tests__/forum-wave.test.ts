import { describe, expect, it, vi } from "vitest"
import { planWave, readAudience, snapshotId } from "../forum-wave"
import { Rehearsal } from "../../scripts/forum-pilot/rehearsal"

describe("Forum invitation rehearsal", () => {
  it("excludes conflicting, ineligible and explicitly excluded addresses before deduplication", () => {
    const row = {email:"ada@example.invalid",audience:"community" as const,eligible:true}
    const plan = planWave([row,{...row,eligible:false},
      {...row,email:"bob@example.invalid"},{...row,email:"BOB@example.invalid",audience:"artist"},
      {...row,email:"skip@example.invalid"},{...row,email:""}],[" SKIP@example.invalid "])
    expect(plan.counts).toEqual({source:6,eligible:0,excluded:5,invalid:1,duplicate:0})
  })
  it("reads all pages with GET only, failing closed on unknown consent",async()=>{
    const profile = (email:string, suppression:unknown[] = []) => ({attributes:{email,subscriptions:{
      email:{marketing:{consent:"SUBSCRIBED",can_receive_email_marketing:true,suppression}}}}})
    const request = vi.fn().mockResolvedValueOnce(Response.json({data:[profile("ada@example.invalid")],links:{next:"?cursor=2"}}))
      .mockResolvedValueOnce(Response.json({data:[profile("nia@example.invalid",[{}]),{attributes:{email:"sam@example.invalid"}}],links:{next:null}}))
    const rows = await readAudience("segments","test","artist","test-key",request)
    expect(planWave(rows).counts).toMatchObject({source:3,eligible:1,excluded:2})
    expect(request).toHaveBeenCalledTimes(2)
    for (const [url,init] of request.mock.calls) {
      expect(url.origin).toBe("https://a.klaviyo.com")
      expect(init).toMatchObject({method:"GET",redirect:"error"})
    }
  })
  it.each(["https://other.invalid/profiles","/api/lists/other/profiles"])("refuses unexpected pagination %s",async next=>{
    const request = vi.fn().mockResolvedValue(Response.json({data:[],links:{next}}))
    await expect(readAudience("lists","test","community","test-key",request)).rejects.toThrow()
    expect(request).toHaveBeenCalledOnce()
  })
  it("replays without regenerating links, preserves recipient bindings and invalidates old links",()=>{
    const wave = new Rehearsal()
    wave.issue()
    const [ada,nia] = [...wave.entries.values()]
    expect(wave.plan.counts).toEqual({source:5,invalid:1,excluded:1,duplicate:1,eligible:2})
    const recipients = wave.plan.recipients
    expect(snapshotId("source","wave",recipients)).toBe(snapshotId("source","wave",[...recipients].reverse()))
    expect(ada.token).not.toBe(nia.token)
    expect(ada.sessionId).not.toBe(nia.sessionId)
    const details = {city:"Berlin",age:23}
    const applicant = {email:ada.email,name:"Ada",details}
    const start = {applicant,invitationToken:ada.token}
    expect(wave.session(nia.sessionId,"start",start)).toBeNull()
    expect(wave.session(ada.sessionId,"start",{...start,applicant:{...applicant,email:nia.email}})).toBeNull()
    expect(wave.session(nia.sessionId,"start",{invitationToken:nia.token,applicant:{...applicant,email:nia.email}})).toBeNull()
    expect(wave.session(ada.sessionId,"start",start)?.status).toBe("active")
    wave.issue()
    expect(wave.resolve(ada.token)?.sessionId).toBe(ada.sessionId)
    wave.change(ada.id,"revoke")
    wave.issue()
    expect(wave.resolve(ada.token)).toBeUndefined()
    expect(wave.session(ada.sessionId,"messages",{})).toBeNull()
    wave.change(nia.id,"expire")
    expect(wave.resolve(nia.token)).toBeUndefined()
    wave.change(nia.id,"replace")
    expect(wave.resolve(nia.token)).toBeUndefined()
    expect(wave.entries.get(nia.email)?.sessionId).not.toBe(nia.sessionId)
  })
})
