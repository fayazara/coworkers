import { describe, expect, it } from "vitest"
import {
  getAt,
  isBind,
  isPointer,
  parsePointer,
  progressValue,
  resolve,
  setAt,
} from "./pointer"

describe("parsePointer", () => {
  it.each([
    ["/a", ["a"]],
    ["/a/b/0", ["a", "b", "0"]],
    ["/", [""]],
    ["//", ["", ""]],
    ["/a~1b", ["a/b"]],
    ["/a~0b", ["a~b"]],
    // RFC 6901 §4: ~1 is decoded before ~0, so "~01" is "~1", not "/".
    ["/~01", ["~1"]],
    ["/~00", ["~0"]],
    ["/~0~1", ["~/"]],
    ["/ spaced key ", [" spaced key "]],
    ["/ünï/€", ["ünï", "€"]],
  ])("%j → %j", (pointer, tokens) => {
    expect(parsePointer(pointer)).toEqual(tokens)
  })
})

describe("isPointer", () => {
  it.each([
    "/a",
    "/a/b/0",
    "/",
    "/a~1b",
    "/items/-",
    "/" + "x".repeat(199),
    "/proto",
    "/__proto",
    "/a/prototypes",
  ])("accepts %j", (p) => {
    expect(isPointer(p)).toBe(true)
  })

  it.each([
    ["the whole document", ""],
    ["no leading slash", "a/b"],
    ["a URL", "https://x/y"],
    ["a fragment pointer", "#/a"],
    ["over 200 characters", "/" + "x".repeat(200)],
    ["__proto__", "/__proto__"],
    ["nested __proto__", "/a/__proto__/polluted"],
    ["constructor", "/constructor"],
    ["prototype", "/a/prototype"],
    ["constructor/prototype", "/constructor/prototype"],
    ["a number", 5],
    ["null", null],
    ["an object", { $bind: "/a" }],
    ["an array", ["/a"]],
  ])("rejects %s", (_name, p) => {
    expect(isPointer(p)).toBe(false)
  })
})

describe("getAt", () => {
  const data = {
    a: { b: [10, 20, { c: "deep" }] },
    "x/y": 1,
    "m~n": 2,
    "": "empty key",
    nil: null,
    zero: 0,
    no: false,
    s: "text",
  }

  it.each([
    ["/a/b/1", 20],
    ["/a/b/2/c", "deep"],
    ["/x~1y", 1],
    ["/m~0n", 2],
    ["/", "empty key"],
    ["/nil", null],
    ["/zero", 0],
    ["/no", false],
  ])("%j → %j", (pointer, want) => {
    expect(getAt(data, pointer)).toEqual(want)
  })

  it.each([
    ["a missing key", "/nope"],
    ["past a missing key", "/nope/deeper"],
    ["past null", "/nil/x"],
    ["past a string", "/s/length"],
    ["past a number", "/zero/x"],
    ["an array index out of range", "/a/b/3"],
    ["a leading-zero index", "/a/b/01"],
    ["a negative index", "/a/b/-1"],
    ["the append marker", "/a/b/-"],
    ["a fractional index", "/a/b/1.0"],
    ["an array's length", "/a/b/length"],
    ["an inherited method", "/toString"],
    ["hasOwnProperty", "/hasOwnProperty"],
    ["__proto__", "/__proto__"],
  ])("is undefined for %s", (_name, pointer) => {
    expect(getAt(data, pointer)).toBeUndefined()
  })

  it("reads from arrays at the root", () => {
    expect(getAt(["a", "b"], "/1")).toBe("b")
  })
})

