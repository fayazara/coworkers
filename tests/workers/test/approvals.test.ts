import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  ChatClient,
  callDirective,
  createBot,
  textOf,
  toolParts,
  uniqueUser,
  waitFor,
} from "./helpers"
import type { Part } from "./helpers"

let chat: ChatClient
let user: string
let botId: string

beforeEach(async () => {
  user = uniqueUser()
  const { summary } = await createBot(user)
  botId = summary.id
  chat = await ChatClient.open(user, botId)
  // Files on "Ask first": every write waits for the user's OK.
  await chat.call("updateSettings", { rules: { files: "ask" } })
})
afterEach(() => chat.close())

async function askToWrite(path: string, content: string) {
  await chat.call(
    "sendMessage",
    `Save a note. ${callDirective("write", { path, content })}`
  )
  return waitFor(
    () =>
      toolParts(chat.messages, "write").find(
        (p) => p.state === "approval-requested"
      ),
    "the approval card"
  )
}

function writePart(id: string): Part | undefined {
  return toolParts(chat.messages, "write").find((p) => p.toolCallId === id)
}

describe("approval cards", () => {
  it("parks a call that needs approval as a card", async () => {
    const card = await askToWrite("/workspace/notes/parked.txt", "x")
    expect(card.approval?.id).toBe(card.toolCallId)
    expect(card.input).toEqual({
      path: "/workspace/notes/parked.txt",
      content: "x",
    })
    // Parked on the card, not working: the chat shows it as waiting.
    await waitFor(() => !chat.busy, "the chat to stop showing busy")
    const files = await chat.call<string[]>("listWorkspace")
    expect(files.join("\n")).not.toContain("parked.txt")
  })

  it("answerApproval(id, true) runs the call and the turn goes on", async () => {
    const card = await askToWrite("/workspace/notes/yes.txt", "approved!")
    await chat.call("answerApproval", card.toolCallId, true)

    const done = await waitFor(
      () => writePart(card.toolCallId!)?.state === "output-available" &&
        writePart(card.toolCallId!),
      "the write to run"
    )
    expect(done.approval).toMatchObject({ approved: true })
    await waitFor(() => chat.reply("Tool result:"), "the turn to continue")
    await chat.waitIdle()
    const files = await chat.call<string[]>("listWorkspace")
    expect(files.join("\n")).toContain("yes.txt")
    // Answering twice is refused.
    await expect(
      chat.call("answerApproval", card.toolCallId, true)
    ).rejects.toThrow("already answered")
  })

  it("answerApproval(id, false) blocks the call with the reason", async () => {
    const card = await askToWrite("/workspace/notes/no.txt", "denied")
    await chat.call("answerApproval", card.toolCallId, false, "Not that file")

    const denied = await waitFor(
      () => writePart(card.toolCallId!)?.state === "output-denied" &&
        writePart(card.toolCallId!),
      "the write to be denied"
    )
    expect(denied.approval).toMatchObject({
      approved: false,
      reason: "Not that file",
    })
    // The model gets the reason as the call's error and answers.
    const reply = await waitFor(
      () => chat.reply("Tool result:"),
      "the turn to continue"
    )
    expect(textOf(reply)).toContain("Not that file")
    await chat.waitIdle()
    const files = await chat.call<string[]>("listWorkspace")
    expect(files.join("\n")).not.toContain("no.txt")
  })

  it("a new message supersedes a pending card", async () => {
    const card = await askToWrite("/workspace/notes/later.txt", "later")
    await chat.call("sendMessage", "never mind, just say hi")

    const closed = await waitFor(
      () => writePart(card.toolCallId!)?.state === "output-denied" &&
        writePart(card.toolCallId!),
      "the card to close"
    )
    expect(closed.approval?.approved).toBe(false)
    expect(closed.approval?.reason).toMatch(/new message instead of approving/)
    await waitFor(
      () => chat.reply("Echo: never mind, just say hi"),
      "the reply to the new message"
    )
    await chat.waitIdle()
    const files = await chat.call<string[]>("listWorkspace")
    expect(files.join("\n")).not.toContain("later.txt")
    await expect(
      chat.call("answerApproval", card.toolCallId, true)
    ).rejects.toThrow("already answered")
  })
})
