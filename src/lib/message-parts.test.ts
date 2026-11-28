import { describe, expect, it } from "vitest"
import type { UIMessage } from "ai"
import { describeActivity, toBlocks, toTurn } from "./message-parts"

function reply(...parts: unknown[]): UIMessage {
  return { id: "m", role: "assistant", parts: parts as UIMessage["parts"] }
}

describe("toBlocks for cards", () => {
  it("shows a waiting ask_user as a choice card", () => {
    const blocks = toBlocks(
      reply({
        type: "tool-ask_user",
        toolCallId: "1",
        state: "approval-requested",
        input: { question: "Which TLDs?", options: [".com", ".dev"] },
        approval: { id: "a1" },
      })
    )
    expect(blocks).toMatchObject([
      { kind: "choice", call: { approvalId: "a1" } },
    ])
  })

  it("folds an answered ask_user into one line", () => {
    const blocks = toBlocks(
      reply({
        type: "tool-ask_user",
        toolCallId: "1",
        state: "output-available",
        input: { question: "Which TLDs?", options: [".com", ".dev"] },
        output: { answer: ".dev" },
      })
    )
    expect(blocks).toMatchObject([
      { kind: "event", label: "Which TLDs? · .dev" },
    ])
  })

  it("shows install_skill as its own card, then as one line", () => {
    const part = {
      type: "tool-install_skill",
      toolCallId: "1",
      input: { source: "owner/repo" },
    }
    expect(
      toBlocks(
        reply({ ...part, state: "approval-requested", approval: { id: "a1" } })
      )
    ).toMatchObject([{ kind: "skill", call: { approvalId: "a1" } }])
    expect(
      toBlocks(
        reply({
          ...part,
          state: "output-available",
          output: { installed: ["one"] },
        })
      )
    ).toMatchObject([{ kind: "event", label: "Installed one" }])
    expect(toBlocks(reply({ ...part, state: "output-denied" }))).toMatchObject([
      { kind: "event", label: "Skill not installed" },
    ])
  })

  it("shows request_secret as a secret card, and never its value afterwards", () => {
    const waiting = toBlocks(
      reply({
        type: "tool-request_secret",
        toolCallId: "1",
        state: "approval-requested",
        input: {
          name: "GITHUB_TOKEN",
          origin: "https://api.github.com",
          purpose: "Read issues",
        },
        approval: { id: "a1" },
      })
    )
    expect(waiting).toMatchObject([{ kind: "secret" }])
    const done = toBlocks(
      reply({
        type: "tool-request_secret",
        toolCallId: "1",
        state: "output-available",
        input: { name: "GITHUB_TOKEN" },
        output: { saved: true },
      })
    )
    expect(done).toEqual([
      { kind: "event", key: "m:0", label: "Saved GITHUB_TOKEN" },
    ])
  })
})

describe("toTurn", () => {
  const step = (id: string, state = "output-available") => ({
    type: "tool-browser_markdown",
    toolCallId: id,
    state,
    input: { url: "https://www.olx.in/items" },
    output: "ok",
  })

  it("shows updates between tool calls and folds only the steps", () => {
    const turn = toTurn(
      toBlocks(
        reply(
          { type: "text", text: "I'll compare prices on OLX." },
          step("1"),
          { type: "text", text: "Listings are in. Averaging by storage size." },
          step("2"),
          { type: "text", text: "The average is ₹41,000." }
        )
      )
    )
    expect(turn.work.map((c) => c.id)).toEqual(["1", "2"])
    expect(turn.shown.map((b) => b.kind)).toEqual(["text", "text", "text"])
    expect(turn.replyKey).toBe("m:4")
  })

  it("has no reply while a tool call is the last thing in the turn", () => {
    const turn = toTurn(
      toBlocks(
        reply(
          { type: "text", text: "Checking OLX." },
          step("1", "input-available")
        )
      )
    )
    expect(turn.replyKey).toBeUndefined()
    expect(describeActivity(turn.work[0])).toBe("Reading olx.in")
  })
})

