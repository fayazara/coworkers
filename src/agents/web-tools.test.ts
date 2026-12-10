import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createWebTools } from "./web-tools"
import type { WebToolsOptions } from "./web-tools"

type Action = string
type Reply = Response | ((options: Record<string, unknown>) => Response)

/** A fake Browser Run: one reply per call, in order. */
function fakeBrowser(...replies: Reply[]) {
  const calls: { action: Action; options: Record<string, unknown> }[] = []
  const quickAction = vi.fn(
    async (action: Action, options: Record<string, unknown>) => {
      calls.push({ action, options })
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)]
      return typeof reply === "function" ? reply(options) : reply.clone()
    }
  )
  return { quickAction, calls }
}

const ok = (result: unknown, meta?: Record<string, unknown>) =>
  Response.json({ success: true, result, ...(meta ? { meta } : {}) })

function setup(
  browser: ReturnType<typeof fakeBrowser>,
  patch: Partial<WebToolsOptions> = {}
) {
  const save = vi.fn(
    async (path: string, _content: string | Uint8Array) => `/workspace/${path}`
  )
  const tools = createWebTools({
    browser: browser as unknown as BrowserRun,
    engine: "kitesurf",
    save,
    ...patch,
  })
  const call = (name: string, input: unknown) =>
    tools[name].execute!(input as never, {
      toolCallId: "c",
      messages: [],
    } as never) as Promise<Record<string, unknown>>
  return { tools, save, call }
}

const long = (n: number) => "word ".repeat(Math.ceil(n / 5)).slice(0, n)

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe("createWebTools", () => {
  it("offers crawl only when it is configured", () => {
    expect(Object.keys(setup(fakeBrowser()).tools)).not.toContain("browser_crawl")
    expect(
      Object.keys(
        setup(fakeBrowser(), { startCrawl: async () => ({ jobId: "j" }) }).tools
      )
    ).toContain("browser_crawl")
  })

  it("needs a url or html", async () => {
    const { call } = setup(fakeBrowser(ok("x")), { engine: "chromium" })
    await expect(call("browser_markdown", {})).rejects.toThrow(
      "Provide either `url` or `html`."
    )
  })

  it("only takes real URLs", () => {
    const { tools } = setup(fakeBrowser())
    const schema = tools.browser_markdown.inputSchema as unknown as {
      safeParse(v: unknown): { success: boolean }
    }
    expect(schema.safeParse({ url: "not a url" }).success).toBe(false)
    expect(schema.safeParse({ url: "https://example.com" }).success).toBe(true)
  })
})

