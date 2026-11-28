import type { UIMessage } from "ai"
import { describe, expect, it } from "vitest"
import { NEW_BOT_NAME } from "@/lib/types"
import { appList, showsStarter, starterOptions, workApps } from "./starter"

const gmail = {
  name: "Gmail",
  url: "https://gmail.example/mcp",
  status: "ready",
  tools: 12,
}
const exa = {
  name: "Exa",
  url: "https://mcp.exa.ai/mcp",
  status: "ready",
  tools: 3,
}

const msg = (role: "user" | "assistant"): UIMessage => ({
  id: crypto.randomUUID(),
  role,
  parts: [{ type: "text", text: "hi" }],
})

describe("starterOptions", () => {
  it("offers a first look when a work app is connected", () => {
    const [first, ...rest] = starterOptions([gmail])
    expect(first.id).toBe("first_look")
    expect(first.detail).toContain("Gmail")
    expect(first.detail).toContain("Nothing gets sent or changed")
    expect(rest.map((o) => o.id)).toEqual(["job", "chat"])
  })

  it("offers to connect apps when only search engines are connected", () => {
    expect(starterOptions([exa])[0].id).toBe("connect")
    expect(starterOptions([])[0].id).toBe("connect")
  })

  it("ignores apps that are not ready or have no tools", () => {
    expect(
      workApps([
        { ...gmail, status: "authenticating" },
        { ...gmail, tools: 0 },
      ])
    ).toEqual([])
  })
})

describe("appList", () => {
  it("names a few apps and counts the rest", () => {
    expect(appList(["Gmail"])).toBe("Gmail")
    expect(appList(["Gmail", "Linear"])).toBe("Gmail and Linear")
    expect(appList(["A", "B", "C"])).toBe("A, B and C")
    expect(appList(["A", "B", "C", "D", "E"])).toBe("A, B and 3 more")
  })
})

describe("showsStarter", () => {
  it("shows under the greeting of a bot with no job", () => {
    expect(showsStarter([msg("assistant")], NEW_BOT_NAME)).toBe(true)
  })

  it("is gone once the user says anything or the bot has a name", () => {
    expect(showsStarter([msg("assistant"), msg("user")], NEW_BOT_NAME)).toBe(
      false
    )
    expect(showsStarter([msg("assistant")], "Inbox Manager")).toBe(false)
    expect(showsStarter([], NEW_BOT_NAME)).toBe(false)
  })
})
