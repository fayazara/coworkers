import { describe, expect, it } from "vitest"
import { embedFor } from "./embed"
import { showSurface, actionAt } from "./surface"

describe("embedFor", () => {
  it("plays YouTube links of every shape from the no-cookie player", () => {
    const watch = embedFor("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")
    expect(watch).toMatchObject({
      kind: "video",
      provider: "youtube",
      ratio: 16 / 9,
      poster: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    })
    expect(watch?.src).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1&start=90"
    )
    expect(embedFor("https://youtu.be/dQw4w9WgXcQ")?.src).toContain("/embed/dQw4w9WgXcQ")
    expect(embedFor("https://m.youtube.com/watch?v=dQw4w9WgXcQ")).not.toBeNull()
    const short = embedFor("https://youtube.com/shorts/dQw4w9WgXcQ")
    expect(short).toMatchObject({ ratio: 9 / 16 })
    // An explicit start wins over the link's own.
    expect(embedFor("https://youtu.be/dQw4w9WgXcQ?t=10", 42)?.src).toContain("start=42")
  })

  it("sizes music players for what they hold", () => {
    expect(embedFor("https://open.spotify.com/intl-de/track/4cOdK2wGLETKBW3PvgPWqT?si=abc")).toEqual({
      kind: "audio",
      provider: "spotify",
      src: "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT",
      height: 152,
      href: "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT",
    })
    expect(embedFor("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")).toMatchObject({ height: 352 })
    expect(embedFor("https://music.apple.com/us/album/abbey-road/1441164426?i=1441164430")).toMatchObject({
      provider: "apple-music",
      src: "https://embed.music.apple.com/us/album/abbey-road/1441164426?i=1441164430",
      height: 175,
    })
    expect(embedFor("https://soundcloud.com/artist/a-track")?.src).toContain(
      encodeURIComponent("https://soundcloud.com/artist/a-track")
    )
    expect(embedFor("https://vimeo.com/76979871")?.src).toBe("https://player.vimeo.com/video/76979871?dnt=1")
    expect(embedFor("https://www.loom.com/share/0123456789abcdef0123456789abcdef")?.src).toContain("/embed/")
  })

  it("never embeds anything it did not build", () => {
    for (const url of [
      "https://evil.example/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=<script>",
      "javascript:alert(1)",
      "https://open.spotify.com/track/short",
      "https://open.spotify.com/user/someone",
      "https://soundcloud.com/a/b\"onload=",
      "",
      42,
    ]) {
      expect(embedFor(url)).toBeNull()
    }
  })
})

describe("map", () => {
  const trip = {
    id: "lisbon",
    layout: [
      {
        type: "Map",
        id: "m",
        route: true,
        places: [
          { label: "Belém Tower", lat: 38.6916, lng: -9.216, button: "Book", action: { say: "Book Belém Tower" } },
          { label: "Nowhere", lat: 120, lng: 10 },
        ],
      },
      { type: "Embed", id: "e", url: "https://example.com/video" },
    ],
  }

  it("sends a place without coordinates back to the bot", () => {
    const out = showSurface(
      { layout: [{ type: "Map", places: [{ label: "Somewhere" }] }] },
      undefined,
      new Set(),
      1000
    )
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.problems.map((p) => p.path)).toContain("/layout/0/places/0/lat")
  })

  it("keeps places with coordinates, clamped, and finds their buttons", () => {
    const out = showSurface(trip, undefined, new Set(), 1000)
    if (!out.ok) throw new Error(JSON.stringify(out.problems))
    const places = out.surface.nodes.m!.props.places as { lat: number }[]
    expect(places.map((p) => p.lat)).toEqual([38.6916, 90])
    expect(actionAt(out.surface, "m#0")).toEqual({ label: "Book", action: { say: "Book Belém Tower" } })
    // A link it cannot play is shown as nothing, and the bot hears why.
    expect(out.warnings?.map((w) => w.path)).toContain("/nodes/e/url")
  })

  it("keeps up to two extra photos and drops the ones it cannot show", () => {
    const out = showSurface(
      {
        layout: [
          {
            type: "Map",
            id: "m",
            places: [
              {
                label: "Belém Tower",
                lat: 38.69,
                lng: -9.21,
                photos: ["https://example.com/a.jpg", "javascript:alert(1)", "https://example.com/b.jpg", "https://example.com/c.jpg"],
              },
            ],
          },
        ],
      },
      undefined,
      new Set(),
      1000
    )
    if (!out.ok) throw new Error(JSON.stringify(out.problems))
    const [place] = out.surface.nodes.m!.props.places as { photos: string[] }[]
    expect(place!.photos).toEqual(["https://example.com/a.jpg", "https://example.com/b.jpg"])
  })
})
