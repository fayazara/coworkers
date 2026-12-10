import { describe, expect, it } from "vitest"
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai"
import type { AI } from "agents/models/pi-ai"
import {
  AUTO_MAX_BLOCKS,
  AUTO_STOPPED_REASON,
  autoStopped,
  autoVerdict,
  reviewAction,
  type ReviewInput,
} from "./auto-mode"

const model = { id: "reviewer", provider: "x", api: "x" } as unknown as Model<Api>

const input: ReviewInput = {
  bot: "Ada (assistant)",
  tool: { name: "send_email", description: "Send an email" },
  arguments: { to: "dana@example.com" },
  actionClass: "email",
  background: false,
}

/** A fake AI whose reviewer answers `text`, or throws. */
function fakeAI(answer: string | Error) {
  const calls: { systemPrompt?: string; prompt: string; maxTokens?: number }[] = []
  const ai = {
    completeSimple: async (
      _model: unknown,
      context: { systemPrompt?: string; messages: { content: unknown }[] },
      options?: { maxTokens?: number }
    ) => {
      calls.push({
        systemPrompt: context.systemPrompt,
        prompt: String(context.messages[0]?.content),
        maxTokens: options?.maxTokens,
      })
      if (answer instanceof Error) throw answer
      return {
        role: "assistant",
        content: [{ type: "text", text: answer }],
      } as unknown as AssistantMessage
    },
  } as unknown as AI
  return { ai, calls }
}

describe("reviewAction", () => {
  it.each([
    ['{"decision":"allow","reason":"They asked for it."}', "allow", "They asked for it."],
    ['{"decision":"block","reason":"Wrong recipient."}', "block", "Wrong recipient."],
    // Prose around the JSON, as models sometimes add.
    ['Sure.\n{"decision":"allow","reason":"Fine."}\nDone.', "allow", "Fine."],
    ['{"decision":"allow"}', "allow", "No reason given."],
  ])("reads %j", async (text, decision, reason) => {
    const { ai } = fakeAI(text)
    expect(await reviewAction(ai, model, input, "")).toEqual({ decision, reason })
  })

  it.each([
    ["no JSON at all", "Looks fine to me"],
    ["an unknown decision", '{"decision":"maybe","reason":"?"}'],
    ["broken JSON", '{"decision":"allow",'],
    ["an empty answer", ""],
  ])("blocks on %s (never fails open)", async (_label, text) => {
    const { ai } = fakeAI(text)
    const review = await reviewAction(ai, model, input, "")
    expect(review.decision).toBe("block")
  })

  it("blocks with the error when the reviewer cannot run", async () => {
    const { ai } = fakeAI(new Error("rate limited"))
    const review = await reviewAction(ai, model, input, "")
    expect(review).toEqual({
      decision: "block",
      reason: expect.stringContaining("rate limited"),
    })
  })

  it("tells the reviewer who is watching, the action and the transcript", async () => {
    const { ai, calls } = fakeAI('{"decision":"allow","reason":"ok"}')
    await reviewAction(ai, model, input, "[user, via chat]\nEmail Dana")
    await reviewAction(ai, model, { ...input, background: true }, "")
    expect(calls[0].prompt).toContain("The user is in the chat right now.")
    expect(calls[0].prompt).toContain("[user, via chat]\nEmail Dana")
    expect(calls[0].prompt).toContain('class "email"')
    expect(calls[0].prompt).toContain("dana@example.com")
    expect(calls[0].systemPrompt).toContain("When in doubt, block.")
    expect(calls[0].maxTokens).toBe(300)
    expect(calls[1].prompt).toContain("The user is not watching")
    expect(calls[1].prompt).toContain("(nothing yet)")
  })

  it("clips huge arguments so one call cannot flood the reviewer", async () => {
    const { ai, calls } = fakeAI('{"decision":"allow","reason":"ok"}')
    await reviewAction(ai, model, { ...input, arguments: { body: "x".repeat(50_000) } }, "")
    expect(calls[0].prompt.length).toBeLessThan(6_000)
    expect(calls[0].prompt).toContain("…")
  })
})

describe("auto verdicts", () => {
  const allow = { decision: "allow", reason: "ok" } as const
  const block = { decision: "block", reason: "Nobody asked." } as const

  it("lets an allowed action run and resets the count", () => {
    expect(autoVerdict(allow, true, 2)).toEqual({ verdict: { kind: "allow" }, blocksInRow: 0 })
  })

  it("turns a block into a card when a person is in the chat, without counting it", () => {
    const next = autoVerdict(block, false, 5)
    expect(next.verdict).toEqual({ kind: "ask", reason: "Auto mode paused this: Nobody asked." })
    expect(next.blocksInRow).toBe(5)
    // No cap in the chat: the user decides every time.
    expect(autoStopped(false, 99)).toBeNull()
  })

  it("blocks unattended work and stops it after repeated blocks", () => {
    let blocks = 0
    for (let i = 0; i < AUTO_MAX_BLOCKS; i++) {
      expect(autoStopped(true, blocks)).toBeNull()
      const next = autoVerdict(block, true, blocks)
      expect(next.verdict.kind).toBe("block")
      expect((next.verdict as { reason: string }).reason).toContain("Nobody asked.")
      blocks = next.blocksInRow
    }
    expect(blocks).toBe(AUTO_MAX_BLOCKS)
    expect(autoStopped(true, blocks)).toEqual({ kind: "block", reason: AUTO_STOPPED_REASON })
  })
})
