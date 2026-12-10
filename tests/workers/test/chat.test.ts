import { afterEach, describe, expect, it } from "vitest"
import { calls } from "../fake-ai"
import { ChatClient, createBot, textOf, uniqueUser, waitFor } from "./helpers"

let chat: ChatClient | undefined
afterEach(() => chat?.close())

describe("BotAgent chat", () => {
  it("answers a chat message in the thread, over bot-thread frames", async () => {
    const user = uniqueUser()
    const { summary } = await createBot(user)
    chat = await ChatClient.open(user, summary.id)

    // onConnect sends one full frame: the window as it is, greeting included.
    const first = await waitFor(() => chat!.frames[0], "the full frame")
    expect(first.type).toBe("bot-thread")
    expect(first.full).toBe(true)
    expect(first.upsert.some((m) => m.role === "assistant")).toBe(true)

    const before = calls.length
    await chat.call("sendMessage", "hello there")

    const reply = await waitFor(
      () => chat!.reply("Echo: hello there"),
      "the bot's reply"
    )
    await chat.waitIdle()
    expect(textOf(reply)).toBe("Echo: hello there")
    const sent = chat.messages.findLast((m) => m.role === "user")
    expect(sent && textOf(sent)).toBe("hello there")
    // Later frames patch the chat; none of them is full.
    expect(chat.frames.slice(1).every((f) => !f.full)).toBe(true)
    expect(chat.error).toBeNull()
    // One model call, with the bot's system prompt and the user's message.
    const call = calls.slice(before).at(-1)!
    expect(call.messages[0].role).toBe("system")
    expect(JSON.stringify(call.messages.at(-1))).toContain("hello there")
  })

  it("rejects an empty message", async () => {
    const user = uniqueUser()
    const { summary } = await createBot(user)
    chat = await ChatClient.open(user, summary.id)
    await expect(chat.call("sendMessage", "   ")).rejects.toThrow(
      "Type a message first."
    )
  })
})
