import { describe, expect, it } from "vitest"
import { CATALOG, LIMITS } from "./catalog"
import {
  bindingsOf,
  cleanText,
  fieldsUnder,
  normalizeData,
  normalizeItemValues,
  normalizeLayout,
  normalizeRowValues,
  safeSrc,
  safeUrl,
} from "./normalize"
import type { SurfaceNode } from "./types"

const paths = (list: { path: string }[]) => list.map((p) => p.path)

/** Normalize a single component and return it with what was said about it. */
function one(component: Record<string, unknown>) {
  const out = normalizeLayout([component])
  return { ...out, node: out.value.nodes[out.value.root[0]] }
}

describe("safeUrl", () => {
  it.each([
    ["https://example.com", "https://example.com"],
    ["http://example.com/a?b=c#d", "http://example.com/a?b=c#d"],
    ["  https://example.com  ", "https://example.com"],
    ["HTTPS://EXAMPLE.COM", "HTTPS://EXAMPLE.COM"],
    ["https://例え.jp/パス", "https://例え.jp/パス"],
  ])("keeps %j", (url, want) => {
    expect(safeUrl(url)).toBe(want)
  })

  it.each([
    ["javascript:", "javascript:alert(1)"],
    ["javascript: disguised", " JavaScript:alert(1)"],
    ["data:", "data:text/html,<script>alert(1)</script>"],
    ["protocol-relative", "//evil.example"],
    ["relative", "/path"],
    ["ftp", "ftp://example.com"],
    ["a scheme alone", "https://"],
    ["a broken host", "https://exa mple.com"],
    ["empty", ""],
    ["a number", 5],
    ["an object", { url: "https://x.y" }],
    ["null", null],
  ])("drops %s", (_name, url) => {
    expect(safeUrl(url)).toBeUndefined()
  })
})

