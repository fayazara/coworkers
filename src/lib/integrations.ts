import { sameEndpoint } from "@/lib/choices"

/**
 * The integrations catalog: MCP servers the maintainers have checked, shown
 * under Settings → Integrations and offered by bots through connect_app.
 *
 * To add one, open a PR with a single entry below. Only list a provider's own
 * remote MCP endpoint, taken from its docs, and link those docs in `docs`.
 * Each entry is plain data so this list can later move to a registry file
 * without changing its shape.
 */

export type IntegrationCategory =
  | "Search and web"
  | "Productivity"
  | "Developer tools"
  | "Design"
  | "Payments"
  | "Marketing and sales"
  | "Data and analytics"
  | "AI and media"
  /** Found by a search of the open MCP Registry, not in any list here. */
  | "MCP Registry"

/** The catalog's sections, in order. */
export const INTEGRATION_CATEGORIES: IntegrationCategory[] = [
  "Search and web",
  "Productivity",
  "Developer tools",
  "Design",
  "Payments",
  "Marketing and sales",
  "Data and analytics",
  "AI and media",
]

export interface Integration {
  /** Stable slug, e.g. "firecrawl". */
  id: string
  name: string
  /** One line on what bots can do with it. */
  description: string
  category: IntegrationCategory
  /** Domain for the icon, e.g. "firecrawl.dev". */
  site: string
  /** The product's own logo, when the site's favicon is a parent brand's. */
  icon?: string
  /** The provider's MCP setup docs. */
  docs: string
  /** Its remote MCP endpoint (Streamable HTTP). */
  url: string
  /**
   * How the user gets in:
   * - "none": works on one click, often on a free tier.
   * - "oauth": one click, then the provider's own sign-in.
   * - "key": needs an API key, sent as a header from the hub.
   */
  auth: "none" | "oauth" | "key"
  /** For "key", or an optional key that lifts a free tier's limits. */
  key?: {
    header: string
    /** Put before the key, e.g. "Bearer ". */
    prefix?: string
    /** Where the user creates a key. */
    getKey: string
  }
  /** Came from the MCP Registry (`mcp-registry.ts`). */
  registry?: {
    /** Its registry name, e.g. "com.notion/mcp". */
    name: string
    /** Published under the service's own domain. */
    official: boolean
  }
}