describe("setAt", () => {
  it("writes immutably and shares untouched branches", () => {
    const data = { a: { b: [1, 2] }, other: { keep: true } }
    const next = setAt(data, "/a/b/1", 3)!
    expect(next).toEqual({ a: { b: [1, 3] }, other: { keep: true } })
    expect(data.a.b).toEqual([1, 2])
    expect(next.other).toBe(data.other)
    expect(next.a).not.toBe(data.a)
  })

  it.each([
    ["creates missing objects", {}, "/a/b/c", 1, { a: { b: { c: 1 } } }],
    ["replaces null with an object", { a: null }, "/a/b", 1, { a: { b: 1 } }],
    ["writes escaped keys", {}, "/a~1b/c~0d", 1, { "a/b": { "c~d": 1 } }],
    ["writes the empty key", {}, "/", 1, { "": 1 }],
    ["appends with -", { l: [1] }, "/l/-", 2, { l: [1, 2] }],
    ["appends at length", { l: [1] }, "/l/1", 2, { l: [1, 2] }],
    ["creates an object inside an appended item", { l: [] }, "/l/-/x", 1, { l: [{ x: 1 }] }],
    ["writes inside an existing item", { l: [{ x: 1 }] }, "/l/0/y", 2, { l: [{ x: 1, y: 2 }] }],
    ["replaces a leaf string", { s: "old" }, "/s", "new", { s: "new" }],
    ["replaces a leaf with an object", { s: "old" }, "/s", { n: 1 }, { s: { n: 1 } }],
    ["deletes a key with null", { a: 1, b: 2 }, "/a", null, { b: 2 }],
    ["deletes an array item with null", { l: [1, 2, 3] }, "/l/1", null, { l: [1, 3] }],
    ["deleting a missing key is a no-op", { a: 1 }, "/b", null, { a: 1 }],
    ["deleting past the end is a no-op", { l: [1] }, "/l/-", null, { l: [1] }],
    ["writes false and 0 as values", {}, "/f", false, { f: false }],
  ])("%s", (_name, data, pointer, value, want) => {
    expect(setAt(data as Record<string, unknown>, pointer, value)).toEqual(want)
  })

  it.each([
    ["through a string", { s: "text" }, "/s/x"],
    ["through a number", { n: 1 }, "/n/x"],
    ["through a boolean", { b: true }, "/b/x"],
    ["past the end of an array", { l: [1] }, "/l/2"],
    ["at a leading-zero index", { l: [1, 2] }, "/l/01"],
    ["at a non-numeric array key", { l: [1] }, "/l/x"],
    ["at a negative index", { l: [1] }, "/l/-1"],
    ["to __proto__", {}, "/__proto__/polluted"],
    ["to constructor.prototype", {}, "/constructor/prototype/polluted"],
    ["with a non-pointer", {}, "a"],
    ["with the empty pointer", {}, ""],
  ])("refuses to write %s", (_name, data, pointer) => {
    expect(setAt(data as Record<string, unknown>, pointer, 1)).toBeNull()
  })

  it("never pollutes Object.prototype", () => {
    setAt({}, "/__proto__/polluted", true)
    setAt({}, "/constructor/prototype/polluted", true)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("does not change the input when it refuses", () => {
    const data = { s: "text", l: [1] }
    setAt(data, "/s/x", 1)
    setAt(data, "/l/9", 1)
    expect(data).toEqual({ s: "text", l: [1] })
  })
})

describe("isBind and resolve", () => {
  it.each([
    [{ $bind: "/a" }, true],
    [{ $bind: "" }, true],
    [{ $bind: 1 }, false],
    [{ bind: "/a" }, false],
    [[{ $bind: "/a" }], false],
    ["/a", false],
    [null, false],
    [undefined, false],
  ])("isBind(%j) → %s", (value, want) => {
    expect(isBind(value)).toBe(want)
  })

  it("passes literals through and follows bindings", () => {
    const data = { price: "$9", list: [1] }
    expect(resolve("literal", data)).toBe("literal")
    expect(resolve(5, data)).toBe(5)
    expect(resolve({ other: 1 }, data)).toEqual({ other: 1 })
    expect(resolve({ $bind: "/price" }, data)).toBe("$9")
    expect(resolve({ $bind: "/list" }, data)).toBe(data.list)
    expect(resolve({ $bind: "/missing" }, data)).toBeUndefined()
  })
})

describe("progressValue", () => {
  const step = (state: string) => ({ label: state, state })
  it.each([
    ["a fraction", 0.4, 0.4],
    ["zero", 0, 0],
    ["one", 1, 1],
    ["over one clamps", 1.5, 1],
    ["below zero clamps", -0.2, 0],
    ["NaN", NaN, null],
    ["Infinity", Infinity, null],
    ["a numeric string", "0.5", null],
    ["no value", undefined, null],
    ["an empty list", [], null],
    ["all pending", [step("pending"), step("active")], 0],
    ["half done", [step("done"), step("pending")], 0.5],
    ["skipped counts as settled", [step("done"), step("skipped"), step("failed"), step("active")], 0.5],
    ["all done", [step("done"), step("done")], 1],
    ["junk items count as unsettled", [step("done"), null, 5, "done"], 0.25],
  ])("%s", (_name, value, want) => {
    expect(progressValue(value)).toBe(want)
  })
})