describe("safeSrc", () => {
  it.each([
    ["an https URL", "https://img.example/a.png", "https://img.example/a.png"],
    ["a file path", "shots/home.png", "shots/home.png"],
    ["a rooted file path", "/shots/home.png", "shots/home.png"],
    ["many leading slashes", "///shots/a.png", "shots/a.png"],
    ["a path with spaces", "my shots/a b.png", "my shots/a b.png"],
    ["a dotted name", "a.b.c.png", "a.b.c.png"],
    ["padding", "  a.png  ", "a.png"],
  ])("keeps %s", (_name, src, want) => {
    expect(safeSrc(src)).toBe(want)
  })

  it.each([
    ["an http URL", "http://img.example/a.png"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:image/png;base64,AAAA"],
    ["climbing out", "../secrets.png"],
    ["climbing out midway", "shots/../../x.png"],
    ["a hidden file", ".env"],
    ["a backslash", "shots\\a.png"],
    ["a query", "a.png?x=1"],
    ["only slashes", "///"],
    ["empty", ""],
    ["a broken https URL", "https://"],
    ["a number", 7],
  ])("drops %s", (_name, src) => {
    expect(safeSrc(src)).toBeUndefined()
  })
})

describe("cleanText", () => {
  it.each([
    ["trims", "  hi  ", 10, "hi"],
    ["keeps text at the limit", "abcde", 5, "abcde"],
    ["cuts with an ellipsis within the limit", "abcdef", 5, "abcd…"],
    ["does not leave a space before the ellipsis", "abc defgh", 5, "abc…"],
    ["reads numbers", 42, 10, "42"],
    ["reads zero", 0, 10, "0"],
  ])("%s", (_name, value, max, want) => {
    const out = cleanText(value, max)
    expect(out).toBe(want)
    expect(out!.length).toBeLessThanOrEqual(max)
  })

  it.each([
    ["empty", ""],
    ["whitespace", " \n\t "],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["a boolean", true],
    ["an object", { text: "x" }],
    ["an array", ["x"]],
    ["null", null],
  ])("is undefined for %s", (_name, value) => {
    expect(cleanText(value, 10)).toBeUndefined()
  })
})

describe("normalizeRowValues", () => {
  it("reads cells as text or { text, url, tone }", () => {
    expect(
      normalizeRowValues([
        ["Plan", 12, { text: "Site", url: "https://x.example", tone: "good" }],
      ])
    ).toEqual([
      ["Plan", "12", { text: "Site", url: "https://x.example", tone: "good" }],
    ])
  })

  it("drops what it cannot show, without dropping the cell", () => {
    expect(
      normalizeRowValues([
        [{ text: "A", url: "javascript:alert(1)", tone: "red" }, null, { url: "https://x.example" }],
      ])
    ).toEqual([[{ text: "A" }, "", { text: "", url: "https://x.example" }]])
  })

  it("skips rows that are not lists, and empty rows", () => {
    expect(normalizeRowValues([["a"], "row", null, {}, [], ["b"]])).toEqual([["a"], ["b"]])
  })

  it("keeps at most six cells", () => {
    expect(normalizeRowValues([[1, 2, 3, 4, 5, 6, 7, 8]])[0]).toHaveLength(6)
  })

  it("caps cell text", () => {
    const [[cell]] = normalizeRowValues([["x".repeat(500)]])
    expect((cell as string).length).toBe(LIMITS.label)
  })

  it.each([undefined, null, "rows", { 0: ["a"] }])("is empty for %j", (raw) => {
    expect(normalizeRowValues(raw)).toEqual([])
  })
})

describe("normalizeItemValues", () => {
  const listItem = CATALOG.List.props.items
  it("cleans data-bound items with the item's spec", () => {
    expect(
      normalizeItemValues(
        [
          { label: " One ", url: "javascript:x", extra: 1 },
          { label: "Two", tone: "good", image: "../x.png" },
          { value: "no label" },
          "not an item",
          null,
        ],
        listItem
      )
    ).toEqual([{ label: "One" }, { label: "Two", tone: "good" }])
  })

  it("keeps at most the spec's max", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ label: `#${i}` }))
    expect(normalizeItemValues(many, listItem)).toHaveLength(listItem.max)
  })

  it.each([undefined, null, "x", { label: "a" }])("is empty for %j", (raw) => {
    expect(normalizeItemValues(raw, listItem)).toEqual([])
  })
})

describe("fieldsUnder", () => {
  const nodes: Record<string, SurfaceNode> = {
    s: { id: "s", type: "Section", props: {}, children: ["a", "t", "inner", "ghost"] },
    a: { id: "a", type: "TextField", props: { field: "/a" } },
    t: { id: "t", type: "Text", props: { text: "x" } },
    inner: { id: "inner", type: "Section", props: {}, children: ["b"] },
    b: { id: "b", type: "Toggle", props: { field: "/b" } },
    c: { id: "c", type: "Toggle", props: { field: "/c" } },
  }
  it("walks children in order and skips missing ids", () => {
    expect(fieldsUnder(["s", "c", "nope"], nodes)).toEqual(["/a", "/b", "/c"])
    expect(fieldsUnder([], nodes)).toEqual([])
  })
})

