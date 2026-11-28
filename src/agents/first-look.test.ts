import { describe, expect, it } from "vitest"
import { firstLookPolicy } from "./first-look"

const base = {
  appTool: false,
  readOnlyApp: false,
  readOnly: false,
  cls: undefined,
}

describe("firstLookPolicy", () => {
  it("lets read-only app tools run without asking", () => {
    expect(
      firstLookPolicy("ask", { ...base, appTool: true, readOnlyApp: true })
    ).toBe("allow")
  })

  it("asks before app tools that may write, even when the rule allows them", () => {
    expect(firstLookPolicy("allow", { ...base, appTool: true })).toBe("ask")
  })

  it("blocks sending email, the shell and the logged-in browser", () => {
    for (const cls of [
      "email",
      "shell",
      "browser",
      "bots",
      "routines",
      "shop",
    ] as const) {
      expect(firstLookPolicy("allow", { ...base, cls })).toBe("block")
    }
  })

  it("keeps the user's rules for web reads, notes and plain tools", () => {
    expect(firstLookPolicy("allow", { ...base, cls: "browse" })).toBe("allow")
    expect(firstLookPolicy("ask", { ...base, cls: "files" })).toBe("ask")
    expect(firstLookPolicy("allow", base)).toBe("allow")
    expect(
      firstLookPolicy("allow", { ...base, readOnly: true, cls: "shop" })
    ).toBe("allow")
  })

  it("never loosens a block", () => {
    expect(
      firstLookPolicy("block", { ...base, appTool: true, readOnlyApp: true })
    ).toBe("block")
  })
})
