import { describe, expect, it, vi } from "vitest"
import { DEFAULT_RULES } from "@/lib/types"
import {
  OPERATIONS,
  operationClasses,
  operationTools,
  runAsUser,
  visibleTo,
} from "./operations"
import type { Caller, HubPort, OperationContext } from "./operation"

const bot = (level: "read" | "act" | "manage"): Caller => ({
  kind: "bot",
  botId: "b1",
  level,
  rules: { ...DEFAULT_RULES },
  hops: 1,
  background: false,
})

function hub(patch: Partial<HubPort> = {}) {
  return {
    listBots: vi.fn(async () => []),
    removeBot: vi.fn(async () => {}),
    setPaused: vi.fn(async () => true),
    ...patch,
  } as unknown as HubPort
}

describe("OPERATIONS", () => {
  it("has unique names per caller kind, so no transport sees two tools with one name", () => {
    for (const kind of ["user", "bot", "client"] as const) {
      const names = OPERATIONS.filter(
        (op) =>
          !("callers" in op) ||
          !op.callers ||
          (op.callers as string[]).includes(kind)
      ).map((op) => op.name)
      expect(new Set(names).size).toBe(names.length)
    }
  })

  it("gives every destructive operation a rule class", () => {
    for (const op of OPERATIONS) {
      if (op.effect === "destructive") expect(op.actionClass).toBeTruthy()
    }
  })
})

describe("visibleTo", () => {
  it("shows the user every operation not limited to other callers", () => {
    const names = visibleTo({ kind: "user" }).map((op) => op.name)
    expect(names).toContain("delete_bot")
    expect(names).toContain("create_bot")
    // Bot-to-bot and outside-agent tools are not the browser's.
    expect(names).not.toContain("message_bot")
    expect(names).not.toContain("task_status")
  })

  it("grows with the bot's level", () => {
    const read = visibleTo(bot("read")).map((op) => op.name)
    const act = visibleTo(bot("act")).map((op) => op.name)
    const manage = visibleTo(bot("manage")).map((op) => op.name)
    expect(read).not.toContain("message_bot")
    expect(act).toContain("message_bot")
    expect(act).not.toContain("delete_bot")
    expect(manage).toContain("delete_bot")
    for (const name of read) expect(act).toContain(name)
    for (const name of act) expect(manage).toContain(name)
  })
})

describe("operationTools", () => {
  it("makes destructive tools ask for approval, and only those", () => {
    const tools = operationTools(bot("manage"), () => ({}) as never)
    expect(tools.delete_bot.needsApproval).toBe(true)
    expect(tools.pause_bot.needsApproval).toBeUndefined()
    expect(tools.list_bots.needsApproval).toBeUndefined()
  })

  it("builds the context per call with the tool call id, approved only for destructive tools", async () => {
    const h = hub()
    const context = vi.fn(
      (requestId: string, approved: boolean): OperationContext => ({
        caller: bot("manage"),
        requestId,
        approved,
        hub: h,
      })
    )
    const tools = operationTools(bot("manage"), context)
    const opts = { toolCallId: "call_9", messages: [] } as never
    await tools.list_bots.execute!({}, opts)
    expect(context).toHaveBeenLastCalledWith("call_9", false)
    expect(
      await tools.delete_bot.execute!({ bot: "b2" }, opts)
    ).toEqual({ deleted: true, bot: "b2" })
    expect(context).toHaveBeenLastCalledWith("call_9", true)
    expect(h.removeBot).toHaveBeenCalledWith("b2")
  })

  it("still validates input inside execute", async () => {
    const tools = operationTools(bot("manage"), (requestId, approved) => ({
      caller: bot("manage"),
      requestId,
      approved,
      hub: hub(),
    }))
    expect(
      await tools.read_bot.execute!({ bot: "b2", limit: 0 }, {
        toolCallId: "c",
        messages: [],
      } as never)
    ).toMatchObject({ ok: false, code: "invalid" })
  })

  it("offers a read-only bot no writing tools", () => {
    expect(Object.keys(operationTools(bot("read"), () => ({}) as never)).sort()).toEqual(
      ["list_bots", "read_bot"]
    )
  })
})

describe("runAsUser", () => {
  it("runs without approval for destructive operations", async () => {
    const { deleteBot } = await import("./bots")
    const h = hub()
    expect(await runAsUser(deleteBot, { hub: h }, { bot: "b2" })).toEqual({
      deleted: true,
      bot: "b2",
    })
  })

  it("throws the refusal's message", async () => {
    const { readBot } = await import("./bots")
    await expect(
      runAsUser(readBot, { hub: hub({ readBot: vi.fn(async () => null) }) }, {
        bot: "zz",
      })
    ).rejects.toThrow('No bot with id "zz".')
  })
})

describe("operationClasses", () => {
  it("maps each classed operation to its rule", () => {
    const classes = operationClasses()
    expect(classes).toMatchObject({
      message_bot: "bots",
      delegate_task: "bots",
      create_bot: "manage",
      delete_bot: "manage",
    })
    // Outside-agent and read operations carry no class.
    expect(classes).not.toHaveProperty("list_bots")
    expect(classes).not.toHaveProperty("task_status")
  })
})