describe("normalizeData", () => {
  it("is empty and fine without data", () => {
    expect(normalizeData(undefined)).toEqual({ value: {}, problems: [], warnings: [] })
  })

  it.each([
    ["null", null],
    ["a list", [1, 2]],
    ["a string", '{"a":1}'],
    ["a number", 1],
  ])("rejects %s", (_name, input) => {
    const out = normalizeData(input)
    expect(out.value).toEqual({})
    expect(out.problems).toEqual([{ path: "/data", message: "data is a JSON object." }])
  })

  it("reports problems at the path it is given", () => {
    expect(paths(normalizeData([], "/patch/data").problems)).toEqual(["/patch/data"])
  })

  it("rejects what JSON cannot hold", () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(normalizeData(cyclic).problems[0].message).toBe("data must be plain JSON.")
    expect(normalizeData({ big: 1n }).problems[0].message).toBe("data must be plain JSON.")
  })

  it("returns a plain JSON copy", () => {
    const input = {
      when: new Date("2026-12-09T00:00:00Z"),
      fn: () => 1,
      nothing: undefined,
      nan: NaN,
      list: [1, undefined],
    }
    const out = normalizeData(input)
    expect(out.problems).toEqual([])
    expect(out.value).toEqual({
      when: "2026-12-09T00:00:00.000Z",
      nan: null,
      list: [1, null],
    })
    expect(out.value).not.toBe(input)
  })

  it("drops a __proto__ key without touching the prototype", () => {
    const input = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}')
    const out = normalizeData(input)
    expect(out.value.ok).toBe(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(out.value)).toBe(Object.prototype)
  })

  it("flags data over the limit, but still returns it", () => {
    const out = normalizeData({ blob: "x".repeat(LIMITS.dataBytes) })
    expect(out.problems[0].message).toBe("data is over 32 KB. Show fewer items.")
    expect(out.value.blob).toHaveLength(LIMITS.dataBytes)
  })
})

describe("bindingsOf", () => {
  it("finds bindings at any depth of any node's props", () => {
    const { value } = normalizeLayout([
      { type: "Stats", items: [{ label: "A", value: { $bind: "/a" }, detail: { $bind: "/d" } }] },
      { type: "List", items: { $bind: "/list" } },
      { type: "Text", text: "plain" },
    ])
    expect(bindingsOf(value).sort()).toEqual(["/a", "/d", "/list"])
  })

  it("is empty for an empty layout", () => {
    expect(bindingsOf({ root: [], nodes: {} })).toEqual([])
  })
})

describe("normalizeLayout: the shape of the input", () => {
  it("treats a missing layout as empty and silent", () => {
    expect(normalizeLayout(undefined)).toEqual({
      value: { root: [], nodes: {} },
      problems: [],
      warnings: [],
    })
  })

  it.each([
    ["null", null],
    ["an object", { type: "Text", text: "x" }],
    ["a string", "[]"],
    ["a number", 3],
  ])("rejects %s", (_name, input) => {
    const out = normalizeLayout(input)
    expect(out.value.root).toEqual([])
    expect(out.problems).toEqual([{ path: "/layout", message: "layout is a list of components." }])
  })

  it("skips junk entries and half-written ones silently", () => {
    const out = normalizeLayout([null, 5, "Text", [], {}, { type: 7 }, { text: "no type yet" }])
    expect(out.value.root).toEqual([])
    expect(out.problems).toEqual([])
  })

  it("names an unknown component and suggests one", () => {
    const out = normalizeLayout([{ type: "Grid" }, { type: "Blink" }])
    expect(out.problems).toEqual([
      { path: "/layout/0/type", message: 'Unknown component "Grid". Use Cards.' },
      { path: "/layout/1/type", message: 'Unknown component "Blink".' },
    ])
  })

  it("is case sensitive about component names", () => {
    expect(paths(normalizeLayout([{ type: "text", text: "x" }]).problems)).toEqual([
      "/layout/0/type",
    ])
  })

  // Regression, fixed (was src/lib/surface/normalize.ts:478 via catalog.ts:540): componentSpec
  // returns Object.prototype members for names like "constructor", so a
  // model writing { type: "constructor" } makes normalizeLayout throw
  // (Object.entries(undefined)) instead of reporting an unknown component.
  it.each(["constructor", "toString", "hasOwnProperty"])(
    "reports %j as unknown instead of throwing",
    (type) => {
      const out = normalizeLayout([{ type }])
      expect(paths(out.problems)).toEqual(["/layout/0/type"])
    }
  )
})

