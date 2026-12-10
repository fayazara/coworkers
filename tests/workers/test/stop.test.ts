import { afterEach, describe, expect, it } from "vitest"
import { ChatClient, createBot, uniqueUser, waitFor } from "./helpers"

let chat: ChatClient | undefined
afterEach(() => chat?.close())

describe("stop()", () => {
  it("ends a running turn", async () => {
    const user = uniqueUser()
    const { summary } = await createBot(user)
    chat = await ChatClient.open(user, summary.id)

    // The fake model takes 20 seconds over this one, unless aborted.
    await chat.call("sendMessage", "[[slow 20000]] think about it")
    await waitFor(() => chat!.busy, "the turn to start")

    const started = Date.now()
    await chat.call("stop")
    await waitFor(() => !chat!.busy, "the turn to end", 5_000)
    expect(Date.now() - started).toBeLessThan(5_000)
    // An abort is not an error, and the slow reply never lands.
    expect(chat.error).toBeNull()
    expect(chat.reply("Echo: think about it")).toBeUndefined()

    // The bot takes the next message as usual.
    await chat.call("sendMessage", "still there?")
    await waitFor(() => chat!.reply("Echo: still there?"), "the next reply")
  })
})
