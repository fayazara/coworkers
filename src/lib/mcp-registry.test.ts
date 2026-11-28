import { describe, expect, it } from "vitest"
import { fromRegistry, isOfficial, registryResults } from "@/lib/mcp-registry"
import type { RegistryEntry, RegistryServer } from "@/lib/mcp-registry"

const entry = (
  server: Partial<RegistryEntry["server"]>,
  status = "active"
): RegistryEntry => ({
  server: { name: "com.example/mcp", ...server },
  _meta: { "io.modelcontextprotocol.registry/official": { status } },
})

const remote = (
  url: string,
  headers?: NonNullable<RegistryServer["remotes"]>[number]["headers"]
): Pick<RegistryServer, "remotes"> => ({
  remotes: [{ type: "streamable-http", url, ...(headers ? { headers } : {}) }],
})

describe("isOfficial", () => {
  it("matches the namespace to the endpoint's domain", () => {
    expect(isOfficial("com.notion/mcp", "https://mcp.notion.com/mcp")).toBe(
      true
    )
    expect(isOfficial("com.notion/mcp", "https://notion.com/mcp")).toBe(true)
    expect(isOfficial("ai.smithery/notion", "https://mcp.notion.com/mcp")).toBe(
      false
    )
    expect(
      isOfficial("io.github.someone/x", "https://someone.github.io/mcp")
    ).toBe(false)
  })
})

describe("fromRegistry", () => {
  it("keeps a remote server, named after its brand", () => {
    const item = fromRegistry(
      entry({
        name: "com.notion/mcp",
        description: "Official Notion MCP server",
        ...remote("https://mcp.notion.com/mcp"),
      })
    )
    expect(item).toMatchObject({
      id: "r:com.notion/mcp",
      name: "Notion",
      site: "mcp.notion.com",
      auth: "none",
      category: "MCP Registry",
      registry: { name: "com.notion/mcp", official: true },
    })
  })

  it("prefers the title, website and a light icon", () => {
    const item = fromRegistry(
      entry({
        title: "Acme Tasks",
        websiteUrl: "https://www.acme.dev/mcp",
        icons: [
          { src: "https://acme.dev/dark.svg", theme: "dark" },
          { src: "https://acme.dev/light.svg" },
        ],
        ...remote("https://api.acme.dev/mcp"),
      })
    )
    expect(item).toMatchObject({
      name: "Acme Tasks",
      site: "acme.dev",
      icon: "https://acme.dev/light.svg",
      docs: "https://www.acme.dev/mcp",
    })
  })

  it("asks for a key a header requires, with its prefix", () => {
    const item = fromRegistry(
      entry(
        remote("https://server.example.ai/x/mcp", [
          {
            name: "Authorization",
            value: "Bearer {api_key}",
            isRequired: true,
            isSecret: true,
          },
        ])
      )
    )
    expect(item?.auth).toBe("key")
    expect(item?.key).toMatchObject({
      header: "Authorization",
      prefix: "Bearer ",
    })
  })

  it("skips what cannot be connected from here", () => {
    expect(fromRegistry(entry({}))).toBeNull()
    expect(
      fromRegistry(
        entry({ remotes: [{ type: "sse", url: "https://a.dev/sse" }] })
      )
    ).toBeNull()
    expect(fromRegistry(entry(remote("https://{tenant}.a.dev/mcp")))).toBeNull()
    expect(fromRegistry(entry(remote("http://a.dev/mcp")))).toBeNull()
    expect(
      fromRegistry(entry(remote("https://a.dev/mcp"), "deleted"))
    ).toBeNull()
    expect(
      fromRegistry(
        entry(
          remote("https://a.dev/mcp", [
            { name: "X-Id", isRequired: true },
            { name: "X-Secret", isRequired: true },
          ])
        )
      )
    ).toBeNull()
  })
})

describe("registryResults", () => {
  it("puts official servers first and drops ours and duplicates", () => {
    const results = registryResults([
      entry({ name: "io.github.a/notion", ...remote("https://a.dev/mcp") }),
      entry({
        name: "com.linear/mcp",
        ...remote("https://mcp.linear.app/mcp"),
      }),
      entry({ name: "dev.b/notion", ...remote("https://a.dev/mcp/") }),
      entry({ name: "com.notion/mcp", ...remote("https://mcp.notion.com/v2") }),
    ])
    expect(results.map((r) => r.registry?.name)).toEqual([
      "com.notion/mcp",
      "io.github.a/notion",
    ])
  })
})

describe("registryResults ranking", () => {
  it("puts the searched service's own server first, then name matches", () => {
    const results = registryResults(
      [
        entry({
          name: "com.other/analytics",
          title: "Analytics",
          ...remote("https://mcp.other.com/mcp"),
        }),
        entry({
          name: "io.github.x/asana",
          title: "Asana (Unofficial)",
          ...remote("https://x.dev/mcp"),
        }),
        entry({
          name: "com.asana/mcp",
          ...remote("https://mcp.asana.com/mcp"),
        }),
      ],
      "asana"
    )
    expect(results.map((r) => r.registry?.name)).toEqual([
      "com.asana/mcp",
      "io.github.x/asana",
      "com.other/analytics",
    ])
  })
})

describe("registry names", () => {
  it("drops the MCP suffix from titles", () => {
    const named = (title: string) =>
      fromRegistry(entry({ title, ...remote("https://a.dev/mcp") }))?.name
    expect(named("Figma MCP Server")).toBe("Figma")
    expect(named("Canva MCP")).toBe("Canva")
    expect(named("Hugging Face")).toBe("Hugging Face")
  })
})
