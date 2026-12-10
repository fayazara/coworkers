import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BotSummary } from "./types"
import type { CachedBot } from "./bot-cache"

// The module keeps state at top level; load a fresh copy for every test.
let cache: typeof import("./bot-cache")
beforeEach(async () => {
  vi.resetModules()
  cache = await import("./bot-cache")
})
afterEach(() => {
  vi.restoreAllMocks()
})

const bot = (name: string) => ({ state: { name }, messages: [] }) as unknown as CachedBot

const summary = (id: string, over: Partial<BotSummary> = {}): BotSummary =>
  ({
    id,
    name: id,
    avatar: "default",
    status: "idle",
    preview: "",
    updatedAt: 0,
    unread: false,
    ...over,
  }) as BotSummary

describe("cachedBot", () => {
  it("returns a remembered bot that is idle and read", () => {
    const b = bot("a")
    cache.rememberBot("a", b)
    cache.syncBotSummaries([summary("a")])
    expect(cache.cachedBot("a")).toBe(b)
  })

  it("is empty before the hub has said anything about the bot", () => {
    cache.rememberBot("a", bot("a"))
    expect(cache.cachedBot("a")).toBeUndefined()
  })

  it("is empty for a bot that was never remembered", () => {
    cache.syncBotSummaries([summary("a")])
    expect(cache.cachedBot("a")).toBeUndefined()
  })

  it.each([
    ["has unread replies", { unread: true }],
    ["is running a turn", { status: "working" }],
    ["is thinking", { status: "thinking" }],
    ["is waiting on the user", { status: "action_needed" }],
  ] as [string, Partial<BotSummary>][])("is empty while the bot %s", (_n, over) => {
    cache.rememberBot("a", bot("a"))
    cache.syncBotSummaries([summary("a", over)])
    expect(cache.cachedBot("a")).toBeUndefined()
  })

  it("forgets bots the hub no longer lists (deleted)", () => {
    cache.rememberBot("a", bot("a"))
    cache.rememberBot("b", bot("b"))
    cache.syncBotSummaries([summary("a"), summary("b")])
    cache.syncBotSummaries([summary("b")])
    expect(cache.cachedBot("a")).toBeUndefined()
    expect(cache.cachedBot("b")).toBeDefined()
  })

  it("trusts a bot again once it is back to idle and read", () => {
    cache.rememberBot("a", bot("a"))
    cache.syncBotSummaries([summary("a", { unread: true })])
    expect(cache.cachedBot("a")).toBeUndefined()
    cache.syncBotSummaries([summary("a")])
    expect(cache.cachedBot("a")).toBeDefined()
  })

  it("keeps the newest copy remembered", () => {
    const newer = bot("new")
    cache.rememberBot("a", bot("old"))
    cache.rememberBot("a", newer)
    cache.syncBotSummaries([summary("a")])
    expect(cache.cachedBot("a")).toBe(newer)
  })
})

describe("fetchBot", () => {
  it("is undefined until the hub's socket is open", async () => {
    await expect(cache.fetchBot("a")).resolves.toBeUndefined()
  })

  it("fetches over the socket once set", async () => {
    const b = bot("a")
    const fetcher = vi.fn(async () => b)
    cache.setBotFetcher(fetcher)
    await expect(cache.fetchBot("a")).resolves.toBe(b)
    expect(fetcher).toHaveBeenCalledWith("a")
  })

  it("passes on null for a bot the hub does not have", async () => {
    cache.setBotFetcher(async () => null)
    await expect(cache.fetchBot("gone")).resolves.toBeNull()
  })

  it("is undefined when the socket call fails, so the caller falls back", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    cache.setBotFetcher(async () => {
      throw new Error("socket closed")
    })
    await expect(cache.fetchBot("a")).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })

  it("stops using the socket once cleared", async () => {
    const fetcher = vi.fn(async () => bot("a"))
    cache.setBotFetcher(fetcher)
    cache.setBotFetcher(null)
    await expect(cache.fetchBot("a")).resolves.toBeUndefined()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
