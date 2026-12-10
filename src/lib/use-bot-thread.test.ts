// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react"
import type { UIMessage } from "ai"
import { describe, expect, it, vi } from "vitest"
import { useBotThread, type ThreadAgent } from "./use-bot-thread"

/** A fake agent socket the test pushes frames into. */
function fakeAgent(send: (text: string) => Promise<unknown> = async () => {}) {
  const target = new EventTarget()
  const agent = Object.assign(target, {
    stub: {
      sendMessage: vi.fn((text: string) => send(text)),
      stop: vi.fn(async () => {}),
      answerApproval: vi.fn(async () => {}),
    },
  }) as unknown as ThreadAgent
  const frame = (f: { ids: string[]; upsert: UIMessage[]; busy: boolean; error?: string | null }) =>
    act(() => {
      target.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "bot-thread", error: null, ...f }),
        })
      )
    })
  return { agent, frame }
}

const user = (id: string, text: string): UIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
})

describe("useBotThread", () => {
  it("shows a sent message at once, until the server's copy arrives", async () => {
    let release!: () => void
    const { agent, frame } = fakeAgent(() => new Promise<void>((r) => (release = r)))
    const { result } = renderHook(() => useBotThread(agent, []))

    act(() => {
      void result.current.sendMessage({ text: "  Hello there ", metadata: {} })
    })
    expect(result.current.status).toBe("submitted")
    expect(result.current.messages).toHaveLength(1)
    expect(result.current.messages[0]).toMatchObject({
      role: "user",
      parts: [{ type: "text", text: "Hello there" }],
    })

    await frame({ ids: ["m1"], upsert: [user("m1", "Hello there")], busy: true })
    expect(result.current.messages.map((m) => m.id)).toEqual(["m1"])
    expect(result.current.status).toBe("streaming")
    await act(async () => release())
  })

  it("keeps it while other messages arrive", async () => {
    const { agent, frame } = fakeAgent()
    const { result } = renderHook(() => useBotThread(agent, []))
    await act(() => result.current.sendMessage({ text: "Second", metadata: {} }))

    await frame({ ids: ["m0"], upsert: [user("m0", "First")], busy: true })
    expect(result.current.messages.map((m) => m.role)).toEqual(["user", "user"])
    expect(result.current.messages.at(-1)?.id).toMatch(/^pending-/)
  })

  it("drops it when sending fails, with the error", async () => {
    const { agent } = fakeAgent(async () => {
      throw new Error("Offline")
    })
    const { result } = renderHook(() => useBotThread(agent, []))
    await act(() => result.current.sendMessage({ text: "Hi", metadata: {} }))
    expect(result.current.messages).toEqual([])
    expect(result.current.error?.message).toBe("Offline")
    expect(result.current.status).toBe("ready")
  })

  it("drops it when the bot fails without taking it", async () => {
    const { agent, frame } = fakeAgent()
    const { result } = renderHook(() => useBotThread(agent, []))
    await act(() => result.current.sendMessage({ text: "Hi", metadata: {} }))
    await frame({ ids: [], upsert: [], busy: false, error: "The model is unavailable." })
    expect(result.current.messages).toEqual([])
    expect(result.current.error?.message).toBe("The model is unavailable.")
  })
})
