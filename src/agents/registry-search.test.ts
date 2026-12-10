import { afterEach, describe, expect, it, vi } from "vitest"
import { POPULAR_REGISTRY, REGISTRY_API } from "@/lib/mcp-registry"
import type { RegistryEntry } from "@/lib/mcp-registry"
import {
  popularRegistry,
  registryServer,
  searchRegistry,
} from "./registry-search"

/** A connectable remote server on its own host. */
const entry = (
  n: number | string,
  patch: Partial<RegistryEntry["server"]> = {}
): RegistryEntry => ({
  server: {
    name: `dev.example${n}/mcp`,
    title: `Tool ${n}`,
    description: `Does thing ${n}`,
    remotes: [{ type: "streamable-http", url: `https://mcp${n}.example.dev/mcp` }],
    ...patch,
  },
})

/** A local-only package: never a result. */
const local = (n: number): RegistryEntry => ({
  server: { name: `dev.local${n}/pkg`, title: `Local ${n}` },
})

type Page = { servers?: RegistryEntry[]; metadata?: { nextCursor?: string } }

function stubPages(pages: Page[], status = 200) {
  let i = 0
  const fetch = vi.fn(async (_url: URL | string, _init?: RequestInit) =>
    Response.json(pages[i++] ?? { servers: [] }, { status })
  )
  vi.stubGlobal("fetch", fetch)
  return fetch
}

const urlOf = (fetch: ReturnType<typeof stubPages>, call = 0) =>
  new URL(String(fetch.mock.calls[call][0]))

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("searchRegistry", () => {
  it("asks for the latest versions, 100 at a time, with the trimmed query", async () => {
    const fetch = stubPages([{ servers: [entry(1)] }])
    await searchRegistry("  notion  ")
    const url = urlOf(fetch)
    expect(`${url.origin}${url.pathname}`).toBe(`${REGISTRY_API}/servers`)
    expect(url.searchParams.get("version")).toBe("latest")
    expect(url.searchParams.get("limit")).toBe("100")
    expect(url.searchParams.get("search")).toBe("notion")
    expect(url.searchParams.has("cursor")).toBe(false)
    // Cached at the edge.
    expect(fetch.mock.calls[0][1]).toMatchObject({
      cf: { cacheTtl: 600, cacheEverything: true },
    })
  })

  it("sends no search for a blank query", async () => {
    const fetch = stubPages([{ servers: [] }])
    await searchRegistry("   ")
    expect(urlOf(fetch).searchParams.has("search")).toBe(false)
  })

  it("starts from the cursor it is given", async () => {
    const fetch = stubPages([{ servers: [] }])
    await searchRegistry("x", "abc")
    expect(urlOf(fetch).searchParams.get("cursor")).toBe("abc")
  })

  it("reads at most three pages, and hands back the cursor to go on", async () => {
    const fetch = stubPages([
      { servers: [local(1)], metadata: { nextCursor: "p2" } },
      { servers: [local(2)], metadata: { nextCursor: "p3" } },
      { servers: [entry(1)], metadata: { nextCursor: "p4" } },
      { servers: [entry(2)] },
    ])
    const found = await searchRegistry("")
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(urlOf(fetch, 1).searchParams.get("cursor")).toBe("p2")
    expect(urlOf(fetch, 2).searchParams.get("cursor")).toBe("p3")
    expect(found.cursor).toBe("p4")
    expect(found.results.map((r) => r.url)).toEqual([
      "https://mcp1.example.dev/mcp",
    ])
  })

  it("stops at the last page and gives no cursor", async () => {
    const fetch = stubPages([{ servers: [entry(1)] }])
    const found = await searchRegistry("")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(found).not.toHaveProperty("cursor")
  })

  it("stops once a page gives twenty results", async () => {
    const many = Array.from({ length: 20 }, (_, i) => entry(i))
    const fetch = stubPages([
      { servers: many, metadata: { nextCursor: "more" } },
      { servers: [entry(99)] },
    ])
    const found = await searchRegistry("")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(found.results).toHaveLength(20)
    expect(found.cursor).toBe("more")
  })

  it("leaves out servers that cannot be connected from here", async () => {
    stubPages([
      {
        servers: [
          local(1),
          entry("http", {
            remotes: [{ type: "streamable-http", url: "http://insecure.dev/mcp" }],
          }),
          entry("sse", {
            remotes: [{ type: "sse", url: "https://sse.example.dev/sse" }],
          }),
          entry("tpl", {
            remotes: [
              { type: "streamable-http", url: "https://{tenant}.example.dev/mcp" },
            ],
          }),
          entry(1),
        ],
      },
    ])
    const found = await searchRegistry("")
    expect(found.results.map((r) => r.url)).toEqual([
      "https://mcp1.example.dev/mcp",
    ])
  })

  it("throws when the registry fails", async () => {
    stubPages([{}], 503)
    await expect(searchRegistry("x")).rejects.toThrow(
      "The MCP Registry answered 503."
    )
  })

  it("copes with a page without servers", async () => {
    stubPages([{}])
    expect(await searchRegistry("x")).toEqual({ results: [] })
  })

  // The final ranking drops the query (registry-search.ts:51), so a name
  // that matches the search does not come first, though registryResults
  // ranks by it and the stop check two lines above passes it.
  it("ranks names that match the query first", async () => {
    stubPages([
      {
        servers: [
          entry("a", { title: "Zeta" }),
          entry("b", { title: "Linear helper" }),
        ],
      },
    ])
    const found = await searchRegistry("linear")
    expect(found.results[0].name).toBe("Linear helper")
  })
})

describe("registryServer", () => {
  it("fetches the latest version by encoded name", async () => {
    const fetch = stubPages([entry(1) as never])
    const item = await registryServer("dev.example1/mcp")
    expect(String(fetch.mock.calls[0][0])).toBe(
      `${REGISTRY_API}/servers/dev.example1%2Fmcp/versions/latest`
    )
    expect(item).toMatchObject({ url: "https://mcp1.example.dev/mcp" })
  })

  it("returns null when it is missing or cannot be connected", async () => {
    stubPages([{}], 404)
    expect(await registryServer("nope/x")).toBeNull()
    stubPages([local(1) as never])
    expect(await registryServer("dev.local1/pkg")).toBeNull()
  })
})

describe("popularRegistry", () => {
  const names = Object.keys(POPULAR_REGISTRY)

  it("keeps the list's order and category, skipping failures and dropped servers", async () => {
    let inFlight = 0
    let peak = 0
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((r) => setTimeout(r, 1))
        inFlight--
        const name = decodeURIComponent(
          url.slice(`${REGISTRY_API}/servers/`.length).split("/versions")[0]
        )
        const i = names.indexOf(name)
        if (i === 1) throw new Error("network")
        if (i === 2) return Response.json({}, { status: 404 })
        return Response.json(
          entry(i, { name, title: `P${i}` })
        )
      })
    )
    const items = await popularRegistry()
    expect(items).toHaveLength(names.length - 2)
    expect(items[0]).toMatchObject({
      name: "P0",
      category: POPULAR_REGISTRY[names[0]],
    })
    expect(items[1].name).toBe("P3")
    expect(items.map((i) => i.name)).toEqual(
      names.map((_, i) => `P${i}`).filter((_, i) => i !== 1 && i !== 2)
    )
    // A handful of subrequests at a time.
    expect(peak).toBeLessThanOrEqual(10)
  })
})
