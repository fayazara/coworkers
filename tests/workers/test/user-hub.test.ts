import { describe, expect, it } from "vitest"
import {
  ChatClient,
  botStub,
  callDirective,
  createBot,
  hubStub,
  textOf,
  toolParts,
  uniqueUser,
  waitFor,
} from "./helpers"

describe("UserHub", () => {
  it("creates bots and lists them", async () => {
    const user = uniqueUser()
    const hub = await hubStub(user)
    expect(await hub.listBots()).toEqual([])

    const a = await hub.createBot()
    const b = await hub.createBot()
    expect(a.id).not.toBe(b.id)
    // Each new bot gets its own avatar until the roster runs out.
    expect(a.avatar).not.toBe(b.avatar)

    const listed = await hub.listBots()
    expect(listed.map((bot) => bot.id)).toEqual([b.id, a.id])
    expect(await hub.hasBot(a.id)).toBe(true)
    expect(await hub.hasBot("nope")).toBe(false)

    // Setup ran on the bot itself: its greeting is in its thread and the
    // hub shows it as the preview.
    const bot = await botStub(user, a.id)
    await waitFor(
      async () => (await bot.transcript(5)).length > 0,
      "the greeting"
    )
    await waitFor(
      async () =>
        (await hub.listBots()).find((s) => s.id === a.id)?.preview,
      "the preview"
    )
  })

  it("deletes a bot", async () => {
    const user = uniqueUser()
    const { hub, summary } = await createBot(user)
    await hub.deleteBot(summary.id)
    expect(await hub.hasBot(summary.id)).toBe(false)
    expect(await hub.listBots()).toEqual([])
  })

  it("relays a message from one bot to another", async () => {
    const user = uniqueUser()
    const { hub, summary: from } = await createBot(user)
    const { summary: to } = await createBot(user)

    const delivery = await hub.relayMessage(from.id, to.id, "ping from A")
    expect(delivery).toMatchObject({ delivered: true, botId: to.id })

    const target = await botStub(user, to.id)
    await waitFor(
      async () =>
        (await target.transcript(10)).find((m) =>
          m.text.includes("Echo: ping from A")
        ),
      "the other bot's reply"
    )

    // Unknown names and messaging yourself are refused.
    expect(await hub.relayMessage(from.id, "nobody", "hi")).toMatchObject({
      delivered: false,
      code: "not_found",
    })
    expect(await hub.relayMessage(from.id, from.id, "hi")).toMatchObject({
      delivered: false,
      code: "invalid",
    })
  })

  it("routes a bot's message_bot call through the hub", async () => {
    const user = uniqueUser()
    const { summary: from } = await createBot(user)
    const { summary: to } = await createBot(user)
    const chat = await ChatClient.open(user, from.id)
    try {
      await chat.call(
        "sendMessage",
        `Tell the other bot. ${callDirective("message_bot", {
          to: to.id,
          message: "hello from your teammate",
        })}`
      )
      const part = await waitFor(
        () =>
          toolParts(chat.messages, "message_bot").find(
            (p) => p.state === "output-available" || p.state === "output-error"
          ),
        "the message_bot call"
      )
      expect(part.state, JSON.stringify(part)).toBe("output-available")
      const target = await botStub(user, to.id)
      const received = await waitFor(
        async () =>
          (await target.transcript(10)).find((m) =>
            m.text.includes("hello from your teammate")
          ),
        "the message in the other bot's thread"
      )
      expect(received.role).toBe("user")
      expect(received.text).toContain("[Message from the")
      await waitFor(() => chat.reply("Tool result:"), "the sender's reply")
      expect(textOf(chat.reply("Tool result:")!)).toContain("delivered")
    } finally {
      chat.close()
    }
  })
})
