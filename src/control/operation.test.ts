import { describe, expect, it } from "vitest"
import { LEVEL_RANK, defineOperation, fail, isFailure, levelOf } from "./operation"
import { z } from "zod"

describe("levelOf", () => {
  it("gives the signed-in user full access", () => {
    expect(levelOf({ kind: "user" })).toBe("manage")
  })

  it("uses the level bots and outside agents were given", () => {
    expect(
      levelOf({
        kind: "bot",
        botId: "b1",
        level: "read",
        rules: {} as never,
        hops: 0,
        background: false,
      })
    ).toBe("read")
    expect(
      levelOf({ kind: "client", clientId: "c", label: "x", level: "act" })
    ).toBe("act")
  })
})

describe("LEVEL_RANK", () => {
  it("orders read < act < manage", () => {
    expect(LEVEL_RANK.read).toBeLessThan(LEVEL_RANK.act)
    expect(LEVEL_RANK.act).toBeLessThan(LEVEL_RANK.manage)
  })
})

describe("failures", () => {
  it("builds a failure the model can read", () => {
    expect(fail("denied", "No.")).toEqual({
      ok: false,
      code: "denied",
      error: "No.",
    })
  })

  it("recognises only failure-shaped values", () => {
    expect(isFailure(fail("invalid", "x"))).toBe(true)
    expect(isFailure({ ok: false, code: "x" })).toBe(true)
    // Results that merely carry ok:false without a code are not failures.
    expect(isFailure({ ok: false })).toBe(false)
    expect(isFailure({ ok: false, code: 3 })).toBe(false)
    expect(isFailure({ ok: true, code: "x" })).toBe(false)
    expect(isFailure({ deleted: true })).toBe(false)
    expect(isFailure(null)).toBe(false)
    expect(isFailure(undefined)).toBe(false)
    expect(isFailure("denied")).toBe(false)
    expect(isFailure([])).toBe(false)
  })
})

describe("defineOperation", () => {
  it("returns the operation unchanged", () => {
    const op = {
      name: "noop",
      description: "",
      input: z.object({}),
      level: "read" as const,
      effect: "read" as const,
      run: async () => ({}),
    }
    expect(defineOperation(op)).toBe(op)
  })
})
