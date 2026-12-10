import { describe, expect, it } from "vitest"
import { asText, checkFieldValue, keepHyphens, statSize, statTone } from "./format"

describe("statTone", () => {
  it.each([
    ["-5%", "warn"],
    ["−5%", "warn"], // U+2212 minus sign
    ["–12", "warn"], // en dash
    ["- 3", "warn"],
    ["  -3", "warn"],
    ["+12%", "good"],
    ["+ 4", "good"],
    ["12%", "neutral"],
    ["0", "neutral"],
    ["-", "neutral"],
    ["+", "neutral"],
    ["-n/a", "neutral"],
    ["$-5", "neutral"],
    ["", "neutral"],
    [undefined, "neutral"],
  ] as const)("%j → %s", (value, want) => {
    expect(statTone(value)).toBe(want)
  })

  it("lets the bot's tone win over the sign", () => {
    // Costs going down is good news.
    expect(statTone("-12%", "good")).toBe("good")
    expect(statTone("+3", "warn")).toBe("warn")
    expect(statTone(undefined, "neutral")).toBe("neutral")
  })
})

describe("statSize", () => {
  it.each([
    [[], "lg"],
    [[undefined], "lg"],
    [["12345678"], "lg"],
    [["123456789"], "md"],
    [["123456789012"], "md"],
    [["1234567890123"], "sm"],
    [["1", "₹91,500", "1234567890123"], "sm"],
    [["short", undefined, "medium-ish"], "md"],
  ] as [(string | undefined)[], string][])("%j → %s", (values, want) => {
    expect(statSize(values)).toBe(want)
  })
})

describe("keepHyphens", () => {
  const NB = "‑"
  it.each([
    ["mid-market", `mid${NB}market`],
    ["state-of-the-art", `state${NB}of${NB}the${NB}art`],
    ["10-20", `10${NB}20`],
    ["a - b", "a - b"],
    ["-5", "-5"],
    ["trailing-", "trailing-"],
    ["no hyphens", "no hyphens"],
    ["", ""],
  ])("%j", (text, want) => {
    expect(keepHyphens(text)).toBe(want)
  })

  // Regression, fixed (was src/lib/surface/format.ts:26): the regex consumes the letter after
  // each hyphen, so with one-character segments ("x-y-z", "1-2-3", "B-2-B")
  // every other hyphen is left breakable.
  it("keeps every hyphen between single characters", () => {
    expect(keepHyphens("x-y-z")).toBe(`x${NB}y${NB}z`)
  })
})

describe("asText", () => {
  it.each([
    ["  hi  ", "hi"],
    ["0", "0"],
    ["", undefined],
    ["   ", undefined],
    [0, "0"],
    [-1.5, "-1.5"],
    [NaN, undefined],
    [Infinity, undefined],
    [true, undefined],
    [null, undefined],
    [undefined, undefined],
    [{ text: "x" }, undefined],
    [["x"], undefined],
  ])("%j → %j", (value, want) => {
    expect(asText(value)).toBe(want)
  })
})

describe("checkFieldValue", () => {
  it.each([
    // Empty values
    ["undefined, optional", undefined, {}, null],
    ["undefined, required", undefined, { required: true }, "Required"],
    ["null, required", null, { required: true }, "Required"],
    ["empty string, required", "", { required: true }, "Required"],
    ["empty list, required", [], { required: true }, "Required"],
    ["empty string, optional email", "", { kind: "email" }, null],
    // Non-strings are not checked further
    ["false is a value", false, { required: true }, null],
    ["a list of choices", ["a"], { required: true, max: 0 }, null],
    ["a number", 5, { kind: "email" }, null],
    // Length
    ["at the limit", "abcde", { max: 5 }, null],
    ["over the limit", "abcdef", { max: 5 }, "At most 5 characters"],
    ["max 0 means no limit", "abcdef", { max: 0 }, null],
    // Email
    ["an email", "ada@example.com", { kind: "email" }, null],
    ["an email with plus", "ada+x@mail.example.co", { kind: "email" }, null],
    ["no domain dot", "ada@example", { kind: "email" }, "Not an email address"],
    ["no at", "ada.example.com", { kind: "email" }, "Not an email address"],
    ["with a space", "ada lovelace@example.com", { kind: "email" }, "Not an email address"],
    ["two ats", "a@b@c.com", { kind: "email" }, "Not an email address"],
    // URL
    ["an https link", "https://example.com/x", { kind: "url" }, null],
    ["an http link", "HTTP://example.com", { kind: "url" }, null],
    ["no scheme", "example.com", { kind: "url" }, "Not a link"],
    ["another scheme", "ftp://example.com", { kind: "url" }, "Not a link"],
    ["a scheme alone", "https://", { kind: "url" }, "Not a link"],
    ["a space inside", "https://exa mple.com", { kind: "url" }, "Not a link"],
    // Number
    ["an integer", "42", { kind: "number" }, null],
    ["a decimal", "-3.5", { kind: "number" }, null],
    ["an exponent", "1e3", { kind: "number" }, null],
    ["words", "forty", { kind: "number" }, "Not a number"],
    ["Infinity", "Infinity", { kind: "number" }, "Not a number"],
    ["trailing junk", "4x", { kind: "number" }, "Not a number"],
    // Plain text
    ["plain text", "anything", { kind: "text" }, null],
    // The length check comes first
    ["too long and bad", "x".repeat(10), { kind: "email", max: 5 }, "At most 5 characters"],
  ] as [string, unknown, Parameters<typeof checkFieldValue>[1], string | null][])(
    "%s",
    (_name, value, rules, want) => {
      expect(checkFieldValue(value, rules)).toBe(want)
    }
  )

  // Whitespace is empty: a required field of spaces is missing, and an
  // optional number field of spaces is blank, not the number 0.
  it("treats whitespace-only input as empty", () => {
    expect(checkFieldValue("   ", { required: true })).toBe("Required")
    expect(checkFieldValue("   ", { required: true, kind: "number" })).toBe("Required")
    expect(checkFieldValue("   ", { kind: "number" })).toBeNull()
  })
})
