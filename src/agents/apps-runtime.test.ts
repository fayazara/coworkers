import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      public ctx: unknown,
      public env: unknown
    ) {}
  },
  WorkerEntrypoint: class {
    constructor(
      public ctx: unknown,
      public env: unknown
    ) {}
  },
}))

const getAgentByName = vi.fn()
vi.mock("agents", () => ({
  getAgentByName: (...args: unknown[]) => getAgentByName(...args),
}))

const { AppBinding, MIME_TYPES, appLiveName, handleAppRequest, publicCaller } =
  await import("./apps-runtime")

const HUB = { name: "UserHub" }
const BOT = { name: "BotAgent" }

let hub: { hasBot: ReturnType<typeof vi.fn> }
let bot: {
  appLink: ReturnType<typeof vi.fn>
  serveApp: ReturnType<typeof vi.fn>
  appData: ReturnType<typeof vi.fn>
  appTool: ReturnType<typeof vi.fn>
  appToolList: ReturnType<typeof vi.fn>
}
let live: { fetch: ReturnType<typeof vi.fn> }
let env: Env

beforeEach(() => {
  hub = { hasBot: vi.fn(async () => true) }
  bot = {
    appLink: vi.fn(async () => ({ token: "tok" })),
    serveApp: vi.fn(
      async () =>
        new Response("<h1>app</h1>", {
          headers: { "Content-Type": "text/html" },
        })
    ),
    appData: vi.fn(async () => ({ value: "v" })),
    appTool: vi.fn(async () => ({ value: "t" })),
    appToolList: vi.fn(async () => []),
  }
  live = { fetch: vi.fn(async () => new Response("live")) }
  getAgentByName.mockReset()
  getAgentByName.mockImplementation(async (ns: unknown) =>
    ns === HUB ? hub : bot
  )
  env = {
    UserHub: HUB,
    BotAgent: BOT,
    AppLive: { getByName: vi.fn(() => live) },
  } as unknown as Env
})

const get = (path: string, init?: RequestInit) =>
  handleAppRequest(new Request(`https://co.example.com${path}`, init), env)

describe("handleAppRequest", () => {
  it("ignores anything outside /apps/", async () => {
    expect(await get("/api/hooks/x")).toBeNull()
    expect(await get("/appsx/u/b/s/t/")).toBeNull()
    expect(getAgentByName).not.toHaveBeenCalled()
  })

  it("404s a link with a part missing", async () => {
    for (const path of ["/apps/", "/apps/u", "/apps/u/b/s", "/apps/u//s/t/"]) {
      expect((await get(path))!.status).toBe(404)
    }
    expect(getAgentByName).not.toHaveBeenCalled()
  })

  it("redirects to a trailing slash, keeping the query", async () => {
    const res = (await get("/apps/u/b/s/t?x=1"))!
    expect(res.status).toBe(301)
    expect(res.headers.get("Location")).toBe(
      "https://co.example.com/apps/u/b/s/t/?x=1"
    )
  })

  it("answers CORS preflight without waking anything", async () => {
    const res = (await get("/apps/u/b/s/t/_data", { method: "OPTIONS" }))!
    expect(res.status).toBe(204)
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*")
    expect(getAgentByName).not.toHaveBeenCalled()
  })

  it("404s bad percent-encoding", async () => {
    expect((await get("/apps/%E0%A4%A/b/s/t/"))!.status).toBe(404)
    expect((await get("/apps/u/b/s/t/%ZZ"))!.status).toBe(404)
    expect(getAgentByName).not.toHaveBeenCalled()
  })

  it("never wakes the bot of an unknown bot id", async () => {
    hub.hasBot.mockResolvedValue(false)
    expect((await get("/apps/u/nope/s/t/index.html"))!.status).toBe(404)
    expect(hub.hasBot).toHaveBeenCalledWith("nope")
    expect(getAgentByName).toHaveBeenCalledTimes(1)
    expect(getAgentByName).toHaveBeenCalledWith(HUB, "u")
  })

  it("decodes the user id and the path, and hands the token to the bot", async () => {
    await get("/apps/user%40x.com/b1/trip/tok/assets/a%20b.css")
    expect(getAgentByName).toHaveBeenCalledWith(HUB, "user@x.com")
    expect(bot.serveApp).toHaveBeenCalledWith(
      "trip",
      "tok",
      "assets/a b.css",
      expect.any(Request)
    )
  })

  it("serves the app root as an empty path", async () => {
    await get("/apps/u/b1/trip/tok/")
    expect(bot.serveApp).toHaveBeenCalledWith("trip", "tok", "", expect.any(Request))
  })

  it("sandboxes everything an app serves", async () => {
    const res = (await get("/apps/u/b1/trip/tok/"))!
    const csp = res.headers.get("Content-Security-Policy")!
    expect(csp).toMatch(/^sandbox allow-scripts /)
    // No same-origin: the app cannot reach the UI's cookies or storage.
    expect(csp).not.toContain("allow-same-origin")
    expect(csp).toContain(
      "connect-src 'self' https://co.example.com wss://co.example.com"
    )
    expect(csp).toContain("frame-ancestors 'self' https://co.example.com")
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer")
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(res.headers.get("Cache-Control")).toBe("no-cache")
    expect(res.headers.get("Content-Type")).toBe("text/html")
    expect(await res.text()).toBe("<h1>app</h1>")
  })

  it("uses ws: for a plain-http origin", async () => {
    const res = (await handleAppRequest(
      new Request("http://localhost:5173/apps/u/b1/trip/tok/"),
      env
    ))!
    expect(res.headers.get("Content-Security-Policy")).toContain(
      "ws://localhost:5173"
    )
  })

  it("keeps the app's own status and cache header, and overrides its CSP", async () => {
    bot.serveApp.mockResolvedValue(
      new Response("nope", {
        status: 403,
        statusText: "Forbidden",
        headers: {
          "Cache-Control": "max-age=60",
          "Content-Security-Policy": "default-src *",
        },
      })
    )
    const res = (await get("/apps/u/b1/trip/tok/x"))!
    expect(res.status).toBe(403)
    expect(res.headers.get("Cache-Control")).toBe("max-age=60")
    expect(res.headers.get("Content-Security-Policy")).toMatch(/^sandbox /)
  })

  it("serves the browser helper under both names, without asking the bot", async () => {
    for (const name of ["_coworkers.js", "_bdots.js"]) {
      const res = (await get(`/apps/u/b1/trip/tok/${name}`))!
      expect(res.status).toBe(200)
      expect(res.headers.get("Content-Type")).toMatch(/^text\/javascript/)
      expect(res.headers.get("Content-Security-Policy")).toMatch(/^sandbox /)
      expect(await res.text()).toContain("window.coworkers = window.bdots")
    }
    expect(bot.serveApp).not.toHaveBeenCalled()
    expect(bot.appLink).not.toHaveBeenCalled()
  })

  describe("_live", () => {
    it("needs a WebSocket upgrade", async () => {
      const res = (await get("/apps/u/b1/trip/tok/_live"))!
      expect(res.status).toBe(426)
      expect(live.fetch).not.toHaveBeenCalled()
    })

    it("checks the link before joining", async () => {
      bot.appLink.mockResolvedValue(null)
      const res = (await get("/apps/u/b1/trip/bad/_live", {
        headers: { Upgrade: "websocket" },
      }))!
      expect(res.status).toBe(404)
      expect(bot.appLink).toHaveBeenCalledWith("trip", "bad")
      expect(live.fetch).not.toHaveBeenCalled()
    })

    it("joins the app's own fan-out, tagged with the link", async () => {
      const res = (await get("/apps/u/b1/trip/tok/_live", {
        headers: { Upgrade: "WebSocket", "X-Coworkers-Link": "forged" },
      }))!
      expect(await res.text()).toBe("live")
      expect(env.AppLive.getByName).toHaveBeenCalledWith("u:b1:trip")
      const forwarded = live.fetch.mock.calls[0][0] as Request
      // The tag comes from the URL, not from a header the visitor sent.
      expect(forwarded.headers.get("X-Coworkers-Link")).toBe("tok")
    })
  })
})

