import { DatabaseSync } from "node:sqlite"
import { beforeEach, describe, expect, it } from "vitest"
import type { InstalledSkill } from "@/lib/types"
import { SkillStore } from "./skill-store"

/** Enough of a Durable Object's SqlStorage, over Node's SQLite. */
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

const skill = (patch: Partial<InstalledSkill> = {}): InstalledSkill => ({
  name: "pdf",
  description: "Work with PDFs",
  source: "owner/repo",
  version: "abc123",
  digest: "sha256-x",
  bots: null,
  installedAt: 1000,
  ...patch,
})

describe("SkillStore", () => {
  let store: SkillStore
  beforeEach(() => {
    store = new SkillStore(fakeSql())
    store.init()
  })

  it("can be initialised twice", () => {
    expect(() => store.init()).not.toThrow()
  })

  it("round-trips a skill, with null bots meaning every bot", () => {
    store.put(skill(), [])
    expect(store.get("pdf")).toEqual(skill())
    store.put(skill({ name: "csv", bots: ["b1", "b2"] }), [])
    expect(store.get("csv")?.bots).toEqual(["b1", "b2"])
  })

  it("returns null for a skill that is not installed", () => {
    expect(store.get("nope")).toBeNull()
    expect(store.file("nope", "SKILL.md")).toBeNull()
    expect(store.files("nope")).toEqual([])
  })

  it("lists skills by name", () => {
    store.put(skill({ name: "zip" }), [])
    store.put(skill({ name: "alpha" }), [])
    expect(store.list().map((s) => s.name)).toEqual(["alpha", "zip"])
  })

  it("replaces a skill and all its files on reinstall", () => {
    store.put(skill({ version: "v1" }), [
      { path: "SKILL.md", content: "old" },
      { path: "scripts/old.py", content: "print(1)" },
    ])
    store.put(skill({ version: "v2" }), [{ path: "SKILL.md", content: "new" }])
    expect(store.list()).toHaveLength(1)
    expect(store.get("pdf")?.version).toBe("v2")
    expect(store.file("pdf", "SKILL.md")).toBe("new")
    expect(store.file("pdf", "scripts/old.py")).toBeNull()
  })

  it("keeps files per skill", () => {
    store.put(skill({ name: "a" }), [{ path: "SKILL.md", content: "A" }])
    store.put(skill({ name: "b" }), [{ path: "SKILL.md", content: "B" }])
    expect(store.file("a", "SKILL.md")).toBe("A")
    expect(store.file("b", "SKILL.md")).toBe("B")
  })

  it("lists files by path with their size in bytes, not characters", () => {
    store.put(skill(), [
      { path: "z.md", content: "abc" },
      { path: "a.md", content: "é€" },
    ])
    expect(store.files("pdf")).toEqual([
      { path: "a.md", size: 5 },
      { path: "z.md", size: 3 },
    ])
  })

  it("removes a skill with its files", () => {
    store.put(skill(), [{ path: "SKILL.md", content: "x" }])
    store.remove("pdf")
    expect(store.get("pdf")).toBeNull()
    expect(store.file("pdf", "SKILL.md")).toBeNull()
  })

  describe("removeBot", () => {
    it("takes one bot off a scoped skill", () => {
      store.put(skill({ bots: ["b1", "b2"] }), [])
      store.removeBot("pdf", "b1")
      expect(store.get("pdf")?.bots).toEqual(["b2"])
    })

    it("removes the skill when its last bot goes", () => {
      store.put(skill({ bots: ["b1"] }), [{ path: "SKILL.md", content: "x" }])
      store.removeBot("pdf", "b1")
      expect(store.get("pdf")).toBeNull()
      expect(store.file("pdf", "SKILL.md")).toBeNull()
    })

    it("leaves a skill for every bot alone", () => {
      store.put(skill({ bots: null }), [])
      store.removeBot("pdf", "b1")
      expect(store.get("pdf")).toEqual(skill({ bots: null }))
    })

    it("ignores a bot that was not on it, and a missing skill", () => {
      store.put(skill({ bots: ["b1"] }), [])
      store.removeBot("pdf", "b9")
      expect(store.get("pdf")?.bots).toEqual(["b1"])
      expect(() => store.removeBot("nope", "b1")).not.toThrow()
    })
  })
})
