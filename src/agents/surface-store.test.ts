import { DatabaseSync } from "node:sqlite"
import { beforeEach, describe, expect, it } from "vitest"
import { LIMITS } from "@/lib/surface/catalog"
import type { Surface } from "@/lib/surface/types"
import { SurfaceStore } from "./surface-store"

function fakeSql(db = new DatabaseSync(":memory:")) {
  return {
    exec(query: string, ...bindings: unknown[]) {
      const stmt = db.prepare(query)
      const params = bindings as (string | number | null)[]
      if (stmt.columns().length > 0) {
        const rows = stmt.all(...params)
        return { toArray: () => rows }
      }
      stmt.run(...params)
      return { toArray: () => [] }
    },
  } as unknown as SqlStorage
}

const surface = (id: string, patch: Partial<Surface> = {}): Surface =>
  ({
    id,
    data: {},
    version: 1,
    status: "open",
    updatedAt: 0,
    root: "r",
    components: {},
    ...patch,
  }) as unknown as Surface

describe("SurfaceStore", () => {
  let store: SurfaceStore
  beforeEach(() => {
    store = new SurfaceStore(fakeSql())
    store.init()
  })

  it("stores and returns the newest copy of a surface", () => {
    store.save(surface("s1", { version: 1, data: { n: 1 } }))
    store.save(surface("s1", { version: 2, data: { n: 2 }, updatedAt: 5 }))
    expect(store.get("s1")).toMatchObject({ version: 2, data: { n: 2 } })
    expect(store.ids()).toEqual(new Set(["s1"]))
  })

  it("returns undefined for an unknown surface", () => {
    expect(store.get("nope")).toBeUndefined()
  })

  it("lists open surfaces newest first, leaving closed ones out", () => {
    store.save(surface("old", { updatedAt: 1 }))
    store.save(surface("new", { updatedAt: 3 }))
    store.save(surface("shut", { updatedAt: 2, status: "closed" }))
    expect(store.open().map((s) => s.id)).toEqual(["new", "old"])
    expect(store.ids()).toEqual(new Set(["old", "new", "shut"]))
  })

  it("closes nothing up to the cap", () => {
    for (let i = 0; i < LIMITS.openSurfaces; i++) {
      expect(store.save(surface(`s${i}`, { updatedAt: i }))).toEqual([])
    }
    expect(store.open()).toHaveLength(LIMITS.openSurfaces)
  })

  it("closes the oldest open surfaces past the cap, and returns them closed", () => {
    for (let i = 0; i < LIMITS.openSurfaces; i++) {
      store.save(surface(`s${i}`, { updatedAt: i + 10 }))
    }
    const closed = store.save(surface("latest", { updatedAt: 1000 }))
    expect(closed.map((s) => s.id)).toEqual(["s0"])
    expect(closed[0].status).toBe("closed")
    // The stored body says closed too, so a reload shows it read-only.
    expect(store.get("s0")?.status).toBe("closed")
    expect(store.open()).toHaveLength(LIMITS.openSurfaces)
  })

  it("never closes a surface pinned to the Desk, nor counts it toward the cap", () => {
    const pin = { lane: "fyi" as const, why: "keep" }
    store.save(surface("pinned", { updatedAt: 0, desk: pin }))
    for (let i = 1; i <= LIMITS.openSurfaces; i++) {
      store.save(surface(`s${i}`, { updatedAt: i }))
    }
    expect(store.open()).toHaveLength(LIMITS.openSurfaces + 1)
    store.save(surface("more", { updatedAt: 999 }))
    expect(store.get("pinned")?.status).toBe("open")
    expect(store.get("s1")?.status).toBe("closed")
  })

  it("unpinning makes a surface closable again", () => {
    const pin = { lane: "fyi" as const, why: "keep" }
    store.save(surface("p", { updatedAt: 0, desk: pin }))
    for (let i = 1; i <= LIMITS.openSurfaces; i++) {
      store.save(surface(`s${i}`, { updatedAt: i }))
    }
    // Saved without the pin, still the oldest by time.
    const closed = store.save(surface("p", { updatedAt: 0 }))
    expect(closed.map((s) => s.id)).toEqual(["p"])
  })

  it("a closed surface reopened counts toward the cap again", () => {
    store.save(surface("s", { status: "closed", updatedAt: 0 }))
    expect(store.open()).toEqual([])
    store.save(surface("s", { status: "open", updatedAt: 9 }))
    expect(store.open().map((s) => s.id)).toEqual(["s"])
  })
})
