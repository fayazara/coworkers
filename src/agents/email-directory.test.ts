import { DatabaseSync } from "node:sqlite"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      public ctx: unknown,
      public env: unknown
    ) {}
  },
}))

const { EmailDirectory, emailDirectory } = await import("./email-directory")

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
  }
}

function directory(sql = fakeSql()) {
  return new EmailDirectory(
    { storage: { sql } } as unknown as DurableObjectState,
    {} as Env
  )
}

describe("EmailDirectory", () => {
  let dir: InstanceType<typeof EmailDirectory>
  beforeEach(() => {
    dir = directory()
  })

  it("claims the base name when it is free", () => {
    expect(dir.claim("research", "u1", "b1")).toBe("research")
    expect(dir.lookup("research")).toEqual({ userId: "u1", botId: "b1" })
  })

  it("numbers names already taken, from 2", () => {
    expect(dir.claim("research", "u1", "b1")).toBe("research")
    expect(dir.claim("research", "u2", "b1")).toBe("research-2")
    expect(dir.claim("research", "u1", "b2")).toBe("research-3")
    expect(dir.lookup("research-2")).toEqual({ userId: "u2", botId: "b1" })
  })

  it("gives a bot that has a name the same one again", () => {
    expect(dir.claim("research", "u1", "b1")).toBe("research")
    expect(dir.claim("sales", "u1", "b1")).toBe("research")
  })

  it("does not mix up the same bot id under two users", () => {
    dir.claim("a", "u1", "b1")
    dir.claim("b", "u2", "b1")
    expect(dir.lookup("a")).toEqual({ userId: "u1", botId: "b1" })
    expect(dir.lookup("b")).toEqual({ userId: "u2", botId: "b1" })
  })

  it("frees a name on release, so it can be claimed again", () => {
    dir.claim("research", "u1", "b1")
    dir.release("u1", "b1")
    expect(dir.lookup("research")).toBeNull()
    expect(dir.claim("research", "u2", "b9")).toBe("research")
  })

  it("only releases the given user's bot", () => {
    dir.claim("research", "u1", "b1")
    dir.release("u2", "b1")
    expect(dir.lookup("research")).not.toBeNull()
  })

  it("fills a gap left by a released number", () => {
    dir.claim("x", "u1", "b1")
    dir.claim("x", "u1", "b2")
    dir.claim("x", "u1", "b3")
    dir.release("u1", "b2")
    expect(dir.claim("x", "u1", "b4")).toBe("x-2")
  })

  it("survives a restart on the same storage", () => {
    const sql = fakeSql()
    directory(sql).claim("ops", "u1", "b1")
    expect(directory(sql).lookup("ops")).toEqual({ userId: "u1", botId: "b1" })
  })

  it("looks up an unknown name as null", () => {
    expect(dir.lookup("nobody")).toBeNull()
  })
})

describe("emailDirectory", () => {
  it("uses the one shared instance", () => {
    const getByName = vi.fn(() => "stub")
    expect(
      emailDirectory({ EmailDirectory: { getByName } } as unknown as Env)
    ).toBe("stub")
    expect(getByName).toHaveBeenCalledWith("directory")
  })
})