describe("browser_markdown", () => {
  it("uses Kitesurf when its page is usable", async () => {
    const browser = fakeBrowser(ok(long(500), { title: "T" }))
    const { call } = setup(browser)
    const out = await call("browser_markdown", { url: "https://a.dev/x" })
    expect(out).toMatchObject({
      engine: "kitesurf",
      title: "T",
      url: "https://a.dev/x",
    })
    expect(browser.calls[0].options).toMatchObject({
      url: "https://a.dev/x",
      browser: "kitesurf",
    })
  })

  it("retries on Chromium when Kitesurf's page is too short", async () => {
    const browser = fakeBrowser(ok("tiny"), ok(long(300)))
    const { call } = setup(browser)
    const out = await call("browser_markdown", { url: "https://a.dev/" })
    expect(out.engine).toBe("chromium")
    expect(browser.calls).toHaveLength(2)
    expect(browser.calls[1].options).not.toHaveProperty("browser")
  })

  it("retries on Chromium when Kitesurf got an error page", async () => {
    const browser = fakeBrowser(ok(long(500), { status: 403 }), ok(long(500)))
    const { call } = setup(browser)
    expect((await call("browser_markdown", { url: "https://a.dev/" })).engine).toBe(
      "chromium"
    )
  })

  it("retries on Chromium when Kitesurf throws", async () => {
    const browser = fakeBrowser(
      Response.json({ errors: [{ message: "boom" }] }, { status: 500 }),
      ok(long(500))
    )
    const { call } = setup(browser)
    expect((await call("browser_markdown", { url: "https://a.dev/" })).engine).toBe(
      "chromium"
    )
  })

  it("goes straight to Chromium when that is the engine", async () => {
    const browser = fakeBrowser(ok("short is fine here"))
    const { call } = setup(browser, { engine: "chromium" })
    expect(await call("browser_markdown", { html: "<p>x</p>" })).toEqual({
      engine: "chromium",
      markdown: "short is fine here",
    })
    expect(browser.calls).toHaveLength(1)
    expect(browser.calls[0].options).toEqual({ html: "<p>x</p>" })
  })

  it("warns when the site answered with an error status", async () => {
    const browser = fakeBrowser(ok("Forbidden", { status: 403, finalUrl: "https://a.dev/login" }))
    const { call } = setup(browser, { engine: "chromium" })
    const out = await call("browser_markdown", { url: "https://a.dev/" })
    expect(out).toMatchObject({ status: 403, url: "https://a.dev/login" })
    expect(out.warning).toMatch(/HTTP 403/)
  })

  it("waits for a selector with a timeout, and for the network when asked", async () => {
    const browser = fakeBrowser(ok("x"))
    const { call } = setup(browser, { engine: "chromium" })
    await call("browser_markdown", {
      url: "https://a.dev/",
      waitForSelector: "#app",
      waitForNetwork: true,
    })
    expect(browser.calls[0].options).toMatchObject({
      waitForSelector: { selector: "#app", timeout: 15_000 },
      bestAttempt: true,
      gotoOptions: { waitUntil: "networkidle2" },
    })
  })

  it("saves a long page with an outline, a preview and the path", async () => {
    const lines = [
      "# Title",
      long(10_000),
      "## Part two",
      long(10_000),
      "##### too deep",
      "#### Four",
      "#nospace",
    ]
    const markdown = lines.join("\n")
    const { call, save } = setup(fakeBrowser(ok(markdown)), { engine: "chromium" })
    const out = await call("browser_markdown", {
      url: "https://www.Example.com/Docs/Intro?x=1",
    })
    const [path, content] = save.mock.calls[0]
    expect(path).toMatch(
      /^downloads\/web\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-example-com-docs-intro\.md$/
    )
    expect(content).toBe(markdown)
    expect(out).toMatchObject({
      savedTo: `/workspace/${path}`,
      chars: markdown.length,
      lines: lines.length,
      outline: ["1: # Title", "3: ## Part two", "6: #### Four"],
    })
    expect((out.preview as string).length).toBe(4_000)
    expect(out).not.toHaveProperty("markdown")
  })

  it("returns a page of exactly the limit inline", async () => {
    const { call, save } = setup(fakeBrowser(ok("a".repeat(20_000))), {
      engine: "chromium",
    })
    expect(await call("browser_markdown", { html: "x" })).toHaveProperty("markdown")
    expect(save).not.toHaveBeenCalled()
  })

  it("names raw HTML pages 'page'", async () => {
    const { call, save } = setup(fakeBrowser(ok("a".repeat(20_001))), {
      engine: "chromium",
    })
    await call("browser_markdown", { html: "x" })
    expect(save.mock.calls[0][0]).toMatch(/-page\.md$/)
  })
})

describe("Browser Run errors", () => {
  it("reports the first error with its detail", async () => {
    const { call } = setup(
      fakeBrowser(
        Response.json(
          { errors: [{ message: "Navigation failed", detail: "timeout" }] },
          { status: 422 }
        )
      ),
      { engine: "chromium" }
    )
    await expect(call("browser_links", { url: "https://a.dev/" })).rejects.toThrow(
      "Navigation failed: timeout"
    )
  })

  it("falls back to the status when the body is not JSON", async () => {
    const { call } = setup(fakeBrowser(new Response("oops", { status: 502 })), {
      engine: "chromium",
    })
    await expect(call("browser_links", { url: "https://a.dev/" })).rejects.toThrow(
      "Browser Run returned HTTP 502"
    )
  })

  it("reports an unsuccessful 200", async () => {
    const { call } = setup(
      fakeBrowser(Response.json({ success: false, errors: [] })),
      { engine: "chromium" }
    )
    await expect(call("browser_links", { url: "https://a.dev/" })).rejects.toThrow(
      "Browser Run failed"
    )
  })
})

