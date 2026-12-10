// Regressions: each of these once stopped every new bot from starting.
import { env } from "cloudflare:test"
import { getAgentByName } from "agents"
import { CodemodeBackend } from "@cloudflare/computer/backends/codemode"
import { describe, expect, it } from "vitest"
import type { BotAgent } from "../../../src/agents/bot-agent"
import { uniqueUser } from "./helpers"

describe("a new bot starts", () => {
  it("registers its scripts' host module under a name @cloudflare/computer accepts", () => {
    // "ws:apps" was rejected: host modules must be "codemode:*".
    expect(
      () =>
        new CodemodeBackend({
          id: "js",
          loader: env.LOADER,
          modules: { "codemode:apps": { list: () => [] } },
        })
    ).not.toThrow()
  })

  it("creates the thread's tables before Pi opens", async () => {
    // Pi opens before onStart and reads the approvals table.
    const bot = await getAgentByName(
      env.BotAgent as unknown as DurableObjectNamespace<BotAgent>,
      `${uniqueUser()}:fresh`
    )
    await expect(bot.getMemory()).resolves.toBeTypeOf("string")
  })
})
