import { describe, expect, it } from "vitest"
import { CATALOG, COMPONENT_TYPES, LIMITS, SUGGEST, componentSpec } from "./catalog"
import type { ComponentSpec, PropSpec } from "./catalog"

const specs = Object.entries(CATALOG) as [string, ComponentSpec][]

/** Every prop spec in the catalog, with a path for messages. */
function allProps(): [string, PropSpec][] {
  const out: [string, PropSpec][] = []
  const walk = (path: string, props: Record<string, PropSpec>) => {
    for (const [key, spec] of Object.entries(props)) {
      out.push([`${path}.${key}`, spec])
      if (spec.kind === "items") walk(`${path}.${key}[]`, spec.item)
      if (spec.kind === "object") walk(`${path}.${key}`, spec.props)
    }
  }
  for (const [type, spec] of specs) walk(type, spec.props)
  return out
}

describe("componentSpec", () => {
  it("finds every catalog component by its exact name", () => {
    for (const type of COMPONENT_TYPES) expect(componentSpec(type)).toBe(CATALOG[type])
  })

  it.each(["", "text", "TEXT", "Card", "Unknown", " Text"])("knows nothing of %j", (type) => {
    expect(componentSpec(type)).toBeUndefined()
  })

  // Regression, fixed (was src/lib/surface/catalog.ts:540): a plain object lookup, so names on
  // Object.prototype ("constructor", "toString", "hasOwnProperty") return a
  // function instead of undefined. normalizeLayout then crashes on them.
  it.each(["constructor", "toString", "hasOwnProperty", "__proto__"])(
    "knows nothing of the prototype name %j",
    (type) => {
      expect(componentSpec(type)).toBeUndefined()
    }
  )
})

describe("CATALOG", () => {
  it("is in COMPONENT_TYPES, PascalCase", () => {
    expect(COMPONENT_TYPES).toEqual(Object.keys(CATALOG))
    for (const type of COMPONENT_TYPES) expect(type).toMatch(/^[A-Z][A-Za-z]+$/)
  })

  it.each(specs)("%s is well formed", (_type, spec) => {
    expect(["content", "layout", "input", "action"]).toContain(spec.group)
    expect(spec.use).toMatch(/\.$/)
    if (spec.children) {
      expect(spec.children.min).toBeGreaterThanOrEqual(1)
      expect(spec.children.max).toBeGreaterThanOrEqual(spec.children.min)
    }
    if (spec.maxPerSurface !== undefined) expect(spec.maxPerSurface).toBeGreaterThan(0)
    // Layout components hold others; nothing else does except a Form.
    if (spec.group === "layout") expect(spec.children).toBeDefined()
  })

  it("gives every input a field and a value kind", () => {
    for (const [type, spec] of specs) {
      if (spec.group !== "input" || type === "Form") continue
      expect(spec.value, type).toBeDefined()
      expect(spec.props.field, type).toMatchObject({ kind: "field", required: true })
      expect(spec.props.label, type).toMatchObject({ kind: "text", required: true })
    }
  })

  it.each(allProps())("%s has sane bounds", (_path, spec) => {
    switch (spec.kind) {
      case "text":
        expect(spec.max).toBeGreaterThan(0)
        break
      case "number":
        if (spec.min !== undefined && spec.max !== undefined) {
          expect(spec.max).toBeGreaterThanOrEqual(spec.min)
        }
        break
      case "enum":
        expect(spec.values.length).toBeGreaterThan(0)
        expect(new Set(spec.values).size).toBe(spec.values.length)
        break
      case "items":
        expect(spec.min).toBeGreaterThanOrEqual(0)
        expect(spec.max).toBeGreaterThanOrEqual(spec.min)
        expect(Object.keys(spec.item).length).toBeGreaterThan(0)
        break
      case "srcs":
      case "rows":
        expect(spec.max).toBeGreaterThan(0)
        break
      case "action":
        if (spec.only) expect(spec.only.length).toBeGreaterThan(0)
        break
    }
  })

  it("never lets a model style anything", () => {
    const styleWords = /^(color|colour|class|className|style|size|width|height|font|margin|padding|background)$/i
    for (const [path] of allProps()) {
      expect(path.split(/[.[\]]+/).pop()).not.toMatch(styleWords)
    }
  })

  it("keeps a form's submit to events, since it sends fields", () => {
    expect(CATALOG.Form.props.submit.props.action.only).toEqual(["event"])
  })

  it("keeps events off card and map buttons, which are not in a form", () => {
    expect(CATALOG.Cards.props.items.item.action.only).not.toContain("event")
    expect(CATALOG.Map.props.places.item.action.only).not.toContain("event")
  })

  it("bounds coordinates to the globe", () => {
    const place = CATALOG.Map.props.places.item
    expect([place.lat.min, place.lat.max]).toEqual([-90, 90])
    expect([place.lng.min, place.lng.max]).toEqual([-180, 180])
  })
})

describe("LIMITS", () => {
  it("is internally consistent", () => {
    expect(LIMITS.layoutBytes).toBeLessThan(LIMITS.dataBytes)
    expect(LIMITS.value).toBeLessThan(LIMITS.label)
    expect(LIMITS.label).toBeLessThan(LIMITS.detail)
    expect(LIMITS.detail).toBeLessThan(LIMITS.text)
    expect(LIMITS.text).toBeLessThan(LIMITS.fieldText)
    expect(LIMITS.depth).toBeGreaterThanOrEqual(2)
  })

  it("caps the largest container below the node limit", () => {
    for (const [type, spec] of specs) {
      if (spec.children) expect(spec.children.max, type).toBeLessThan(LIMITS.nodes)
    }
  })
})

describe("SUGGEST", () => {
  it.each(Object.entries(SUGGEST))("%s points at a real component (%s)", (wrong, right) => {
    expect(componentSpec(right), right).toBeDefined()
    // A suggestion for a name that is itself valid would never be shown.
    expect(Object.hasOwn(CATALOG, wrong), wrong).toBe(false)
  })
})
