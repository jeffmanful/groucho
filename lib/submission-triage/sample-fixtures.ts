export const COLORS_SAMPLE_CONTEXT =
  "Music artist submission queue for COLORS. Returning artists submitting brand new unreleased tracks should be grouped for context rather than treated as collisions. Duplicate submissions of the same track by the same artist are collisions. Artist representatives or managers may legitimately submit multiple distinct artists. Rapid bursts of identical or repetitive submissions indicate spam."

export const COLORS_SAMPLE_SUBMISSIONS: Array<Record<string, unknown>> = [
  {
    externalId: "sub-101",
    submittedAt: "2026-12-01T10:00:00Z",
    status: "active",
    submitterEmail: "didib.mgmt@example.test",
    subject: {
      name: "Didi B",
      hostArtistId: "artist-didi-b",
      profiles: [
        { platform: "instagram", url: "https://www.instagram.com/didib/" },
      ],
    },
    works: [
      { title: "Mojo", url: "https://soundcloud.com/didib/mojo" },
    ],
    pitch: "Abidjan rapper presenting live studio track Mojo.",
  },
  {
    externalId: "sub-102",
    submittedAt: "2026-12-02T14:20:00Z",
    status: "active",
    submitterEmail: "didib.mgmt@example.test",
    subject: {
      name: "Didi B",
      hostArtistId: "artist-didi-b",
      profiles: [
        { platform: "instagram", url: "https://instagram.com/didib?igsh=abc123" },
      ],
    },
    works: [
      { title: "Mojo (Official Audio)", url: "https://soundcloud.com/didib/mojo?utm_source=ig" },
    ],
    pitch: "Re-sending Mojo in case the previous link expired.",
  },
  {
    externalId: "sub-103",
    submittedAt: "2026-12-01T09:00:00Z",
    status: "archived",
    submitterEmail: "amara.sound@example.test",
    subject: {
      name: "Amara K",
      hostArtistId: "artist-amara-k",
      profiles: [
        { platform: "instagram", url: "https://www.instagram.com/amarakmusic/" },
      ],
    },
    works: [
      { title: "Blue Hour", url: "https://youtu.be/bluehour01" },
    ],
    pitch: "Archived spring submission with Blue Hour.",
  },
  {
    externalId: "sub-104",
    submittedAt: "2026-12-05T11:30:00Z",
    status: "active",
    submitterEmail: "amara.sound@example.test",
    subject: {
      name: "Amara K",
      hostArtistId: "artist-amara-k",
      profiles: [
        { platform: "instagram", url: "https://www.instagram.com/amarakmusic/" },
      ],
    },
    works: [
      { title: "Glass Rain", url: "https://www.youtube.com/watch?v=glassrain02&si=track" },
    ],
    pitch: "New unreleased single Glass Rain ahead of winter tour.",
  },
  {
    externalId: "sub-105",
    submittedAt: "2026-12-06T16:00:00Z",
    status: "active",
    submitterEmail: "promo-blast@example.test",
    subject: {
      name: "DJ Blitz",
      profiles: [{ platform: "instagram", url: "https://instagram.com/djblitz99" }],
    },
    works: [{ title: "Hype Mix", url: "https://soundcloud.com/djblitz99/hype" }],
    pitch: "URGENT BOOKING CHECK OUT THIS HOT NEW TRACK RIGHT NOW PLEASE LISTEN.",
  },
  {
    externalId: "sub-106",
    submittedAt: "2026-12-06T16:02:00Z",
    status: "active",
    submitterEmail: "promo-blast@example.test",
    subject: {
      name: "DJ Blitz",
      profiles: [{ platform: "instagram", url: "https://instagram.com/djblitz99" }],
    },
    works: [{ title: "Hype Mix", url: "https://soundcloud.com/djblitz99/hype" }],
    pitch: "URGENT BOOKING CHECK OUT THIS HOT NEW TRACK RIGHT NOW PLEASE LISTEN.",
  },
  {
    externalId: "sub-107",
    submittedAt: "2026-12-06T16:04:00Z",
    status: "active",
    submitterEmail: "promo-blast@example.test",
    subject: {
      name: "DJ Blitz",
      profiles: [{ platform: "instagram", url: "https://instagram.com/djblitz99" }],
    },
    works: [{ title: "Hype Mix", url: "https://soundcloud.com/djblitz99/hype" }],
    pitch: "URGENT BOOKING CHECK OUT THIS HOT NEW TRACK RIGHT NOW PLEASE LISTEN.",
  },
  {
    externalId: "sub-108",
    submittedAt: "2026-12-06T16:06:00Z",
    status: "active",
    submitterEmail: "promo-blast@example.test",
    subject: {
      name: "DJ Blitz",
      profiles: [{ platform: "instagram", url: "https://instagram.com/djblitz99" }],
    },
    works: [{ title: "Hype Mix", url: "https://soundcloud.com/djblitz99/hype" }],
    pitch: "URGENT BOOKING CHECK OUT THIS HOT NEW TRACK RIGHT NOW PLEASE LISTEN.",
  },
  {
    externalId: "sub-109",
    submittedAt: "2026-12-03T12:00:00Z",
    status: "active",
    submitterEmail: "nova.uk@example.test",
    subject: {
      name: "Nova",
      profiles: [{ platform: "instagram", url: "https://instagram.com/novalondon" }],
    },
    works: [{ title: "Thames Mist", url: "https://soundcloud.com/novalondon/thames-mist" }],
    pitch: "London neo-soul vocalist.",
  },
  {
    externalId: "sub-110",
    submittedAt: "2026-12-04T15:00:00Z",
    status: "active",
    submitterEmail: "nova.la@example.test",
    subject: {
      name: "Nova",
      profiles: [{ platform: "instagram", url: "https://instagram.com/novala_official" }],
    },
    works: [{ title: "Pacific Dusk", url: "https://soundcloud.com/novala/pacific-dusk" }],
    pitch: "Los Angeles synth-pop producer.",
  },
  {
    externalId: "sub-111",
    submittedAt: "2026-12-07T09:10:00Z",
    status: "active",
    submitterEmail: "roster@indie-rep.example.test",
    subject: {
      name: "Kofi Mensah",
      hostArtistId: "artist-kofi",
      profiles: [{ platform: "instagram", url: "https://instagram.com/kofimensah" }],
    },
    works: [{ title: "Accra Dawn", url: "https://soundcloud.com/kofi/accra-dawn" }],
    pitch: "Submitted by roster management.",
  },
  {
    externalId: "sub-112",
    submittedAt: "2026-12-07T09:40:00Z",
    status: "active",
    submitterEmail: "roster@indie-rep.example.test",
    subject: {
      name: "Soraia",
      hostArtistId: "artist-soraia",
      profiles: [{ platform: "instagram", url: "https://instagram.com/soraiamusic" }],
    },
    works: [{ title: "Lisbon Echo", url: "https://soundcloud.com/soraia/lisbon-echo" }],
    pitch: "Submitted by roster management.",
  },
]
