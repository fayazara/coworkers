import { evictDurableObject, runInDurableObject } from "cloudflare:test"
import { afterEach, describe, expect, it } from "vitest"
import type { BotAgent } from "../../../src/agents/bot-agent"
import {
  ChatClient,
  botStub,
  callDirective,
  createBot,
  toolParts,
  uniqueUser,
  waitFor,
} from "./helpers"

let chat: ChatClient | undefined
afterEach(() => chat?.close())

function schedulesOf(bot: Awaited<ReturnType<typeof botStub>>) {
  return runInDurableObject(bot, (instance: BotAgent) =>
    instance.getSchedules().map((s) => ({
      callback: s.callback,
      type: s.type,
      payload: s.payload as { id?: string; name?: string },
      ...("cron" in s ? { cron: s.cron } : {}),
    }))
  )
}

describe("bot settings and routines across a restart", () => {
  it("keeps settings and rules, and registers routines", async () => {
    const user = uniqueUser()
    const { summary, hub } = await createBot(user)
    chat = await ChatClient.open(user, summary.id)

    await chat.call("updateSettings", {
      name: "Scout",
      role: "Watches prices",
      rules: { email: "block", shell: "ask" },
    })
    await chat.call("updateProactive", { enabled: false })
    await chat.call("setMemory", "The user likes short answers.")

    // The model schedules a routine (Routines are allowed by default).
    await chat.call(
      "sendMessage",
      `Every morning. ${callDirective("schedule_routine", {
        name: "Morning prices",
        prompt: "Check the prices and report changes.",
        cron: "0 8 * * *",
      })}`
    )
    await waitFor(
      () =>
        toolParts(chat!.messages, "schedule_routine").find(
          (p) => p.state === "output-available"
        ),
      "the routine to be scheduled"
    )
    await chat.waitIdle()
    chat.close()
    chat = undefined

    let bot = await botStub(user, summary.id)
    const routineSchedules = (await schedulesOf(bot)).filter(
      (s) => s.callback === "runRoutine"
    )
    expect(routineSchedules).toHaveLength(1)
    expect(routineSchedules[0]).toMatchObject({
      type: "cron",
      cron: "0 8 * * *",
      payload: { name: "Morning prices" },
    })
    // Setup's browser sweep is on a schedule too.
    expect((await schedulesOf(bot)).map((s) => s.callback)).toContain(
      "sweepBrowser"
    )

    // Restart: a new instance, from storage only.
    await evictDurableObject(bot)
    bot = await botStub(user, summary.id)

    const state = await runInDurableObject(bot, (instance: BotAgent) => ({
      ...instance.state,
    }))
    expect(state.name).toBe("Scout")
    expect(state.role).toBe("Watches prices")
    expect(state.rules).toMatchObject({ email: "block", shell: "ask" })
    expect(state.proactive.enabled).toBe(false)
    expect(state.routines).toHaveLength(1)
    expect(state.routines[0]).toMatchObject({
      name: "Morning prices",
      kind: "cron",
      when: "0 8 * * *",
    })
    expect(await bot.getMemory()).toBe("The user likes short answers.")
    const after = (await schedulesOf(bot)).filter(
      (s) => s.callback === "runRoutine"
    )
    expect(after).toEqual(routineSchedules)
    expect(after[0].payload.id).toBe(state.routines[0].id)

    // The thread came back from Pi's storage too.
    chat = await ChatClient.open(user, summary.id)
    await waitFor(
      () => chat!.reply("Tool result:"),
      "the old thread after the restart"
    )

    // The hub's directory got the rename.
    const listed = await hub.listBots()
    expect(listed.find((b) => b.id === summary.id)?.name).toBe("Scout")

    // Deleting the routine cancels its schedule.
    await bot.deleteRoutine(state.routines[0].id)
    expect(
      (await schedulesOf(bot)).filter((s) => s.callback === "runRoutine")
    ).toHaveLength(0)
  })
})