describe("browser_extract", () => {
  const input = {
    url: "https://a.dev/",
    prompt: "the items",
    schema: { type: "object" },
  }

  it("sends the prompt and schema to the default extractor", async () => {
    const browser = fakeBrowser(ok({ items: [1] }))
    const { call } = setup(browser)
    expect(await call("browser_extract", input)).toMatchObject({
      engine: "kitesurf",
      data: { items: [1] },
    })
    expect(browser.calls[0]).toMatchObject({
      action: "json",
      options: {
        prompt: "the items",
        response_format: { type: "json_schema", json_schema: { type: "object" } },
      },
    })
  })

  it("retries on Chromium when Kitesurf extracts nothing", async () => {
    const browser = fakeBrowser(ok({}), ok({ items: [1] }))
    const { call } = setup(browser)
    expect((await call("browser_extract", input)).engine).toBe("chromium")
  })

  it("adds what the extractor said, clipped, and what to try instead", async () => {
    const raw = "x".repeat(1000)
    const { call } = setup(
      fakeBrowser(
        Response.json(
          { errors: [{ message: "Bad output" }], rawAiResponse: raw },
          { status: 400 }
        )
      ),
      { engine: "chromium" }
    )
    const err = (await call("browser_extract", input).catch((e) => e)) as Error
    expect(err.message).toMatch(/^Bad output \(the extractor replied: x+…\)\. /)
    expect(err.message).toContain("browser_scrape")
    // 300 characters of the reply at most.
    expect(err.message.match(/x+…/)![0].length).toBe(300)
  })

  it("saves a large result to a file", async () => {
    const big = { items: Array.from({ length: 2000 }, (_, i) => ({ name: `item ${i}` })) }
    const { call, save } = setup(fakeBrowser(ok(big)), { engine: "chromium" })
    const out = await call("browser_extract", input)
    expect(out.truncated).toBe(true)
    expect(save.mock.calls[0][0]).toMatch(/^downloads\/web\/.*-a-dev\.json$/)
    expect(JSON.parse(save.mock.calls[0][1] as string)).toEqual(big)
    expect((out.data as string).length).toBeLessThanOrEqual(4_000)
  })

  it("requires a schema object", () => {
    const { tools } = setup(fakeBrowser())
    const schema = tools.browser_extract.inputSchema as unknown as {
      safeParse(v: unknown): { success: boolean }
    }
    expect(schema.safeParse({ url: "https://a.dev", prompt: "x" }).success).toBe(false)
    expect(
      schema.safeParse({ url: "https://a.dev", prompt: "x", schema: "nope" }).success
    ).toBe(false)
  })
})

describe("browser_links", () => {
  it("drops duplicates and passes the filters", async () => {
    const browser = fakeBrowser(ok(["https://a", "https://b", "https://a"]))
    const { call } = setup(browser, { engine: "chromium" })
    expect(
      await call("browser_links", {
        url: "https://a.dev/",
        visibleOnly: true,
        sameSiteOnly: true,
      })
    ).toEqual({ url: "https://a.dev/", links: ["https://a", "https://b"] })
    expect(browser.calls[0].options).toMatchObject({
      visibleLinksOnly: true,
      excludeExternalLinks: true,
    })
  })

  it("never uses Kitesurf", async () => {
    const browser = fakeBrowser(ok([]))
    await setup(browser).call("browser_links", { url: "https://a.dev/" })
    expect(browser.calls[0].options).not.toHaveProperty("browser")
  })

  it("saves all links past 200, showing the first 200", async () => {
    const links = Array.from({ length: 250 }, (_, i) => `https://a.dev/${i}`)
    const { call, save } = setup(fakeBrowser(ok(links)), { engine: "chromium" })
    const out = await call("browser_links", { url: "https://a.dev/" })
    expect(out.total).toBe(250)
    expect(out.links).toHaveLength(200)
    expect(save.mock.calls[0][0]).toMatch(/-a-dev-links\.txt$/)
    expect(save.mock.calls[0][1]).toBe(`${links.join("\n")}\n`)
  })
})

