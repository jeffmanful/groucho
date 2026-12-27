import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { POST } from "@/app/api/admin/organisations/[orgId]/projects/[projectId]/application-invitations/waves/route"
import { invitationHash } from "@/lib/application-invitations"

const mocks = vi.hoisted(() => ({ rpc:vi.fn(), route:vi.fn() }))
vi.mock("@/lib/admin-project-route",()=>({projectRoute:mocks.route}))
vi.mock("@/lib/platform-admin-access",()=>({isSameOriginMutation:()=>true}))
vi.mock("@/lib/supabase",()=>({supabase:{rpc:mocks.rpc}}))

const params = Promise.resolve({orgId:"org",projectId:"project"})
const recipients = [{email:"ada@example.invalid",audience:"community"},{email:"nia@example.invalid",audience:"artist"}]
const call = (body:object) => POST(new Request("https://admin.example.invalid",{method:"POST",body:JSON.stringify(body)}),{params})
beforeEach(async()=>{
  mocks.route.mockResolvedValue({ok:true,value:{...await params,actor:{kind:"member",userId:"admin",email:null}}})
  vi.stubEnv("FORUM_TEST_ORIGIN","https://test.example.invalid")
  vi.stubEnv("FORUM_TEST_PROJECT_ID","project")
  vi.stubEnv("FORUM_TEST_RECIPIENTS",recipients.map(r=>r.email).join(","))
})
afterEach(()=>vi.unstubAllEnvs())

it("restricts staging issuance to authorised project admins and the explicit test roster",async()=>{
  const body = {wave:"test",recipients}
  mocks.route.mockResolvedValueOnce({ok:false,response:new Response(null,{status:403})})
  expect((await call(body)).status).toBe(403)
  expect(mocks.route).toHaveBeenCalledWith(params,"admin")
  expect((await call({...body,snapshot:"stale"})).status).toBe(409)
  expect((await call({...body,recipients:[{email:"other@example.invalid",audience:"community"}]})).status).toBe(400)
  vi.stubEnv("FORUM_TEST_PROJECT_ID","another-project")
  expect((await call(body)).status).toBe(403)
  expect(mocks.rpc).not.toHaveBeenCalled()
})

it("previews before issuing, stores only hashes and never returns links on replay",async()=>{
  const body = {wave:"test",recipients:[...recipients,recipients[1]]}
  const {snapshot,counts} = await (await call(body)).json()
  expect(counts).toMatchObject({eligible:2,duplicate:1})
  expect(mocks.rpc).not.toHaveBeenCalled()
  mocks.rpc.mockResolvedValueOnce({data:"issued"}).mockResolvedValueOnce({data:"replay"})
  const response = await call({...body,snapshot})
  expect(response.headers.get("cache-control")).toContain("no-store")
  const {links} = await response.json()
  expect(links).toHaveLength(2)
  const rows = mocks.rpc.mock.calls[0][1].p_rows
  expect(JSON.stringify(rows)).not.toContain("gai_")
  for (const link of links) {
    const url = new URL(link.url)
    expect(url.origin+url.pathname).toBe("https://test.example.invalid/apply")
    expect(rows).toContainEqual(expect.objectContaining({email:link.email,token_hash:invitationHash(url.hash.slice(8))}))
  }
  expect(await (await call({...body,snapshot})).json()).toMatchObject({mode:"replay",links:[]})
})
