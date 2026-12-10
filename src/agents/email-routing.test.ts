import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createRoutingRule,
  deleteRoutingRule,
  routingManaged,
} from "./email-routing"

const env = (patch: Record<string, unknown> = {}) =>
  ({
    EMAIL_ZONE_ID: " zone123 ",
    EMAIL_ROUTING_API_TOKEN: "secret-token",
    WORKER_NAME: "coworkers",
    ...patch,
  }) as unknown as Env

function stubFetch(status: number, body: unknown) {
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      })
  )
  vi.stubGlobal("fetch", fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("routingManaged", () => {
  it("needs both a zone and a token", () => {
    expect(routingManaged(env())).toBe(true)
    expect(routingManaged(env({ EMAIL_ZONE_ID: "" }))).toBe(false)
    expect(routingManaged(env({ EMAIL_ZONE_ID: "   " }))).toBe(false)
    expect(routingManaged(env({ EMAIL_ZONE_ID: undefined }))).toBe(false)
    expect(routingManaged(env({ EMAIL_ROUTING_API_TOKEN: "" }))).toBe(false)
  })
})

describe("createRoutingRule", () => {
  it("routes one literal address to this Worker and returns the rule id", async () => {
    const fetch = stubFetch(200, { success: true, result: { id: "r1" } })
    expect(await createRoutingRule(env(), "research@bots.example.com")).toBe(
      "r1"
    )
    const [url, init] = fetch.mock.calls[0]
    // The zone id is trimmed.
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/zones/zone123/email/routing/rules"
    )
    expect(init?.method).toBe("POST")
    expect((init?.headers as Record<string, string>).authorization).toBe(
      "Bearer secret-token"
    )
    expect(JSON.parse(init?.body as string)).toEqual({
      name: "Coworkers: research@bots.example.com",
      enabled: true,
      matchers: [
        { type: "literal", field: "to", value: "research@bots.example.com" },
      ],
      actions: [{ type: "worker", value: ["coworkers"] }],
    })
  })

  it("reports the API's own errors", async () => {
    stubFetch(400, {
      success: false,
      errors: [{ message: "Bad matcher" }, { message: "Bad action" }],
    })
    await expect(createRoutingRule(env(), "a@b.c")).rejects.toThrow(
      "Email Routing: Bad matcher; Bad action"
    )
  })

  it("reports the status when the body is not JSON", async () => {
    stubFetch(502, "<html>Bad gateway</html>")
    await expect(createRoutingRule(env(), "a@b.c")).rejects.toThrow(
      "Email Routing: HTTP 502"
    )
  })

  it("fails on a 200 that says it did not succeed", async () => {
    stubFetch(200, { success: false, errors: [] })
    await expect(createRoutingRule(env(), "a@b.c")).rejects.toThrow(
      "Email Routing: HTTP 200"
    )
  })

  it("fails when no rule id comes back", async () => {
    stubFetch(200, { success: true, result: {} })
    await expect(createRoutingRule(env(), "a@b.c")).rejects.toThrow(
      "no rule id"
    )
  })

  it("does not put the token in the error", async () => {
    stubFetch(403, { success: false, errors: [{ message: "Forbidden" }] })
    const err = await createRoutingRule(env(), "a@b.c").catch((e) => e)
    expect(String(err)).not.toContain("secret-token")
  })
})

describe("deleteRoutingRule", () => {
  it("deletes the rule by id, without a body", async () => {
    const fetch = stubFetch(200, { success: true, result: { id: "r1" } })
    await deleteRoutingRule(env(), "r1")
    const [url, init] = fetch.mock.calls[0]
    expect(url).toMatch(/\/email\/routing\/rules\/r1$/)
    expect(init?.method).toBe("DELETE")
    expect(init?.body).toBeUndefined()
  })

  it("treats a rule that is already gone as deleted", async () => {
    stubFetch(404, "not json")
    await expect(deleteRoutingRule(env(), "r1")).resolves.toBeUndefined()
  })

  it("still throws other failures", async () => {
    stubFetch(403, { success: false, errors: [{ message: "Forbidden" }] })
    await expect(deleteRoutingRule(env(), "r1")).rejects.toThrow("Forbidden")
  })

  // A 404 whose body carries the API's error message (the usual case for
  // Cloudflare's API) loses the "HTTP 404" text, so it is not recognised as
  // already gone and the delete throws.
  it("treats a 404 with an API error body as deleted", async () => {
    stubFetch(404, {
      success: false,
      errors: [{ message: "Rule not found" }],
    })
    await expect(deleteRoutingRule(env(), "r1")).resolves.toBeUndefined()
  })
})