describe("browser_scrape", () => {
  const el = (text: string, attributes: { name: string; value: string }[] = []) => ({
    text,
    html: `<a>${text}</a>`,
    attributes,
    height: 0,
    width: 0,
    top: 0,
    left: 0,
  })

  it("cleans text and drops noisy attributes", async () => {
    const browser = fakeBrowser(
      ok([
        {
          selector: "a",
          results: [
            el("  Hello \n\n  world  ", [
              { name: "href", value: "/x" },
              { name: "class", value: "btn" },
              { name: "style", value: "color:red" },
              { name: "title", value: "t".repeat(400) },
            ]),
            el("plain"),
          ],
        },
      ])
    )
    const { call } = setup(browser, { engine: "chromium" })
    const out = await call("browser_scrape", {
      url: "https://a.dev/",
      selectors: ["a"],
    })
    const items = (out.data as { items: Record<string, unknown>[] }[])[0].items
    expect(items[0].text).toBe("Hello world")
    expect(items[0].attrs).toEqual({ href: "/x", title: expect.any(String) })
    expect(((items[0].attrs as { title: string }).title).length).toBe(300)
    expect(items[1]).toEqual({ text: "plain" })
    expect(browser.calls[0].options).toMatchObject({
      elements: [{ selector: "a" }],
    })
  })

  it("includes HTML only when asked", async () => {
    const { call } = setup(fakeBrowser(ok([{ selector: "a", results: [el("x")] }])), {
      engine: "chromium",
    })
    const out = await call("browser_scrape", {
      url: "https://a.dev/",
      selectors: ["a"],
      includeHtml: true,
    })
    expect((out.data as { items: { html?: string }[] }[])[0].items[0].html).toBe(
      "<a>x</a>"
    )
  })

  it("clips long element text", async () => {
    const { call } = setup(
      fakeBrowser(ok([{ selector: "p", results: [el("y".repeat(5000))] }])),
      { engine: "chromium" }
    )
    const out = await call("browser_scrape", { html: "x", selectors: ["p"] })
    expect(
      ((out.data as { items: { text: string }[] }[])[0].items[0].text).length
    ).toBe(2_000)
  })

  it("saves big results and previews a few items per selector, without HTML", async () => {
    const results = Array.from({ length: 200 }, (_, i) => el(`item ${i} ${"z".repeat(100)}`))
    const { call, save } = setup(
      fakeBrowser(ok([{ selector: "li", results }])),
      { engine: "chromium" }
    )
    const out = await call("browser_scrape", {
      url: "https://a.dev/",
      selectors: ["li"],
      includeHtml: true,
    })
    expect(out.truncated).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
    const preview = out.data as { count: number; items: { html?: string }[] }[]
    expect(preview[0].count).toBe(200)
    expect(preview[0].items).toHaveLength(60)
    expect(preview[0].items[0].html).toBeUndefined()
  })

  it("takes one to ten selectors", () => {
    const { tools } = setup(fakeBrowser())
    const schema = tools.browser_scrape.inputSchema as unknown as {
      safeParse(v: unknown): { success: boolean }
    }
    expect(schema.safeParse({ html: "x", selectors: [] }).success).toBe(false)
    expect(
      schema.safeParse({ html: "x", selectors: Array(11).fill("a") }).success
    ).toBe(false)
  })
})

