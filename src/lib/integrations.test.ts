import { describe, expect, it } from "vitest"
import { sameEndpoint } from "./choices"
import {
  INTEGRATIONS,
  INTEGRATION_CATEGORIES,
  integrationFor,
  integrationHeaders,
} from "./integrations"
import type { Integration } from "./integrations"

describe("the catalog", () => {
  it("has unique ids, made of lowercase slugs", () => {
    const ids = INTEGRATIONS.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })

  it("never lists one endpoint twice, so a connection maps to one entry", () => {
    for (const [i, a] of INTEGRATIONS.entries()) {
      for (const b of INTEGRATIONS.slice(i + 1)) {
        expect(sameEndpoint(a.url, b.url), `${a.id} vs ${b.id}`).toBe(false)
      }
    }
  })

  it.each(INTEGRATIONS.map((i) => [i.id, i] as const))(
    "%s is well formed",
    (_id, i) => {
      expect(INTEGRATION_CATEGORIES).toContain(i.category)
      expect(new URL(i.url).protocol).toBe("https:")
      expect(new URL(i.docs).protocol).toBe("https:")
      expect(i.site).not.toMatch(/^https?:|\//)
      expect(i.name.trim()).toBe(i.name)
      expect(i.description).toMatch(/\.$/)
      if (i.auth === "key") expect(i.key, "a key integration needs key").toBeDefined()
      if (i.key) {
        expect(i.key.header).toMatch(/^[A-Za-z][A-Za-z0-9-]*$/)
        expect(new URL(i.key.getKey).protocol).toBe("https:")
      }
      // Registry entries come from mcp-registry.ts, not from this list.
      expect(i.registry).toBeUndefined()
    }
  )

  it("lists categories without the registry-only one", () => {
    expect(INTEGRATION_CATEGORIES).not.toContain("MCP Registry")
    expect(new Set(INTEGRATION_CATEGORIES).size).toBe(INTEGRATION_CATEGORIES.length)
  })
})

describe("integrationFor", () => {
  it.each([
    ["exact", "https://mcp.linear.app/mcp", "linear"],
    ["trailing slash added", "https://mcp.linear.app/mcp/", "linear"],
    ["trailing slash removed", "https://mcp.tavily.com/mcp", "tavily"],
    ["host case", "https://MCP.Linear.App/mcp", "linear"],
    ["default port", "https://mcp.linear.app:443/mcp", "linear"],
    ["a bare origin entry", "https://mcp.socket.dev", "socket"],
  ])("matches %s", (_name, url, id) => {
    expect(integrationFor(url)?.id).toBe(id)
  })

  it.each([
    ["another path", "https://mcp.linear.app/sse"],
    ["another scheme", "http://mcp.linear.app/mcp"],
    ["another host", "https://mcp.linear.app.evil.example/mcp"],
    ["a query", "https://mcp.linear.app/mcp?x=1"],
    ["not a URL", "linear"],
    ["empty", ""],
  ])("does not match %s", (_name, url) => {
    expect(integrationFor(url)).toBeUndefined()
  })
})

describe("integrationHeaders", () => {
  const base: Integration = {
    id: "t",
    name: "T",
    description: "T.",
    category: "Developer tools",
    site: "t.dev",
    docs: "https://t.dev/docs",
    url: "https://mcp.t.dev/mcp",
    auth: "key",
  }
  const bearer = { ...base, key: { header: "Authorization", prefix: "Bearer ", getKey: "https://t.dev/keys" } }
  const raw = { ...base, key: { header: "x-api-key", getKey: "https://t.dev/keys" } }

  it.each([
    ["with a prefix", bearer, "sk-123", { Authorization: "Bearer sk-123" }],
    ["without a prefix", raw, "sk-123", { "x-api-key": "sk-123" }],
    ["trims pasted whitespace", bearer, "  sk-123\n", { Authorization: "Bearer sk-123" }],
    ["no key typed", bearer, "", {}],
    ["only whitespace", bearer, "   ", {}],
    ["an integration without keys", base, "sk-123", {}],
  ])("%s", (_name, integration, key, want) => {
    expect(integrationHeaders(integration as Integration, key)).toEqual(want)
  })

  it("works for the catalog's own key entries", () => {
    const exa = INTEGRATIONS.find((i) => i.id === "exa")!
    expect(integrationHeaders(exa, "k")).toEqual({ "x-api-key": "k" })
    const github = INTEGRATIONS.find((i) => i.id === "github")!
    expect(integrationHeaders(github, "ghp_x")).toEqual({ Authorization: "Bearer ghp_x" })
  })
})
