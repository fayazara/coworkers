import { describe, expect, it, vi } from "vitest"
import { frameCode, navCode } from "./browser-frame"
import type { SeenTab } from "./browser-frame"

interface Target {
  targetId: string
  type: string
  url: string
  title?: string
}

/** A fake `cdp` connector over a list of targets. */
function fakeCdp(
  targets: Target[],
  history: { currentIndex: number; entries: { id: number }[] } = {
    currentIndex: 0,
    entries: [{ id: 1 }],
  }
) {
  const send = vi.fn(async (req: { method: string; params?: unknown }) => {
    switch (req.method) {
      case "Target.getTargets":
        return { targetInfos: targets }
      case "Page.captureScreenshot":
        return { data: "JPEGDATA" }
      case "Page.getNavigationHistory":
        return history
      default:
        return {}
    }
  })
  const attachToTarget = vi.fn(async ({ targetId }: { targetId: string }) => ({
    sessionId: `s-${targetId}`,
  }))
  return { send, attachToTarget }
}

/** Run generated runtime code the way Code Mode would. */
async function run(code: string, cdp: ReturnType<typeof fakeCdp>) {
  const fn = new Function("cdp", `return (${code})`)(cdp) as () => Promise<unknown>
  return fn()
}

const page = (id: string, url: string, title = ""): Target => ({
  targetId: id,
  type: "page",
  url,
  title,
})

describe("frameCode", () => {
  it("returns null when there is only a blank or browser page", async () => {
    const cdp = fakeCdp([
      page("a", "about:blank"),
      page("b", "chrome://newtab/"),
      page("c", ""),
      { targetId: "w", type: "service_worker", url: "https://x.dev/sw.js" },
    ])
    expect(await run(frameCode([], undefined), cdp)).toBeNull()
    expect(cdp.attachToTarget).not.toHaveBeenCalled()
  })

  it("captures the newest real page on a first frame", async () => {
    const cdp = fakeCdp([
      page("blank", "about:blank"),
      page("a", "https://a.dev/", "A"),
      page("b", "https://b.dev/", "B"),
    ])
    const frame = await run(frameCode([], undefined), cdp)
    expect(frame).toEqual({
      type: "browser_screenshot",
      mediaType: "image/jpeg",
      data: "JPEGDATA",
      targetId: "b",
      url: "https://b.dev/",
      title: "B",
      tabs: [
        { targetId: "a", url: "https://a.dev/" },
        { targetId: "b", url: "https://b.dev/" },
      ],
    })
    expect(cdp.send).toHaveBeenCalledWith({
      method: "Page.captureScreenshot",
      params: { format: "jpeg", quality: 55 },
      sessionId: "s-b",
    })
  })

  it("prefers a tab that moved since the last frame", async () => {
    const seen: SeenTab[] = [
      { targetId: "a", url: "https://a.dev/" },
      { targetId: "b", url: "https://b.dev/" },
    ]
    const cdp = fakeCdp([
      page("a", "https://a.dev/next"),
      page("b", "https://b.dev/"),
    ])
    const frame = (await run(frameCode(seen, "b"), cdp)) as { targetId: string }
    expect(frame.targetId).toBe("a")
  })

  it("prefers a newly opened tab", async () => {
    const seen: SeenTab[] = [{ targetId: "a", url: "https://a.dev/" }]
    const cdp = fakeCdp([page("new", "https://n.dev/"), page("a", "https://a.dev/")])
    const frame = (await run(frameCode(seen, "a"), cdp)) as { targetId: string }
    expect(frame.targetId).toBe("new")
  })

  it("stays on the last shown tab when nothing moved", async () => {
    const seen: SeenTab[] = [
      { targetId: "a", url: "https://a.dev/" },
      { targetId: "b", url: "https://b.dev/" },
    ]
    const cdp = fakeCdp([page("a", "https://a.dev/"), page("b", "https://b.dev/")])
    const frame = (await run(frameCode(seen, "a"), cdp)) as { targetId: string }
    expect(frame.targetId).toBe("a")
  })

  it("falls back to the newest when the last tab closed", async () => {
    const seen: SeenTab[] = [
      { targetId: "a", url: "https://a.dev/" },
      { targetId: "b", url: "https://b.dev/" },
    ]
    const cdp = fakeCdp([page("a", "https://a.dev/"), page("b", "https://b.dev/")])
    const frame = (await run(frameCode(seen, "gone"), cdp)) as {
      targetId: string
    }
    expect(frame.targetId).toBe("b")
  })

  it("embeds seen tabs as data, so a hostile URL cannot inject code", async () => {
    const evil = 'https://x.dev/"];globalThis.pwned=1;//`${1}'
    const code = frameCode([{ targetId: "a\"'`", url: evil }], "x\";globalThis.pwned=2;//")
    const cdp = fakeCdp([page("a", "https://a.dev/")])
    await run(code, cdp)
    expect((globalThis as { pwned?: number }).pwned).toBeUndefined()
  })
})

describe("navCode", () => {
  it("goes back one history entry on the last shown tab", async () => {
    const cdp = fakeCdp(
      [page("a", "https://a.dev/"), page("b", "https://b.dev/")],
      { currentIndex: 2, entries: [{ id: 10 }, { id: 11 }, { id: 12 }] }
    )
    expect(await run(navCode("back", "b"), cdp)).toEqual({ moved: true })
    expect(cdp.attachToTarget).toHaveBeenCalledWith({ targetId: "b" })
    expect(cdp.send).toHaveBeenCalledWith({
      method: "Page.navigateToHistoryEntry",
      params: { entryId: 11 },
      sessionId: "s-b",
    })
  })

  it("goes forward", async () => {
    const cdp = fakeCdp([page("a", "https://a.dev/")], {
      currentIndex: 0,
      entries: [{ id: 1 }, { id: 2 }],
    })
    expect(await run(navCode("forward", "a"), cdp)).toEqual({ moved: true })
    expect(cdp.send).toHaveBeenCalledWith(
      expect.objectContaining({ params: { entryId: 2 } })
    )
  })

  it("does not move past either end of the history", async () => {
    const back = fakeCdp([page("a", "https://a.dev/")], {
      currentIndex: 0,
      entries: [{ id: 1 }],
    })
    expect(await run(navCode("back", "a"), back)).toEqual({ moved: false })
    const fwd = fakeCdp([page("a", "https://a.dev/")], {
      currentIndex: 0,
      entries: [{ id: 1 }],
    })
    expect(await run(navCode("forward", "a"), fwd)).toEqual({ moved: false })
    for (const cdp of [back, fwd]) {
      expect(cdp.send).not.toHaveBeenCalledWith(
        expect.objectContaining({ method: "Page.navigateToHistoryEntry" })
      )
    }
  })

  it("reloads", async () => {
    const cdp = fakeCdp([page("a", "https://a.dev/")])
    expect(await run(navCode("reload", "a"), cdp)).toEqual({ moved: true })
    expect(cdp.send).toHaveBeenCalledWith({
      method: "Page.reload",
      sessionId: "s-a",
    })
  })

  it("uses the first real page when there is no last tab", async () => {
    const cdp = fakeCdp([page("blank", "about:blank"), page("a", "https://a.dev/")])
    await run(navCode("reload", undefined), cdp)
    expect(cdp.attachToTarget).toHaveBeenCalledWith({ targetId: "a" })
  })

  it("does nothing without a page", async () => {
    const cdp = fakeCdp([])
    expect(await run(navCode("reload", "a"), cdp)).toEqual({ moved: false })
  })
})