describe("normalizeLayout: ids", () => {
  it("numbers nodes by position, children after their parent", () => {
    const { value } = normalizeLayout([
      { type: "Text", text: "a" },
      {
        type: "Section",
        children: [{ type: "Text", text: "b" }, { type: "Split", children: [{ type: "Text", text: "c" }, { type: "Text", text: "d" }] }],
      },
    ])
    expect(value.root).toEqual(["n0", "n1"])
    expect(value.nodes.n1.children).toEqual(["n1-0", "n1-1"])
    expect(value.nodes["n1-1"].children).toEqual(["n1-1-0", "n1-1-1"])
  })

  it("keeps the bot's ids and numbers children from them", () => {
    const { value } = normalizeLayout([
      { id: "box", type: "Section", children: [{ type: "Text", text: "x" }] },
    ])
    expect(value.root).toEqual(["box"])
    expect(value.nodes.box.children).toEqual(["box-0"])
  })

  it.each([
    ["uppercase", "Box"],
    ["a space", "my box"],
    ["an underscore", "my_box"],
    ["a leading dash", "-box"],
    ["too long", "x".repeat(33)],
    ["a number", 7],
    ["empty", ""],
    ["__proto__", "__proto__"],
  ])("replaces an id with %s and warns", (_name, id) => {
    const { value, warnings } = normalizeLayout([{ id, type: "Text", text: "x" }])
    expect(value.root).toEqual(["n0"])
    expect(warnings).toEqual([
      { path: "/layout/0/id", message: "Ids are lowercase letters, digits and -; replaced." },
    ])
  })

  it("accepts a 32-character id", () => {
    const id = "a".repeat(32)
    expect(normalizeLayout([{ id, type: "Text", text: "x" }]).value.root).toEqual([id])
  })

  it("rejects an id used twice, including one that collides with an automatic id", () => {
    const out = normalizeLayout([
      { id: "a", type: "Text", text: "1" },
      { id: "a", type: "Text", text: "2" },
      { id: "n3", type: "Text", text: "3" },
      { type: "Text", text: "4" },
    ])
    expect(out.problems).toEqual([
      { path: "/layout/1/id", message: 'The id "a" is used twice.' },
      { path: "/layout/3/id", message: 'The id "n3" is used twice.' },
    ])
    expect(out.value.root).toEqual(["a", "n3"])
  })

  // Regression, fixed (was src/lib/surface/normalize.ts:519): `layout.nodes` is a plain {}, so
  // the valid id "constructor" finds Object.prototype.constructor and is
  // reported as "used twice" on its first use.
  it("accepts the id \"constructor\"", () => {
    const out = normalizeLayout([{ id: "constructor", type: "Text", text: "x" }])
    expect(out.problems).toEqual([])
    expect(out.value.root).toEqual(["constructor"])
  })
})

describe("normalizeLayout: limits", () => {
  it(`allows ${LIMITS.nodes} components and rejects more, once`, () => {
    const texts = (n: number) => Array.from({ length: n }, (_, i) => ({ type: "Text", text: `${i}` }))
    expect(normalizeLayout(texts(LIMITS.nodes)).problems).toEqual([])
    const over = normalizeLayout(texts(LIMITS.nodes + 5))
    expect(over.value.root).toHaveLength(LIMITS.nodes)
    expect(paths(over.problems)).toEqual([`/layout/${LIMITS.nodes}`])
  })

  it(`allows ${LIMITS.depth} levels of nesting and rejects deeper`, () => {
    const nest = (levels: number): Record<string, unknown> =>
      levels === 1
        ? { type: "Text", text: "leaf" }
        : { type: "Section", children: [nest(levels - 1)] }
    expect(normalizeLayout([nest(LIMITS.depth)]).problems).toEqual([])
    const deep = normalizeLayout([nest(LIMITS.depth + 1)])
    expect(deep.problems.map((p) => p.message)).toContain(
      `Nested too deep: at most ${LIMITS.depth} levels.`
    )
  })

  it("drops extra Forms past the per-surface cap with a warning", () => {
    const form = () => ({
      type: "Form",
      submit: { label: "Go", action: { event: "go" } },
      children: [{ type: "Toggle", label: "On", field: "/on" }],
    })
    const out = normalizeLayout([form(), form(), form()])
    expect(out.value.root).toEqual(["n0", "n1"])
    expect(out.warnings.map((w) => w.message)).toContain("At most 2 Form per surface; dropped.")
  })

  it("rejects a layout too big to store", () => {
    const rows = Array.from({ length: 50 }, () =>
      Array.from({ length: 6 }, () => "x".repeat(LIMITS.label))
    )
    const out = normalizeLayout([
      { type: "Table", columns: [{ label: "A" }, { label: "B" }], rows },
    ])
    expect(out.problems).toEqual([
      { path: "/layout", message: "The layout is too big. Put long lists in data and bind them." },
    ])
  })
})