describe("toBlocks for connect_app", () => {
  const part = {
    type: "tool-connect_app",
    toolCallId: "1",
    input: { name: "Linear", url: "https://mcp.linear.app/mcp", why: "x" },
  }

  it("keeps the card once connected, and one line when declined", () => {
    expect(
      toBlocks(
        reply({ ...part, state: "approval-requested", approval: { id: "a1" } })
      )
    ).toMatchObject([{ kind: "connect", call: { approvalId: "a1" } }])
    expect(
      toBlocks(
        reply({
          ...part,
          state: "output-available",
          output: { connected: true },
        })
      )
    ).toMatchObject([{ kind: "connect" }])
    expect(toBlocks(reply({ ...part, state: "output-denied" }))).toMatchObject([
      { kind: "event", label: "Linear not connected" },
    ])
  })
})

describe("surfaces", () => {
  const show = (state: string, output?: unknown) => ({
    type: "tool-show_surface",
    toolCallId: "s",
    state,
    input: { layout: [{ type: "Stats", items: [{ label: "Median" }] }] },
    ...(output ? { output } : {}),
  })

  it("draws while it streams, and is where the reply starts", () => {
    const blocks = toBlocks(
      reply(
        {
          type: "tool-browser_markdown",
          toolCallId: "1",
          state: "output-available",
          input: { url: "https://olx.in" },
        },
        { type: "text", text: "Half of these are dealers." },
        show("input-streaming"),
        { type: "text", text: "Prices are asking prices." }
      )
    )
    expect(blocks.map((b) => b.kind)).toEqual([
      "steps",
      "text",
      "surface",
      "text",
    ])
    expect(toTurn(blocks).replyKey).toBe("m:1")
  })

  it("starts the reply at the surface when no text leads into it", () => {
    const blocks = toBlocks(reply(show("output-available", { ok: true })))
    expect(toTurn(blocks).replyKey).toBe("m:0")
  })

  it("folds a rejected surface into the steps", () => {
    const blocks = toBlocks(
      reply(show("output-available", { ok: false, problems: [] }))
    )
    expect(blocks.map((b) => b.kind)).toEqual(["steps"])
  })

  it("marks an update as its own block", () => {
    const blocks = toBlocks(
      reply({
        type: "tool-update_surface",
        toolCallId: "u",
        state: "output-available",
        input: { id: "w" },
        output: { ok: true },
      })
    )
    expect(blocks.map((b) => b.kind)).toEqual(["surface-update"])
  })
})

describe("offer_next_steps", () => {
  const sent = {
    type: "tool-send_email",
    toolCallId: "s",
    state: "output-available",
    input: { to: "a@x.com", subject: "Hi", body: "Hello" },
    output: { sent: true },
  }
  const chips = {
    type: "tool-offer_next_steps",
    toolCallId: "n",
    state: "output-available",
    input: {
      steps: [
        { label: "Watch for a reply", prompt: "Watch for their reply." },
        { label: "", prompt: "dropped: no label" },
      ],
    },
    output: { offered: 2 },
  }

  it("becomes buttons, keeping only well-formed steps", () => {
    const blocks = toBlocks(reply(chips))
    expect(blocks).toEqual([
      {
        kind: "next-steps",
        key: "m:0",
        steps: [
          { label: "Watch for a reply", prompt: "Watch for their reply." },
        ],
      },
    ])
  })

  it("stays with the reply, after the work folds away", () => {
    const blocks = toBlocks(reply(sent, { type: "text", text: "Sent." }, chips))
    const turn = toTurn(blocks)
    expect(turn.work.map((c) => c.name)).toEqual(["send_email"])
    expect(turn.shown.map((b) => b.kind)).toEqual(["text", "next-steps"])
    expect(turn.replyKey).toBe("m:1")
  })

  it("goes under the reply even when offered before its last words", () => {
    const blocks = toBlocks(
      reply(chips, { type: "text", text: "Both are below." })
    )
    expect(toTurn(blocks).shown.map((b) => b.kind)).toEqual([
      "text",
      "next-steps",
    ])
  })

  it("shows nothing while the call is still streaming", () => {
    expect(
      toBlocks(reply({ ...chips, state: "input-streaming", output: undefined }))
    ).toEqual([])
  })
})
