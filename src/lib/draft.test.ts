import { describe, expect, it } from "vitest"
import { applyDraftEdits, draftOf } from "./call-preview"

const email = {
  to: "zeke@example.com",
  subject: "TestFlight access",
  body: "Could you send a fresh invite?",
  html: "<p>Could you send a fresh invite?</p>",
}

describe("draftOf", () => {
  it("offers to, subject and body for the bot's own email", () => {
    const draft = draftOf("send_email", email)
    expect(draft?.connectionId).toBeUndefined()
    expect(draft?.fields.map((f) => f.key)).toEqual(["to", "subject", "body"])
  })

  it("offers only the body of a reply", () => {
    const draft = draftOf("reply_email", {
      path: "/workspace/inbox/email/2026-11-02T07-22-20-invite/message.md",
      body: "Thanks!",
    })
    expect(draft?.fields.map((f) => f.key)).toEqual(["body"])
    expect(draft?.inReplyTo).toBeTruthy()
  })

  it("reads app tools shaped like mail, wrapped or not", () => {
    const args = {
      to: ["a@x.com", "b@x.com"],
      cc: [],
      subject: "Hi",
      text: "Hello",
    }
    const direct = draftOf("tool_cabc123_send_message", args)
    expect(direct?.connectionId).toBe("abc123")
    expect(direct?.fields.find((f) => f.key === "body")?.arg).toBe("text")
    expect(direct?.fields.find((f) => f.key === "to")?.value).toBe(
      "a@x.com, b@x.com"
    )
    const wrapped = draftOf("app_tool_call", {
      tool: "tool_cabc123_send_message",
      args,
    })
    expect(wrapped?.connectionId).toBe("abc123")
  })

  it("is null for things that are not messages", () => {
    expect(draftOf("exec", { command: "ls" })).toBeNull()
    expect(
      draftOf("write", { path: "/workspace/a.md", content: "x" })
    ).toBeNull()
  })
})

describe("applyDraftEdits", () => {
  it("applies the user's edits and drops stale HTML", () => {
    const out = applyDraftEdits("send_email", email, {
      body: "Hey, mind sending a new invite?",
    })
    expect(out).toEqual({
      to: "zeke@example.com",
      subject: "TestFlight access",
      body: "Hey, mind sending a new invite?",
    })
  })

  it("keeps HTML when only the subject changes", () => {
    const out = applyDraftEdits("send_email", email, { subject: "Invite" })
    expect(out.html).toBe(email.html)
    expect(out.subject).toBe("Invite")
  })

  it("keeps address lists as lists inside app_tool_call", () => {
    const input = {
      tool: "tool_cabc_send",
      args: { to: ["a@x.com"], subject: "Hi", text: "Hello" },
    }
    const out = applyDraftEdits("app_tool_call", input, {
      to: "a@x.com, c@x.com",
      body: "Hello there",
    })
    expect(out).toEqual({
      tool: "tool_cabc_send",
      args: { to: ["a@x.com", "c@x.com"], subject: "Hi", text: "Hello there" },
    })
  })

  it("ignores fields the draft does not offer and unchanged values", () => {
    expect(
      applyDraftEdits("send_email", email, {
        body: email.body,
        // @ts-expect-error not a draft field
        bcc: "x@y.com",
      })
    ).toBe(email)
  })
})
