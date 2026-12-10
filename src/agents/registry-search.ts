import {
  POPULAR_REGISTRY,
  REGISTRY_API,
  registryResults,
} from "@/lib/mcp-registry"
import type { RegistryEntry } from "@/lib/mcp-registry"
import type { Integration } from "@/lib/integrations"

/** Registry pages are public and change slowly: cache them at the edge. */
const CACHE_SECONDS = 600
/** Most entries are local-only packages, so read a few pages per search. */
const PAGES = 3

export interface RegistrySearch {
  results: Integration[]
  /** Pass back to read further, absent at the end. */
  cursor?: string
}

/**
 * Remote MCP servers in the open registry that match `query`, ready to
 * connect. Reads up to three pages of 100 so a search returns enough
 * servers with an endpoint, not just local packages.
 */
export async function searchRegistry(
  query: string,
  cursor?: string
): Promise<RegistrySearch> {
  const entries: RegistryEntry[] = []
  let next = cursor
  for (let page = 0; page < PAGES; page++) {
    const url = new URL(`${REGISTRY_API}/servers`)
    url.searchParams.set("version", "latest")
    url.searchParams.set("limit", "100")
    if (query.trim()) url.searchParams.set("search", query.trim())
    if (next) url.searchParams.set("cursor", next)
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    })
    if (!res.ok) throw new Error(`The MCP Registry answered ${res.status}.`)
    const body = (await res.json()) as {
      servers?: RegistryEntry[]
      metadata?: { nextCursor?: string }
    }
    entries.push(...(body.servers ?? []))
    next = body.metadata?.nextCursor
    if (!next || registryResults(entries, query).length >= 20) break
  }
  return {
    results: registryResults(entries, query),
    ...(next ? { cursor: next } : {}),
  }
}

/** One registry server by name, for a page opened from a link. */
export async function registryServer(
  name: string
): Promise<Integration | null> {
  const res = await fetch(
    `${REGISTRY_API}/servers/${encodeURIComponent(name)}/versions/latest`,
    { cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true } }
  )
  if (!res.ok) return null
  return registryResults([(await res.json()) as RegistryEntry])[0] ?? null
}

/** Names fetched at once, so a cold call stays a handful of subrequests. */
const BATCH = 10

/** The popular list, in its order, skipping any the registry dropped. */
export async function popularRegistry(): Promise<Integration[]> {
  const names = Object.keys(POPULAR_REGISTRY)
  const found: Array<Integration | null> = []
  for (let i = 0; i < names.length; i += BATCH) {
    const batch = names.slice(i, i + BATCH)
    found.push(
      ...(await Promise.all(
        batch.map((name) =>
          registryServer(name)
            .then((item) =>
              item ? { ...item, category: POPULAR_REGISTRY[name] } : null
            )
            .catch(() => null)
        )
      ))
    )
  }
  return found.filter((item): item is Integration => item !== null)
}
