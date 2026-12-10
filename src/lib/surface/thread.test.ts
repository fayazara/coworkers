import type { UIMessage } from "ai"
import { describe, expect, it } from "vitest"
import { draftSurface, latestSurfaces } from "./thread"
import type { Surface, SurfaceToolOutput } from "./types"

function surface(id: string, version: number, title = `${id} v${version}`): Surface {
  return { id, title, root: [], nodes: {}, data: {}, version, status: "open", updatedAt: version }
}

type Part = {
  type: string
  toolCallId?: string
  state?: string
  output?: unknown
}

const ok = (s: Surface): SurfaceToolOutput => ({ ok: true, surface: s })
const show = (call: string, s: Surface): Part => ({
  type: "tool-show_surface",
  toolCallId: call,
  state: "output-available",
  output: ok(s),
})
const update = (call: string, s: Surface): Part => ({
  type: "tool-update_surface",
  toolCallId: call,
  state: "output-available",
  output: ok(s),
})

let n = 0
function msg(role: "assistant" | "user", ...parts: Part[]): UIMessage {
  return { id: `m${n++}`, role, parts } as unknown as UIMessage
}

const summary = (map: ReturnType<typeof latestSurfaces>) =>
  Object.fromEntries([...map].map(([id, e]) => [id, { v: e.surface.version, at: e.anchor }]))

describe("latestSurfaces", () => {
  it("is empty without surfaces", () => {
    expect(latestSurfaces([]).size).toBe(0)
    expect(latestSurfaces([msg("assistant", { type: "text" })]).size).toBe(0)
  })

  it("draws the newest copy where the surface was shown", () => {
    const map = latestSurfaces([
      msg("assistant", show("c1", surface("a", 1))),
      msg("assistant", update("c2", surface("a", 2)), update("c3", surface("a", 3))),
    ])
    expect(summary(map)).toEqual({ a: { v: 3, at: "c1" } })
    expect(map.get("a")!.surface.title).toBe("a v3")
  })

  it("draws at the newest update when the show is not loaded", () => {
    const map = latestSurfaces([
      msg("assistant", update("u1", surface("a", 4))),
      msg("assistant", update("u2", surface("a", 5))),
    ])
    expect(summary(map)).toEqual({ a: { v: 5, at: "u2" } })
  })

  it("moves to where it was last shown", () => {
    const map = latestSurfaces([
      msg("assistant", show("c1", surface("a", 1))),
      msg("assistant", show("c2", surface("a", 2))),
    ])
    expect(summary(map)).toEqual({ a: { v: 2, at: "c2" } })
  })

  it("keeps the highest version even when an older copy comes later", () => {
    const map = latestSurfaces([
      msg("assistant", update("u1", surface("a", 7))),
      msg("assistant", update("u2", surface("a", 3))),
    ])
    expect(map.get("a")!.surface.version).toBe(7)
  })

  it("lets a later copy of the same version win", () => {
    const map = latestSurfaces([
      msg("assistant", show("c1", surface("a", 1, "first"))),
      msg("assistant", update("u1", surface("a", 1, "second"))),
    ])
    expect(map.get("a")!.surface.title).toBe("second")
  })

  it("tracks several surfaces independently", () => {
    const map = latestSurfaces([
      msg("assistant", show("c1", surface("a", 1)), show("c2", surface("b", 1))),
      msg("assistant", update("c3", surface("b", 2))),
    ])
    expect(summary(map)).toEqual({ a: { v: 1, at: "c1" }, b: { v: 2, at: "c2" } })
  })

  it.each([
    ["user messages", msg("user", show("c9", surface("a", 9)))],
    ["calls still streaming", msg("assistant", { ...show("c9", surface("a", 9)), state: "input-available" })],
    ["errored calls", msg("assistant", { ...show("c9", surface("a", 9)), state: "output-error" })],
    ["rejected writes", msg("assistant", { ...show("c9", surface("a", 9)), output: { ok: false, error: "bad", problems: [] } })],
    ["calls without an id", msg("assistant", { ...show("c9", surface("a", 9)), toolCallId: undefined })],
    ["missing output", msg("assistant", { ...show("c9", surface("a", 9)), output: undefined })],
    ["other tools", msg("assistant", { ...show("c9", surface("a", 9)), type: "tool-web_search" })],
  ])("ignores %s", (_name, extra) => {
    const map = latestSurfaces([msg("assistant", show("c1", surface("a", 1))), extra])
    expect(summary(map)).toEqual({ a: { v: 1, at: "c1" } })
  })
})

describe("draftSurface", () => {
  it("draws a call still streaming in as far as it has got", () => {
    const s = draftSurface({
      id: "trip",
      title: "  Lisbon  ",
      layout: [{ type: "Text", text: "Day one" }, { type: "Li" }],
      data: { a: 1 },
    })
    expect(s).toEqual({
      id: "trip",
      title: "Lisbon",
      root: ["n0"],
      nodes: { n0: { id: "n0", type: "Text", props: { text: "Day one" } } },
      data: { a: 1 },
      version: 0,
      status: "open",
      updatedAt: 0,
    })
  })

  it("falls back to an empty draft for anything not yet usable", () => {
    const s = draftSurface({ id: 5, title: "", layout: "[", data: [] })
    expect(s).toEqual({
      id: "draft",
      root: [],
      nodes: {},
      data: {},
      version: 0,
      status: "open",
      updatedAt: 0,
    })
    expect(s).not.toHaveProperty("title")
  })

  it("works with nothing at all", () => {
    expect(draftSurface({})).toMatchObject({ id: "draft", root: [], data: {} })
  })

  it("caps the title", () => {
    expect(draftSurface({ title: "x".repeat(200) }).title).toHaveLength(80)
  })
})