describe("browser_screenshot and browser_pdf", () => {
  const bytes = new Uint8Array([1, 2, 3, 4])

  it("saves a screenshot with sensible defaults", async () => {
    const browser = fakeBrowser(new Response(bytes))
    const { call, save } = setup(browser)
    const out = await call("browser_screenshot", {
      url: "https://a.dev/pricing",
    })
    expect(browser.calls[0]).toMatchObject({
      action: "screenshot",
      options: {
        url: "https://a.dev/pricing",
        viewport: { width: 1280, height: 800 },
        screenshotOptions: { type: "jpeg", quality: 80, fullPage: false },
      },
    })
    // Screenshots are for people: never Kitesurf.
    expect(browser.calls[0].options).not.toHaveProperty("browser")
    const [path, data] = save.mock.calls[0]
    expect(path).toMatch(/^artifacts\/screenshots\/.*-a-dev-pricing\.jpg$/)
    expect(data).toEqual(bytes)
    expect(out).toMatchObject({ mediaType: "image/jpeg", bytes: 4 })
  })

  it("names the file from the name given, made safe", async () => {
    const { call, save } = setup(fakeBrowser(new Response(bytes)))
    await call("browser_screenshot", {
      url: "https://a.dev/",
      name: "../../etc/Passwd Page!",
    })
    expect(save.mock.calls[0][0]).toMatch(
      /^artifacts\/screenshots\/[\dT-]+-etc-passwd-page\.jpg$/
    )
  })

  it("caps a slug at 60 characters", async () => {
    const { call, save } = setup(fakeBrowser(new Response(bytes)))
    await call("browser_screenshot", { url: "https://a.dev/", name: "n".repeat(200) })
    const name = (save.mock.calls[0][0] as string).split("/").pop()!
    expect(name).toMatch(new RegExp(`-${"n".repeat(60)}\\.jpg$`))
  })

  it("throws on a failed screenshot without saving", async () => {
    const { call, save } = setup(
      fakeBrowser(Response.json({ errors: [{ message: "Timed out" }] }, { status: 504 }))
    )
    await expect(
      call("browser_screenshot", { url: "https://a.dev/" })
    ).rejects.toThrow("Timed out")
    expect(save).not.toHaveBeenCalled()
  })

  it("saves a PDF, A4 portrait by default", async () => {
    const browser = fakeBrowser(new Response(bytes))
    const { call, save } = setup(browser)
    expect(await call("browser_pdf", { html: "<h1>Report</h1>", name: "Weekly report" })).toMatchObject({
      mediaType: "application/pdf",
      bytes: 4,
    })
    expect(browser.calls[0].options).toMatchObject({
      html: "<h1>Report</h1>",
      pdfOptions: { format: "a4", landscape: false, printBackground: true },
    })
    expect(save.mock.calls[0][0]).toMatch(/^artifacts\/pdfs\/.*-weekly-report\.pdf$/)
  })
})

describe("browser_crawl", () => {
  it("starts a job and returns at once", async () => {
    const startCrawl = vi.fn(async () => ({ jobId: "job1" }))
    const { call } = setup(fakeBrowser(), { startCrawl })
    const input = { url: "https://docs.a.dev/", purpose: "read the docs", limit: 5 }
    expect(await call("browser_crawl", input)).toMatchObject({ started: "job1" })
    expect(startCrawl).toHaveBeenCalledWith(input)
  })

  it("caps pages and depth", () => {
    const { tools } = setup(fakeBrowser(), {
      startCrawl: async () => ({ jobId: "j" }),
    })
    const schema = tools.browser_crawl.inputSchema as unknown as {
      safeParse(v: unknown): { success: boolean }
    }
    const base = { url: "https://a.dev/", purpose: "x" }
    expect(schema.safeParse({ ...base, limit: 201 }).success).toBe(false)
    expect(schema.safeParse({ ...base, depth: 11 }).success).toBe(false)
    expect(schema.safeParse({ ...base, limit: 0 }).success).toBe(false)
    expect(schema.safeParse({ ...base, limit: 200, depth: 10 }).success).toBe(true)
  })
})