describe("normalizeLayout: children", () => {
  it("drops children past the max with a warning", () => {
    const kids = Array.from({ length: 10 }, (_, i) => ({ type: "Text", text: `${i}` }))
    const out = one({ type: "Section", children: kids })
    expect(out.node.children).toHaveLength(8)
    expect(out.warnings).toEqual([
      { path: "/layout/0/children", message: "Section holds at most 8; the rest are dropped." },
    ])
  })

  it.each([
    ["no children", { type: "Section" }, "Section needs at least 1 component in children."],
    ["one side of a Split", { type: "Split", children: [{ type: "Text", text: "a" }] }, "Split needs exactly 2 components in children."],
    ["only invalid children", { type: "Section", children: [{ type: "Nope" }] }, "Section needs at least 1 component in children."],
  ])("rejects %s", (_name, component, message) => {
    expect(one(component).problems.map((p) => p.message)).toContain(message)
  })

  it("warns about children on a component that has none", () => {
    const out = one({ type: "Text", text: "x", children: [{ type: "Text", text: "y" }] })
    expect(out.warnings).toEqual([
      { path: "/layout/0/children", message: "Text has no children; dropped." },
    ])
    expect(out.value.nodes["n0-0"]).toBeUndefined()
  })
})

describe("normalizeLayout: props", () => {
  it("requires required props", () => {
    const out = one({ type: "Text" })
    expect(out.problems).toEqual([{ path: "/layout/0/text", message: '"text" is required.' }])
    expect(out.node).toBeUndefined()
  })

  it.each([
    ["an empty string", ""],
    ["whitespace", "   "],
    ["an object", { value: "x" }],
    ["a list", ["x"]],
    ["null", null],
  ])("treats %s as a missing required text", (_name, text) => {
    expect(paths(one({ type: "Text", text }).problems)).toEqual(["/layout/0/text"])
  })

  it("cuts long text with a warning", () => {
    const out = one({ type: "Text", text: "x".repeat(LIMITS.text + 50) })
    expect((out.node.props.text as string).length).toBe(LIMITS.text)
    expect(out.warnings[0].message).toBe(`Longer than ${LIMITS.text} characters; cut.`)
  })

  it("reads numbers from strings and clamps them", () => {
    expect(one({ type: "Progress", label: "L", value: "0.5" }).node.props.value).toBe(0.5)
    expect(one({ type: "Progress", label: "L", value: 7 }).node.props.value).toBe(1)
    expect(one({ type: "Progress", label: "L", value: -1 }).node.props.value).toBe(0)
    expect(one({ type: "Progress", label: "L", value: "half" }).node.props).not.toHaveProperty("value")
    expect(one({ type: "Progress", label: "L", value: NaN }).node.props).not.toHaveProperty("value")
    expect(one({ type: "Embed", url: "https://youtu.be/x", start: 1e9 }).node.props.start).toBe(86400)
  })

  it("reads booleans from true/false and their strings only", () => {
    const toggle = (multiline: unknown) =>
      one({ type: "TextField", label: "L", field: "/f", multiline }).node.props.multiline
    expect(toggle(true)).toBe(true)
    expect(toggle("true")).toBe(true)
    expect(toggle("false")).toBe(false)
    expect(toggle(1)).toBeUndefined()
    expect(toggle("yes")).toBeUndefined()
  })

  it("drops enum values outside the list", () => {
    const out = one({ type: "Text", text: "x", role: "heading" })
    expect(out.node.props).not.toHaveProperty("role")
    expect(out.warnings[0]).toEqual({
      path: "/layout/0/role",
      message: "Use one of body, subtle, label; dropped.",
    })
  })

  it("drops a binding on a prop that cannot be bound", () => {
    const out = one({ type: "List", title: { $bind: "/t" }, items: [{ label: "a" }] })
    expect(out.node.props).not.toHaveProperty("title")
    expect(out.warnings).toEqual([
      { path: "/layout/0/title", message: "This prop cannot be bound; dropped." },
    ])
  })

  it.each(["price", "/__proto__/x", "", "https://x"])(
    "rejects the binding %j, which is not a safe pointer",
    (pointer) => {
      const out = one({ type: "Text", text: { $bind: pointer } })
      expect(paths(out.problems)).toEqual(["/layout/0/text"])
      expect(out.problems[0].message).toContain("is not a JSON Pointer")
    }
  )

  it("keeps only the binding, not extra keys beside it", () => {
    expect(one({ type: "Text", text: { $bind: "/t", junk: 1 } }).node.props.text).toEqual({ $bind: "/t" })
  })

  it("warns about unknown props, but not type, id or children", () => {
    const out = one({ id: "x", type: "Section", style: "bold", children: [{ type: "Text", text: "a" }] })
    expect(out.warnings).toEqual([{ path: "/layout/0/style", message: 'Unknown prop "style"; dropped.' }])
  })

  it("keeps a list of image sources, wrapping a single one and dropping bad ones", () => {
    const place = (photos: unknown) =>
      one({ type: "Map", places: [{ label: "P", lat: 1, lng: 2, photos }] })
    const props = (out: ReturnType<typeof place>) =>
      (out.node.props.places as Record<string, unknown>[])[0]
    expect(props(place("https://a.example/1.jpg")).photos).toEqual(["https://a.example/1.jpg"])
    const mixed = place(["https://a.example/1.jpg", "javascript:x", "b.png", "c.png"])
    expect(props(mixed).photos).toEqual(["https://a.example/1.jpg", "b.png"])
    expect(mixed.warnings.map((w) => w.path)).toContain("/layout/0/places/0/photos")
    expect(props(place(["javascript:x"]))).not.toHaveProperty("photos")
  })

  it("needs the minimum number of items, and drops non-objects", () => {
    const out = one({
      type: "Choice",
      label: "Pick",
      field: "/pick",
      options: [{ label: "A", value: "a" }, "B", null],
    })
    expect(out.problems).toEqual([{ path: "/layout/0/options", message: "Needs at least 2 items." }])
  })

  it("drops items past the max with a warning", () => {
    const out = one({ type: "Stats", items: Array.from({ length: 6 }, (_, i) => ({ label: `${i}` })) })
    expect(out.node.props.items).toHaveLength(4)
    expect(out.warnings[0]).toEqual({ path: "/layout/0/items", message: "At most 4 items; the rest are dropped." })
  })

  it("does not repeat a nested required problem as the parent's", () => {
    const out = one({
      type: "Form",
      submit: { action: { event: "go" } },
      children: [{ type: "Toggle", label: "On", field: "/on" }],
    })
    expect(out.problems).toEqual([{ path: "/layout/0/submit/label", message: '"label" is required.' }])
  })

  it("caps table rows with a warning, and accepts bound rows", () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`${i}`])
    const out = one({ type: "Table", columns: [{ label: "A" }, { label: "B" }], rows })
    expect(out.node.props.rows).toHaveLength(50)
    expect(out.warnings[0].message).toBe("Only the first 50 rows are shown.")
    expect(
      one({ type: "Table", columns: [{ label: "A" }, { label: "B" }], rows: { $bind: "/rows" } }).node.props.rows
    ).toEqual({ $bind: "/rows" })
  })

  it("requires rows to be a list", () => {
    expect(
      paths(one({ type: "Table", columns: [{ label: "A" }, { label: "B" }], rows: "a,b" }).problems)
    ).toEqual(["/layout/0/rows"])
  })
})

