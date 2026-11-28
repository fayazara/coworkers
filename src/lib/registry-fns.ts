import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { z } from "zod"
import {
  popularRegistry,
  registryServer,
  searchRegistry,
} from "@/agents/registry-search"
import { identify } from "@/lib/auth"

const Search = z.object({
  query: z.string().max(100),
  cursor: z.string().max(300).optional(),
})
const Server = z.object({ name: z.string().min(1).max(200) })

/** Settings → Integrations search over the open MCP Registry. */
export const searchMcpRegistry = createServerFn()
  .validator((input: z.input<typeof Search>) => Search.parse(input))
  .handler(async ({ data }) => {
    await identify(getRequest())
    return searchRegistry(data.query, data.cursor)
  })

/** One registry server, for its page in Settings. */
export const getMcpRegistryServer = createServerFn()
  .validator((input: z.input<typeof Server>) => Server.parse(input))
  .handler(async ({ data }) => {
    await identify(getRequest())
    return registryServer(data.name)
  })

/** Popular services' own servers, for the catalog before any search. */
export const getPopularMcps = createServerFn().handler(async () => {
  await identify(getRequest())
  return popularRegistry()
})
