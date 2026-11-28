import { sameEndpoint } from "@/lib/choices"
import { INTEGRATIONS } from "@/lib/integrations"
import type { Integration, IntegrationCategory } from "@/lib/integrations"

/**
 * The official MCP Registry (registry.modelcontextprotocol.io): an open list
 * of every published MCP server. The catalog in `integrations.ts` is the
 * checked short list; this fills in everything else, as remote servers a
 * user can connect with one click or one key.
 */
export const REGISTRY_API = "https://registry.modelcontextprotocol.io/v0"

/** A server as the registry's API returns it (only the fields we read). */
export interface RegistryServer {
  name: string
  title?: string
  description?: string
  websiteUrl?: string
  repository?: { url?: string }
  icons?: { src: string; mimeType?: string; theme?: string }[]
  remotes?: {
    type: string
    url: string
    headers?: RegistryHeader[]
    variables?: Record<string, unknown>
  }[]
}

interface RegistryHeader {
  name: string
  value?: string
  isRequired?: boolean
  isSecret?: boolean
}

export interface RegistryEntry {
  server: RegistryServer
  _meta?: {
    "io.modelcontextprotocol.registry/official"?: { status?: string }
  }
}

/**
 * Popular services whose own server is in the registry, listed in the
 * catalog's sections (the registry has no popularity or sort), most widely
 * used first, each with the section it goes in.
 * Registry names only: names, logos and endpoints come from the registry
 * itself. Add one only when its namespace is the service's own domain, the
 * endpoint is on that domain and it needs at most one key.
 */
export const POPULAR_REGISTRY: Record<string, IntegrationCategory> = {
  "com.stripe/mcp": "Payments",
  "com.figma.mcp/mcp": "Design",
  "com.atlassian/atlassian-mcp-server": "Productivity",
  "com.supabase/mcp": "Developer tools",
  "com.canva.mcp/mcp": "Design",
  "com.gitlab/mcp": "Developer tools",
  "com.paypal.mcp/mcp": "Payments",
  "com.airtable/mcp": "Productivity",
  "com.zapier/mcp": "Productivity",
  "co.huggingface/hf-mcp-server": "AI and media",
  "com.monday/monday.com": "Productivity",
  "com.postman/postman-mcp-server": "Developer tools",
  "com.posthog/mcp": "Data and analytics",
  "com.webflow/mcp": "Design",
  "com.wix/mcp": "Design",
  "io.elevenlabs/mcp": "AI and media",
  "com.clerk/mcp": "Developer tools",
  "com.resend/mcp": "Developer tools",
  "com.typeform/typeform": "Productivity",
  "com.railway/mcp": "Developer tools",
  "io.prisma/mcp": "Developer tools",
  "com.newrelic/mcp-server": "Data and analytics",
  "com.amplitude/mcp-server": "Data and analytics",
  "net.todoist/mcp": "Productivity",
  "com.digitalocean/mcp": "Developer tools",
  "com.circleci/mcp": "Developer tools",
  "com.make/mcp-server": "Productivity",
  "com.apify/apify-mcp-server": "AI and media",
  "com.jotform/mcp": "Productivity",
  "com.cloudinary/asset-management-mcp": "Design",
  "com.ahrefs/mcp": "Marketing and sales",
  "com.buffer/mcp": "Marketing and sales",
  "com.basecamp/mcp": "Productivity",
  "com.paddle/mcp": "Payments",
  "com.close/close-mcp": "Marketing and sales",
  "io.fly/fly-mcp": "Developer tools",
  "com.ngrok/mcp": "Developer tools",
  "io.honeycomb/mcp": "Data and analytics",
  "co.axiom/mcp": "Data and analytics",
  "ai.fireflies/fireflies": "Productivity",
  "com.workos/mcp": "Developer tools",
  "com.statsig/statsig-mcp-server": "Data and analytics",
  "com.gocardless/gc-mcp": "Payments",
  "com.teamwork/mcp": "Productivity",
  "com.microsoft/microsoft-learn-mcp": "Developer tools",
  "dev.lovable/mcp": "Design",
  "co.mural/mural": "Design",
  "app.lucid.mcp/lucid": "Design",
  "com.whimsical/mcp": "Design",
  "com.mux/mcp": "AI and media",
  "com.beehiiv/beehiiv": "Marketing and sales",
  "com.bitly/mcp": "Marketing and sales",
  "com.infobip/mcp": "Marketing and sales",
  "io.cypress.mcp/cypress-cloud": "Developer tools",
}

/** Ids of registry entries start with this, so they never clash with ours. */
export const REGISTRY_PREFIX = "r:"

const https = (value: string | undefined) => {
  try {
    const url = new URL(value ?? "")
    return url.protocol === "https:" ? url : null
  } catch {
    return null
  }
}

const clip = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "com.notion" → "notion.com"; "io.github.someone" → "someone.github.io". */
export function publisherOf(name: string) {
  return name.split("/")[0].split(".").reverse().join(".").toLowerCase()
}