describe("publicCaller", () => {
  it("shows an app only the label and mode", () => {
    expect(
      publicCaller({
        label: "Team",
        mode: "edit",
        token: "secret",
        ip: "1.2.3.4",
        owner: true,
        server: true,
      } as never)
    ).toEqual({ label: "Team", mode: "edit" })
  })
})

describe("appLiveName", () => {
  it("scopes to user, bot and app", () => {
    expect(appLiveName("u", "b", "s")).toBe("u:b:s")
  })
})

describe("MIME_TYPES", () => {
  it("gives text types a charset", () => {
    for (const ext of ["html", "css", "js", "txt", "md", "csv"]) {
      expect(MIME_TYPES[ext]).toMatch(/; charset=utf-8$/)
    }
    expect(MIME_TYPES.svg).toBe("image/svg+xml")
  })
})

describe("AppBinding (env.BOT in server.js)", () => {
  const caller = { label: "Team", mode: "edit", token: "tok", ip: "1.1.1.1" }
  const binding = () =>
    new AppBinding(
      { props: { userId: "u", botId: "b1", slug: "trip", caller } } as never,
      env
    )

  it("calls the bot as the app's server, scoped to its app", async () => {
    expect(await binding().list("items")).toBe("v")
    expect(getAgentByName).toHaveBeenCalledWith(BOT, expect.stringContaining("b1"))
    expect(bot.appData).toHaveBeenCalledWith(
      "trip",
      { ...caller, server: true },
      { op: "list", collection: "items" }
    )
  })

  it("turns update into a merging put with the id", async () => {
    await binding().update("items", "i1", { done: true, id: "other" })
    expect(bot.appData).toHaveBeenCalledWith("trip", expect.anything(), {
      op: "put",
      collection: "items",
      item: { done: true, id: "i1" },
      merge: true,
    })
  })

  it("throws the bot's refusal", async () => {
    bot.appData.mockResolvedValue({ error: "No such collection" })
    await expect(binding().get("x", "1")).rejects.toThrow("No such collection")
  })

  it("calls tools as the visitor, not as the server", async () => {
    expect(await binding().tool("search", { q: "x" })).toBe("t")
    expect(bot.appTool).toHaveBeenCalledWith("trip", caller, "search", { q: "x" })
    bot.appTool.mockResolvedValue({ error: "Not allowed" })
    await expect(binding().tool("search")).rejects.toThrow("Not allowed")
  })

  it("shows the caller without its token or IP", () => {
    expect(binding().caller()).toEqual({ label: "Team", mode: "edit" })
  })
})
