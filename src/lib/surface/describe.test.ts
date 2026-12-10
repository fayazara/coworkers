import { describe, expect, it } from "vitest"
import { CATALOG, COMPONENT_TYPES } from "./catalog"
import { describeCatalog } from "./describe"

const text = describeCatalog()
const lines = text.split("\n")
const lineFor = (type: string) => {
  const found = lines.filter((l) => l.startsWith(`- ${type}: `))
  expect(found, type).toHaveLength(1)
  return found[0]
}

describe("describeCatalog", () => {
  it("lists every component exactly once, under its group's heading, in order", () => {
    const headings = lines.filter((l) => !l.startsWith("- "))
    expect(headings).toEqual(["Content:", "Layout:", "Inputs:", "Buttons:"])
    const groupOf: Record<string, string> = {
      "Content:": "content",
      "Layout:": "layout",
      "Inputs:": "input",
      "Buttons:": "action",
    }
    let group = ""
    const seen: string[] = []
    for (const line of lines) {
      if (!line.startsWith("- ")) {
        group = groupOf[line]
        continue
      }
      const type = line.slice(2, line.indexOf(":"))
      expect(CATALOG[type as keyof typeof CATALOG].group, type).toBe(group)
      seen.push(type)
    }
    expect(seen.sort()).toEqual([...COMPONENT_TYPES].sort())
  })

  it("is stable between calls", () => {
    expect(describeCatalog()).toBe(text)
  })

  it("starts each line with the component's use", () => {
    for (const type of COMPONENT_TYPES) {
      expect(lineFor(type)).toContain(`- ${type}: ${CATALOG[type].use}`)
    }
  })

  it("marks required props with * and bindable ones with ~", () => {
    const callout = lineFor("Callout")
    expect(callout).toContain("text*~;")
    expect(callout).toMatch(/Props: title; /)
    // Items and rows can always be bound whole.
    expect(lineFor("Table")).toContain("columns*~ (2-6 of {")
    expect(lineFor("Table")).toContain("rows*~ (")
    // A required, unbindable prop.
    expect(lineFor("Image")).toContain("alt*;")
    expect(lineFor("Image")).toContain("src*~ (")
  })

  it("describes item shapes with their counts and nested props", () => {
    expect(lineFor("Actions")).toContain(
      "items*~ (1-3 of { label*, action* (action), emphasis (primary|quiet) })"
    )
  })

  it("lists enum values, folding them into a description that names them all", () => {
    expect(lineFor("TextField")).toContain("kind (text|email|number|url)")
    // The desc names every value, so it stands alone.
    expect(lineFor("Text")).toContain("role (body (default), subtle, or label for a small heading)")
    // The desc does not name them, so the values come first.
    expect(lineFor("Table")).toContain("align (start|end: end for numbers)")
  })

  it("says which actions fit where", () => {
    expect(lineFor("Form")).toContain("submit* ({ label*, action* (event action) })")
    expect(lineFor("Form")).toContain("secondary ({ label*, action* (action) })")
    expect(lineFor("Steps")).toMatch(/tick \(event action: /)
  })

  it("explains fields as pointers", () => {
    expect(lineFor("Toggle")).toContain('field* (pointer into data, like "/reply/subject")')
  })

  it("gives children counts, as one number when fixed", () => {
    expect(lineFor("Section")).toContain("children* (1-8 components)")
    expect(lineFor("Split")).toContain("children* (2 components)")
    expect(lineFor("Form")).toMatch(/children\* \(1-10 components\)\.$/)
  })

  it("ends every component line with a full stop", () => {
    for (const type of COMPONENT_TYPES) expect(lineFor(type)).toMatch(/\.$/)
  })
})