export const INTEGRATIONS: Integration[] = [
  {
    id: "parallel",
    name: "Parallel",
    description: "Search the web and read pages. Free at lower rate limits.",
    category: "Search and web",
    site: "parallel.ai",
    docs: "https://docs.parallel.ai/integrations/mcp/quickstart",
    url: "https://mcp.parallel.ai/mcp",
    auth: "none",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://platform.parallel.ai",
    },
  },
  {
    id: "exa",
    name: "Exa",
    description: "Search the web and fetch pages. Free at lower rate limits.",
    category: "Search and web",
    site: "exa.ai",
    docs: "https://docs.exa.ai/reference/exa-mcp",
    url: "https://mcp.exa.ai/mcp",
    auth: "none",
    key: { header: "x-api-key", getKey: "https://dashboard.exa.ai/api-keys" },
  },
  {
    id: "health-vietnam",
    name: "Health Vietnam",
    description:
      "Search health guides, medical hubs, and WHO Asia-Pacific calculators.",
    category: "Search and web",
    site: "healthvietnam.com",
    docs: "https://github.com/healthvietnam/healthvietnam.com",
    url: "https://healthvietnam.com/mcp",
    auth: "none",
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    description: "Search, scrape and crawl sites into clean Markdown.",
    category: "Search and web",
    site: "firecrawl.dev",
    docs: "https://docs.firecrawl.dev/mcp-server",
    url: "https://mcp.firecrawl.dev/v2/mcp",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://www.firecrawl.dev/app/api-keys",
    },
  },
  {
    id: "tavily",
    name: "Tavily",
    description: "Search the web, extract pages and map sites.",
    category: "Search and web",
    site: "tavily.com",
    docs: "https://docs.tavily.com/documentation/mcp",
    url: "https://mcp.tavily.com/mcp/",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://app.tavily.com",
    },
  },
  {
    id: "linear",
    name: "Linear",
    description: "Search, create and update issues and projects.",
    category: "Productivity",
    site: "linear.app",
    docs: "https://linear.app/docs/mcp",
    url: "https://mcp.linear.app/mcp",
    auth: "oauth",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search, read and write pages and databases.",
    category: "Productivity",
    site: "notion.com",
    docs: "https://developers.notion.com/docs/mcp",
    url: "https://mcp.notion.com/mcp",
    auth: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Look up issues, errors and releases.",
    category: "Developer tools",
    site: "sentry.io",
    docs: "https://docs.sentry.io/product/sentry-mcp/",
    url: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    description:
      "Work with your Cloudflare account: Workers, DNS, R2, D1 and the rest of the API.",
    category: "Developer tools",
    site: "cloudflare.com",
    docs: "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
    url: "https://mcp.cloudflare.com/mcp",
    auth: "oauth",
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    description: "Search Cloudflare's developer documentation.",
    category: "Developer tools",
    site: "cloudflare.com",
    docs: "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
    url: "https://docs.mcp.cloudflare.com/mcp",
    auth: "none",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    description:
      "Ask questions about any public GitHub repository and read its docs.",
    category: "Search and web",
    site: "deepwiki.com",
    docs: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
    url: "https://mcp.deepwiki.com/mcp",
    auth: "none",
  },
  {
    id: "socket",
    name: "Socket",
    description:
      "Check the security and quality scores of open source dependencies.",
    category: "Developer tools",
    site: "socket.dev",
    docs: "https://docs.socket.dev/docs/remote-socket-mcp",
    url: "https://mcp.socket.dev/",
    auth: "none",
  },
  {
    id: "linkup",
    name: "Linkup",
    description: "Search the web and fetch pages with sourced answers.",
    category: "Search and web",
    site: "linkup.so",
    docs: "https://docs.linkup.so/pages/integrations/mcp/mcp",
    url: "https://mcp.linkup.so/mcp",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://app.linkup.so",
    },
  },
  {
    id: "clickup",
    name: "ClickUp",
    description: "Search, create and update tasks, docs and lists.",
    category: "Productivity",
    site: "clickup.com",
    docs: "https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server",
    url: "https://mcp.clickup.com/mcp",
    auth: "oauth",
  },
  {
    id: "miro",
    name: "Miro",
    description: "Read boards and create diagrams, tables and docs on them.",
    category: "Design",
    site: "miro.com",
    docs: "https://developers.miro.com/docs/connecting-to-miro-mcp",
    url: "https://mcp.miro.com/",
    auth: "oauth",
  },
  {
    id: "coda",
    name: "Coda",
    description: "Read and edit docs, tables and pages.",
    category: "Productivity",
    site: "coda.io",
    docs: "https://help.coda.io/hc/en-us/articles/44722661982989",
    url: "https://coda.io/apis/mcp",
    auth: "oauth",
  },
  {
    id: "granola",
    name: "Granola",
    description: "Search and read your meeting notes and transcripts.",
    category: "Productivity",
    site: "granola.ai",
    docs: "https://docs.granola.ai/help-center/sharing/integrations/mcp",
    url: "https://mcp.granola.ai/mcp",
    auth: "oauth",
  },
  {
    id: "calendly",
    name: "Calendly",
    description:
      "Look up event types and availability, and see scheduled meetings.",
    category: "Productivity",
    site: "calendly.com",
    docs: "https://developer.calendly.com/calendly-mcp-server",
    url: "https://mcp.calendly.com",
    auth: "oauth",
  },
  {
    id: "cal-com",
    name: "Cal.com",
    description: "Check availability and manage bookings and event types.",
    category: "Productivity",
    site: "cal.com",
    docs: "https://cal.com/docs/mcp-server",
    url: "https://mcp.cal.com/mcp",
    auth: "oauth",
  },
  {
    id: "jam",
    name: "Jam",
    description:
      "Read bug recordings with their logs, network requests and user events.",
    category: "Developer tools",
    site: "jam.dev",
    docs: "https://jam.dev/docs/jam-mcp",
    url: "https://mcp.jam.dev/mcp",
    auth: "oauth",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Work with repositories, issues, pull requests and Actions.",
    category: "Developer tools",
    site: "github.com",
    docs: "https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server",
    url: "https://api.githubcopilot.com/mcp/",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://github.com/settings/personal-access-tokens/new",
    },
  },
  {
    id: "neon",
    name: "Neon",
    description: "Manage Postgres projects and branches, and run SQL.",
    category: "Developer tools",
    site: "neon.com",
    docs: "https://neon.com/docs/ai/neon-mcp-server",
    url: "https://mcp.neon.tech/mcp",
    auth: "oauth",
  },
  {
    id: "planetscale",
    name: "PlanetScale",
    description: "Query databases and inspect schemas and branches.",
    category: "Developer tools",
    site: "planetscale.com",
    docs: "https://planetscale.com/docs/connect/mcp",
    url: "https://mcp.pscale.dev/mcp/planetscale",
    auth: "oauth",
  },
  {
    id: "netlify",
    name: "Netlify",
    description: "Create, deploy and manage sites and environment variables.",
    category: "Developer tools",
    site: "netlify.com",
    docs: "https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/",
    url: "https://mcp.netlify.com/mcp",
    auth: "oauth",
  },
  {
    id: "render",
    name: "Render",
    description:
      "Manage services, databases and deploys, and read logs and metrics.",
    category: "Developer tools",
    site: "render.com",
    docs: "https://render.com/docs/mcp-server",
    url: "https://mcp.render.com/mcp",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey: "https://dashboard.render.com/settings#api-keys",
    },
  },
  {
    id: "expo",
    name: "Expo",
    description: "Search Expo docs and manage EAS builds and updates.",
    category: "Developer tools",
    site: "expo.dev",
    docs: "https://docs.expo.dev/eas/ai/mcp",
    url: "https://mcp.expo.dev/mcp",
    auth: "oauth",
  },
  {
    id: "clickhouse",
    name: "ClickHouse Cloud",
    description:
      "Run read-only queries and inspect services, backups and billing.",
    category: "Data and analytics",
    site: "clickhouse.com",
    docs: "https://clickhouse.com/docs/products/cloud/features/ai-ml/remote-mcp",
    url: "https://mcp.clickhouse.cloud/mcp",
    auth: "oauth",
  },
  {
    id: "sanity",
    name: "Sanity",
    description: "Query and edit content, schemas and releases.",
    category: "Developer tools",
    site: "sanity.io",
    docs: "https://www.sanity.io/docs/ai/mcp-server",
    url: "https://mcp.sanity.io",
    auth: "oauth",
  },
  {
    id: "algolia",
    name: "Algolia",
    description: "Search indices and manage your Algolia apps.",
    category: "Developer tools",
    site: "algolia.com",
    docs: "https://www.algolia.com/doc/guides/model-context-protocol/productivity-mcp",
    url: "https://mcp.algolia.com/mcp",
    auth: "oauth",
  },
  {
    id: "datadog",
    name: "Datadog",
    description: "Search logs, metrics, monitors and incidents (US1 site).",
    category: "Data and analytics",
    site: "datadoghq.com",
    docs: "https://docs.datadoghq.com/mcp_server/setup",
    url: "https://mcp.datadoghq.com/v1/mcp",
    auth: "key",
    key: {
      header: "Authorization",
      prefix: "Bearer ",
      getKey:
        "https://app.datadoghq.com/personal-settings/personal-access-tokens",
    },
  },
  {
    id: "incident-io",
    name: "incident.io",
    description: "Look up incidents, alerts and on-call, and update them.",
    category: "Developer tools",
    site: "incident.io",
    docs: "https://docs.incident.io/ai/remote-mcp",
    url: "https://mcp.incident.io/mcp",
    auth: "oauth",
  },
  {
    id: "rootly",
    name: "Rootly",
    description: "Look up incidents, alerts and on-call, and update them.",
    category: "Developer tools",
    site: "rootly.com",
    docs: "https://docs.rootly.com/integrations/mcp-server",
    url: "https://mcp.rootly.com/mcp",
    auth: "oauth",
  },
  {
    id: "mixpanel",
    name: "Mixpanel",
    description: "Query events, funnels, retention and dashboards.",
    category: "Data and analytics",
    site: "mixpanel.com",
    docs: "https://docs.mixpanel.com/docs/mcp",
    url: "https://mcp.mixpanel.com/mcp",
    auth: "oauth",
  },
  {
    id: "supermetrics",
    name: "Supermetrics",
    description: "Pull marketing data from ads, analytics and social accounts.",
    category: "Data and analytics",
    site: "supermetrics.com",
    docs: "https://docs.supermetrics.com/docs/supermetrics-mcp-server",
    url: "https://mcp.supermetrics.com/mcp",
    auth: "oauth",
  },
  {
    id: "mapbox",
    name: "Mapbox",
    description: "Geocode places, plan routes and look up map data.",
    category: "Developer tools",
    site: "mapbox.com",
    docs: "https://docs.mapbox.com/api/guides/mcp-server/",
    url: "https://mcp.mapbox.com/mcp",
    auth: "oauth",
  },
  {
    id: "square",
    name: "Square",
    description: "Work with payments, orders, customers and catalog items.",
    category: "Payments",
    site: "squareup.com",
    docs: "https://developer.squareup.com/docs/mcp",
    url: "https://mcp.squareup.com/mcp",
    auth: "oauth",
  },
  {
    id: "mercury",
    name: "Mercury",
    description: "See accounts and transactions, and request payments.",
    category: "Payments",
    site: "mercury.com",
    docs: "https://docs.mercury.com/docs/connecting-mercury-mcp",
    url: "https://mcp.mercury.com/mcp",
    auth: "oauth",
  },
  {
    id: "brex",
    name: "Brex",
    description: "Look up cards, expenses, transactions and budgets.",
    category: "Payments",
    site: "brex.com",
    docs: "https://developer.brex.com/docs/mcp",
    url: "https://api.brex.com/mcp",
    auth: "oauth",
  },
  {
    id: "intercom",
    name: "Intercom",
    description: "Search conversations and contacts, and reply to customers.",
    category: "Marketing and sales",
    site: "intercom.com",
    docs: "https://developers.intercom.com/docs/guides/mcp",
    url: "https://mcp.intercom.com/mcp",
    auth: "oauth",
  },
  {
    id: "attio",
    name: "Attio",
    description: "Search and update CRM records, lists and notes.",
    category: "Marketing and sales",
    site: "attio.com",
    docs: "https://docs.attio.com/mcp/overview",
    url: "https://mcp.attio.com/mcp",
    auth: "oauth",
  },
  {
    id: "apollo",
    name: "Apollo",
    description: "Find people and companies, and enrich contacts.",
    category: "Marketing and sales",
    site: "apollo.io",
    docs: "https://docs.apollo.io/docs/apollo-mcp",
    url: "https://mcp.apollo.io/mcp",
    auth: "oauth",
  },
  {
    id: "klaviyo",
    name: "Klaviyo",
    description: "Work with profiles, lists, campaigns and flows.",
    category: "Marketing and sales",
    site: "klaviyo.com",
    docs: "https://developers.klaviyo.com/en/docs/connect_to_the_klaviyo_mcp_server",
    url: "https://mcp.klaviyo.com/mcp",
    auth: "oauth",
  },
  {
    id: "customer-io",
    name: "Customer.io",
    description: "Work with people, segments, campaigns and messages.",
    category: "Marketing and sales",
    site: "customer.io",
    docs: "https://docs.customer.io/ai/mcp/",
    url: "https://mcp.customer.io/mcp",
    auth: "oauth",
  },
  {
    id: "braze",
    name: "Braze",
    description: "Look up campaigns, canvases, segments and users.",
    category: "Marketing and sales",
    site: "braze.com",
    docs: "https://www.braze.com/docs/developer_guide/mcp_server/setup/",
    url: "https://mcp.braze.com/mcp",
    auth: "oauth",
  },
  {
    id: "semrush",
    name: "Semrush",
    description: "Research keywords, domains and backlinks.",
    category: "Marketing and sales",
    site: "semrush.com",
    docs: "https://developer.semrush.com/api/basics/semrush-mcp/",
    url: "https://mcp.semrush.com/v2/mcp",
    auth: "oauth",
  },
  {
    id: "heygen",
    name: "HeyGen",
    description: "Create avatar videos and manage your HeyGen assets.",
    category: "AI and media",
    site: "heygen.com",
    docs: "https://developers.heygen.com/mcp/overview",
    url: "https://mcp.heygen.com/mcp/v1/",
    auth: "oauth",
  },
  {
    id: "fal",
    name: "fal",
    description: "Generate images, video and audio with fal's hosted models.",
    category: "AI and media",
    site: "fal.ai",
    docs: "https://fal.ai/docs/documentation/setting-up/mcp",
    url: "https://mcp.fal.ai/mcp-relay",
    auth: "oauth",
  },
  {
    id: "vapi",
    name: "Vapi",
    description: "Create and manage voice assistants, calls and phone numbers.",
    category: "AI and media",
    site: "vapi.ai",
    docs: "https://docs.vapi.ai/mcp",
    url: "https://mcp.vapi.ai/mcp",
    auth: "oauth",
  },
]

/** The catalog entry a connection was made from, matched by endpoint. */
export function integrationFor(url: string): Integration | undefined {
  return INTEGRATIONS.find((i) => sameEndpoint(i.url, url))
}

/** The header that carries a user's key for an integration. */
export function integrationHeaders(
  integration: Integration,
  key: string
): Record<string, string> {
  const k = key.trim()
  if (!integration.key || !k) return {}
  return { [integration.key.header]: `${integration.key.prefix ?? ""}${k}` }
}