/**
 * Published by the service itself: the registry checks the namespace
 * against the publisher's domain, so com.notion/* is Notion's own, and its
 * endpoint must live on that domain too.
 */
export function isOfficial(name: string, url: string) {
  const domain = publisherOf(name)
  const host = https(url)?.hostname.toLowerCase()
  if (!host || domain.endsWith("github.io")) return false
  return host === domain || host.endsWith(`.${domain}`)
}

/** A readable name when the entry has no title. */
function nameOf(server: RegistryServer) {
  // "Figma MCP Server" → "Figma": every entry here is an MCP server.
  const title = server.title
    ?.trim()
    .replace(/\s+(remote\s+)?mcp(\s+server)?$/i, "")
  if (title) return title.slice(0, 60)
  const [namespace, rest = ""] = server.name.split("/")
  const brand = capitalize(namespace.split(".")[1] ?? namespace)
  const last = rest.split("/").pop() ?? ""
  if (!last || /^(mcp|server|mcp-server|remote|api)$/i.test(last)) return brand
  return (
    last
      .replace(/[-_]+/g, " ")
      .replace(/\b(mcp|server)\b/gi, "")
      .trim()
      .split(/\s+/)
      .map(capitalize)
      .join(" ") || brand
  )
}

/** The one header a user's key goes in, as "Bearer {token}" templates it. */
function keyOf(headers: RegistryHeader[], getKey: string) {
  const header = headers[0]
  const value = header.value ?? ""
  const brace = value.indexOf("{")
  return {
    header: header.name,
    ...(brace > 0 ? { prefix: value.slice(0, brace) } : {}),
    getKey,
  }
}

/**
 * A registry entry as a catalog entry, or null when a user could not
 * connect it from here: no Streamable HTTP endpoint, a URL with
 * placeholders, more than one header to fill in, or not active.
 */
export function fromRegistry(entry: RegistryEntry): Integration | null {
  const status = entry._meta?.["io.modelcontextprotocol.registry/official"]
  if (status?.status && status.status !== "active") return null
  const server = entry.server
  const remote = server.remotes?.find(
    (r) => r.type === "streamable-http" && https(r.url) && !r.url.includes("{")
  )
  if (!remote || (remote.variables && Object.keys(remote.variables).length)) {
    return null
  }
  const headers = remote.headers ?? []
  const required = headers.filter((h) => h.isRequired)
  if (required.length > 1) return null
  const optional = headers.filter((h) => !h.isRequired && h.isSecret)

  const host = https(remote.url)!.hostname
  const website = https(server.websiteUrl)
  const docs =
    website?.href ??
    https(server.repository?.url)?.href ??
    `${REGISTRY_API}/servers/${encodeURIComponent(server.name)}/versions/latest`
  const official = isOfficial(server.name, remote.url)
  const icon = server.icons?.find((i) => i.theme !== "dark" && https(i.src))

  return {
    id: `${REGISTRY_PREFIX}${server.name}`,
    name: nameOf(server),
    description: clip(server.description?.trim() ?? "", 200),
    category: "MCP Registry",
    site: (website?.hostname ?? host).replace(/^www\./, ""),
    // A verified server's site favicon is the brand's own logo; publishers'
    // registry icons are often generic (Supabase's is a plug).
    ...(icon && !official ? { icon: icon.src } : {}),
    docs,
    url: remote.url,
    auth: required.length ? "key" : "none",
    ...(required.length
      ? { key: keyOf(required, docs) }
      : optional.length === 1
        ? { key: keyOf(optional, docs) }
        : {}),
    registry: {
      name: server.name,
      official,
    },
  }
}

/**
 * One page of search results: connectable, not already in the checked
 * catalog, one per endpoint. Ranked: the searched service's own server,
 * then names that match, then verified publishers, then the rest.
 */
export function registryResults(
  entries: RegistryEntry[],
  query = ""
): Integration[] {
  const seen = new Set<string>()
  const results: Integration[] = []
  for (const entry of entries) {
    const item = fromRegistry(entry)
    if (!item) continue
    if (INTEGRATIONS.some((i) => sameEndpoint(i.url, item.url))) continue
    const key = item.url.replace(/\/+$/, "").toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    results.push(item)
  }
  const q = query.toLowerCase().replace(/[^a-z0-9]/g, "")
  const rank = (i: Integration) => {
    const name = i.name.toLowerCase().replace(/[^a-z0-9]/g, "")
    // "stripe.com" for com.stripe/*: its brand is the label before the TLD.
    const brand = publisherOf(i.registry!.name).split(".").slice(-2)[0]
    const tier = !q
      ? i.registry?.official
        ? 0
        : 2
      : i.registry?.official && brand.includes(q)
        ? 0
        : name.includes(q)
          ? 1
          : i.registry?.official
            ? 2
            : 3
    return tier * 2 + (i.icon || i.description ? 0 : 1)
  }
  return results
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item)
}
