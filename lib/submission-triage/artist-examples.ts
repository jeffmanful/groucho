import type { Evidence } from "./artist-assessment"

const nia: Evidence = {
  id: "90002", version: 1, source: "host", observedAt: "2026-12-23T00:00:00Z",
  uses: ["display", "comparison"], link: "manual", publishedShows: 1,
  previousCount: 1, recentIds: ["90001"], workCount: 2, repeatedCount: 1,
  instagram: "match", tiktok: "missing", youtube: "directory_only",
}

export const artistExamples: [string, Evidence][] = [
  ["Nia · one new link", nia],
  ["All links seen before", { ...nia, repeatedCount: 2 }],
  ["Conflicting Instagram handles", { ...nia, instagram: "conflict" }],
  ["Automatic artist match", { ...nia, link: "automatic", previousCount: null, repeatedCount: null, publishedShows: null, recentIds: [] }],
  ["Missing listening link", { ...nia, workCount: 0, repeatedCount: 0 }],
  ["No directory match", { ...nia, link: "unlinked", previousCount: null, repeatedCount: null, publishedShows: null, recentIds: [] }],
]
