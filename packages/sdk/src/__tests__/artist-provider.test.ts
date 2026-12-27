import { expect, it, vi } from "vitest"
import { createYouTubeProvider } from "../artist-provider.js"

const input = { artistKey:"a",channel:"@artist" }
const options = { project:"one", apiKey:"fixture", enabled:true, reserve: async () => true }
it("reuses only a fresh result for the same artist and channel, preserving hidden statistics", async () => {
  const request = vi.fn(async () => Response.json({items:[{id:"UC"+"1".repeat(22),snippet:{title:"Test"},
    statistics:{subscriberCount:"100",hiddenSubscriberCount:true,videoCount:"0"}}]}))
  const provider = createYouTubeProvider({...options,fetch:request})
  const [a,b] = await Promise.all([provider.check(input),provider.check(input)])
  expect(a).toEqual(b)
  expect(a).toMatchObject({state:"available",subscribers:null,videos:0,use:"display"})
  expect(request).toHaveBeenCalledTimes(1)
  await provider.check({...input,artistKey:"b"})
  expect(request).toHaveBeenCalledTimes(2)
  provider.revoke()
  expect(await provider.check(input)).toMatchObject({reason:"disabled"})
})
it("fails closed for unsafe URLs, exhausted budgets, and repeated provider errors", async () => {
  const request = vi.fn(async () => new Response(null,{status:503}))
  const provider = createYouTubeProvider({...options,fetch:request})
  expect(await provider.check({...input,channel:"https://example.test"})).toMatchObject({reason:"invalid"})
  expect(await createYouTubeProvider({...options,reserve:async()=>false,fetch:request}).check(input)).toMatchObject({reason:"quota"})
  expect(request).not.toHaveBeenCalled()
  expect(await provider.check(input)).toMatchObject({reason:"unavailable"})
  expect(request).toHaveBeenCalledTimes(2)
})
