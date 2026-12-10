import { beforeEach, describe, expect, it, vi } from "vitest"

const HUB = { name: "UserHub" }
const BOT = { name: "BotAgent" }

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
}))
vi.mock("cloudflare:workers", () => ({ env: { UserHub: HUB, BotAgent: BOT } }))
const getAgentByName = vi.fn()
vi.mock("agents", () => ({
  getAgentByName: (...args: unknown[]) => getAgentByName(...args),
}))

const { Route } = await import("./hooks.$userId.$botId.$token")
type Handler = (ctx: {
  request: Request
  params: { userId: string; botId: string; token: string }
}) => Promise<Response>
const POST = (
  Route as unknown as { options: { server: { handlers: { POST: Handler } } } }
).options.server.handlers.POST

const MAX = 256 * 1024
const params = { userId: "u1", botId: "b1", token: "tok" }

let hub: { hasBot: ReturnType<typeof vi.fn> }
let bot: { receiveWebhook: ReturnType<typeof vi.fn> }

beforeEach(() => {
  hub = { hasBot: vi.fn(async () => true) }
  bot = { receiveWebhook: vi.fn(async () => true) }
  getAgentByName.mockReset()
  getAgentByName.mockImplementation(async (ns: unknown) =>
    ns === HUB ? hub : bot
  )
})

function post(
  body: BodyInit | null,
  { headers = {}, query = "" }: { headers?: Record<string, string>; query?: string } = {}
) {
  return POST({
    request: new Request(`https://co.example.com/api/hooks/u1/b1/tok${query}`, {
      method: "POST",
      body,
      headers,
    }),
    params,
  })
}

describe("POST /api/hooks/:userId/:botId/:token", () => {
  it("hands the body to the bot with the token, and accepts", async () => {
    const res = await post('{"a":1}', {
      headers: { "Content-Type": "application/json", "User-Agent": "GitHub-Hookshot/abc" },
    })
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ accepted: true })
    expect(getAgentByName).toHaveBeenCalledWith(HUB, "u1")
    expect(getAgentByName).toHaveBeenCalledWith(BOT, "u1:b1")
    expect(bot.receiveWebhook).toHaveBeenCalledWith("tok", {
      source: "GitHub-Hookshot",
      contentType: "application/json",
      body: '{"a":1}',
    })
  })

  it("answers a wrong token exactly like an unknown bot", async () => {
    bot.receiveWebhook.mockResolvedValue(false)
    const wrongToken = await post("x")
    hub.hasBot.mockResolvedValue(false)
    const noBot = await post("x")
    expect(wrongToken.status).toBe(404)
    expect(noBot.status).toBe(404)
    expect(await wrongToken.json()).toEqual(await noBot.json())
  })

  it("never wakes a bot that does not exist", async () => {
    hub.hasBot.mockResolvedValue(false)
    await post("x")
    expect(hub.hasBot).toHaveBeenCalledWith("b1")
    expect(getAgentByName).not.toHaveBeenCalledWith(BOT, expect.anything())
    expect(bot.receiveWebhook).not.toHaveBeenCalled()
  })

  it("refuses a declared length over the cap before any lookup", async () => {
    const res = await post("x", { headers: { "Content-Length": String(MAX + 1) } })
    expect(res.status).toBe(413)
    expect(getAgentByName).not.toHaveBeenCalled()
  })

  it("refuses a body over the cap even without a length", async () => {
    const res = await post("a".repeat(MAX + 1))
    expect(res.status).toBe(413)
    expect(bot.receiveWebhook).not.toHaveBeenCalled()
  })

  it("accepts a body of exactly the cap", async () => {
    expect((await post("a".repeat(MAX))).status).toBe(202)
  })

  // The cap is in bytes (MAX_BODY_BYTES) but the body check compares
  // `body.length`, which counts UTF-16 units: without a Content-Length
  // (chunked), multi-byte text up to ~3x the cap gets through.
  it("measures the body in bytes, not characters", async () => {
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode("€".repeat(MAX / 2)))
        c.close()
      },
    })
    const res = await POST({
      request: new Request("https://co.example.com/api/hooks/u1/b1/tok", {
        method: "POST",
        body: stream,
        // @ts-expect-error Node needs this for a stream body.
        duplex: "half",
      }),
      params,
    })
    expect(res.status).toBe(413)
  })

  it("names the source from ?source=, then the User-Agent, then 'webhook'", async () => {
    await post("x", { query: "?source=stripe", headers: { "User-Agent": "curl/8" } })
    expect(bot.receiveWebhook.mock.calls[0][1].source).toBe("stripe")
    await post("x", { headers: { "User-Agent": "curl/8.4" } })
    expect(bot.receiveWebhook.mock.calls[1][1].source).toBe("curl")
    await post("x")
    expect(bot.receiveWebhook.mock.calls[2][1].source).toBe("webhook")
  })

  it("caps the source name at 60 characters", async () => {
    await post("x", { query: `?source=${"s".repeat(200)}` })
    expect(bot.receiveWebhook.mock.calls[0][1].source).toBe("s".repeat(60))
  })

  it("passes an empty content type when there is none", async () => {
    await post(null)
    expect(bot.receiveWebhook.mock.calls[0][1]).toMatchObject({
      contentType: "",
      body: "",
    })
  })
})