describe("normalizeLayout: fields", () => {
  it.each([
    ["a pointer", "/reply/subject", "/reply/subject", false],
    ["a bare name", "subject", "/subject", true],
    ["a dotted name", "reply.subject", "/reply/subject", true],
    ["a dashed name", "first-name", "/first-name", true],
  ])("accepts %s", (_name, field, want, warned) => {
    const out = one({ type: "Toggle", label: "L", field })
    expect(out.problems).toEqual([])
    expect(out.node.props.field).toBe(want)
    expect(out.warnings.length > 0).toBe(warned)
  })

  it.each([
    ["words with spaces", "your name"],
    ["a name that reaches the prototype", "__proto__"],
    ["a dotted name that reaches the prototype", "a.constructor"],
    ["a name starting with a digit", "1st"],
    ["a number", 5],
    ["a binding", { $bind: "/x" }],
  ])("rejects %s", (_name, field) => {
    expect(paths(one({ type: "Toggle", label: "L", field }).problems)).toEqual(["/layout/0/field"])
  })
})

describe("normalizeLayout: actions", () => {
  const button = (action: unknown) => one({ type: "Actions", items: [{ label: "Go", action }] })
  const actionOf = (out: ReturnType<typeof button>) =>
    (out.node?.props.items as { action: unknown }[] | undefined)?.[0]?.action

  it.each([
    ["say", { say: "Watch it daily" }, { say: "Watch it daily" }],
    ["say, trimmed", { say: "  Yes please  " }, { say: "Yes please" }],
    ["link", { link: "https://example.com" }, { link: "https://example.com" }],
    ["event", { event: "send_reply" }, { event: "send_reply", fields: [] }],
    ["event with confirm", { event: "delete_all", confirm: "Delete all?" }, { event: "delete_all", fields: [], confirm: "Delete all?" }],
    ["event, trimmed", { event: " go " }, { event: "go", fields: [] }],
  ])("keeps a %s action", (_name, action, want) => {
    const out = button(action)
    expect(out.problems).toEqual([])
    expect(actionOf(out)).toEqual(want)
  })

  it.each([
    ["a string where any action fits", "send_reply", "/layout/0/items/0/action"],
    ["no kind", {}, "/layout/0/items/0/action"],
    ["two kinds", { say: "Hi", link: "https://x.example" }, "/layout/0/items/0/action"],
    ["an unsafe link", { link: "javascript:alert(1)" }, "/layout/0/items/0/action/link"],
    ["a camelCase event", { event: "sendReply" }, "/layout/0/items/0/action/event"],
    ["an event with spaces", { event: "send reply" }, "/layout/0/items/0/action/event"],
    ["an event starting with a digit", { event: "1go" }, "/layout/0/items/0/action/event"],
    ["a too-long event", { event: "a".repeat(33) }, "/layout/0/items/0/action/event"],
    ["a say ending in a colon", { say: "Add a task:" }, "/layout/0/items/0/action/say"],
    ["a say ending in an ellipsis", { say: "Tell me more…" }, "/layout/0/items/0/action/say"],
    ["a say ending in three dots", { say: "Tell me more..." }, "/layout/0/items/0/action/say"],
  ])("rejects %s", (_name, action, path) => {
    expect(paths(button(action).problems)).toContain(path)
  })

  it("treats an empty say as missing", () => {
    expect(paths(button({ say: "  " }).problems)).toEqual([
      "/layout/0/items/0/action",
      "/layout/0/items",
    ])
  })

  it("keeps only pointer fields, warning about the rest", () => {
    const out = button({ event: "go", fields: ["/a", "b", 5, "/__proto__"] })
    expect(actionOf(out)).toEqual({ event: "go", fields: ["/a"] })
    expect(paths(out.warnings)).toEqual([
      "/layout/0/items/0/action/fields/1",
      "/layout/0/items/0/action/fields/2",
      "/layout/0/items/0/action/fields/3",
    ])
  })

  it("only allows the kinds a slot permits", () => {
    const card = one({
      type: "Cards",
      items: [{ label: "Shoe", button: "Buy", action: { event: "buy" } }],
    })
    expect(card.problems.map((p) => p.message)).toContain('Use "say" or "link" here.')
  })

  it("reads a bare name as the event where only an event fits", () => {
    const out = one({
      type: "Form",
      submit: { label: "Send", action: "send_reply" },
      children: [{ type: "TextField", label: "Body", field: "/body" }],
    })
    expect(out.problems).toEqual([])
    expect((out.node.props.submit as { action: unknown }).action).toEqual({
      event: "send_reply",
      fields: ["/body"],
    })
    expect(out.warnings[0].path).toBe("/layout/0/submit/action")
  })

  it("fills event fields from the nearest form, keeping ones the bot named", () => {
    const { value } = normalizeLayout([
      {
        type: "Form",
        submit: { label: "Send", action: { event: "send" } },
        secondary: { label: "Draft", action: { event: "draft", fields: ["/title"] } },
        children: [
          { type: "TextField", label: "Title", field: "/title" },
          { type: "Section", children: [{ type: "Toggle", label: "Urgent", field: "/urgent" }] },
          { type: "Actions", items: [{ label: "Preview", action: { event: "preview" } }] },
        ],
      },
      { type: "Actions", items: [{ label: "Cancel", action: { event: "cancel" } }] },
    ])
    const n0 = value.nodes.n0.props as Record<string, { action: { fields?: string[] } }>
    expect(n0.submit.action.fields).toEqual(["/title", "/urgent"])
    expect(n0.secondary.action.fields).toEqual(["/title"])
    const inner = value.nodes["n0-2"].props.items as { action: { fields: string[] } }[]
    expect(inner[0].action.fields).toEqual(["/title", "/urgent"])
    const outer = value.nodes.n1.props.items as { action: { fields: string[] } }[]
    expect(outer[0].action.fields).toEqual([])
  })

  it("leaves say and link actions without fields", () => {
    const { value } = normalizeLayout([
      {
        type: "Form",
        submit: { label: "Send", action: { event: "send" } },
        secondary: { label: "Help", action: { link: "https://help.example" } },
        children: [{ type: "TextField", label: "T", field: "/t" }],
      },
    ])
    expect((value.nodes.n0.props.secondary as { action: unknown }).action).toEqual({
      link: "https://help.example",
    })
  })

  it("sends no form fields with a Steps tick, even inside a form", () => {
    const { value } = normalizeLayout([
      {
        type: "Form",
        submit: { label: "Send", action: { event: "send" } },
        children: [
          { type: "TextField", label: "T", field: "/t" },
          { type: "Steps", tick: { event: "tick" }, items: [{ label: "A", state: "pending" }] },
        ],
      },
    ])
    expect(value.nodes["n0-1"].props.tick).toEqual({ event: "tick", fields: [] })
  })
})

describe("normalizeLayout: hostile input", () => {
  it("never copies a __proto__ key onto props", () => {
    const raw = JSON.parse('[{"type":"Text","text":"x","__proto__":{"polluted":true}}]')
    const out = normalizeLayout(raw)
    expect(Object.getPrototypeOf(out.value.nodes.n0.props)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it("survives a very long run of streaming garbage", () => {
    const junk = Array.from({ length: 1000 }, (_, i) => (i % 2 ? { type: "Te" } : { type: "Text" }))
    const out = normalizeLayout(junk)
    expect(out.value.root).toEqual([])
  })
})
