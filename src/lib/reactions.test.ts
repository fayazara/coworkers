import { describe, expect, it } from "vitest"
import { excerptOf, reactionsNote, replyNote, withReaction } from "./reactions"

describe("excerptOf", () => {
  it("flattens whitespace and clips long text", () => {
    expect(excerptOf("Hi  there\nfriend")).toBe("Hi there friend")
    expect(excerptOf("a".repeat(200), 10)).toBe(`${"a".repeat(9)}…`)
  })
})

describe("withReaction", () => {
  it("sets, replaces and clears one message's reaction", () => {
    const one = withReaction(undefined, "m1", { emoji: "👍" })
    expect(one).toEqual({ m1: { emoji: "👍" } })
    expect(withReaction(one, "m1", { emoji: "👎" })).toEqual({
      m1: { emoji: "👎" },
    })
    expect(withReaction(one, "m1", null)).toEqual({})
  })

  it("keeps only the newest reactions", () => {
    let map = {}
    for (const id of ["a", "b", "c", "d"]) {
      map = withReaction(map, id, { emoji: "👍" }, 3)
    }
    expect(Object.keys(map)).toEqual(["b", "c", "d"])
    // Reacting again moves a message to the newest.
    map = withReaction(map, "b", { emoji: "❤️" }, 3)
    expect(Object.keys(map)).toEqual(["c", "d", "b"])
  })
})

describe("reactionsNote", () => {
  it("is empty with nothing new", () => {
    expect(reactionsNote([])).toBe("")
  })

  it("lists each reaction with its reason and what it was on", () => {
    const note = reactionsNote([
      {
        messageId: "1",
        emoji: "👎",
        reason: "Too long",
        excerpt: "Here is a long…",
      },
      { messageId: "2", emoji: "🎉", excerpt: "Sent." },
    ])
    expect(note).toContain('- 👎 (too long) on: "Here is a long…"')
    expect(note).toContain('- 🎉 on: "Sent."')
    expect(note).toContain("remember")
  })
})

describe("replyNote", () => {
  it("quotes the message being answered", () => {
    expect(replyNote({ messageId: "m", excerpt: "Want me to send it?" })).toBe(
      '[Replying to your message: "Want me to send it?"]'
    )
    expect(replyNote(undefined)).toBeUndefined()
  })
})
