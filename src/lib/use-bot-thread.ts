import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { UIMessage } from "ai"
import type { MessageMeta } from "@/lib/types"

/**
 * A bot's chat, live: the server projects its Pi transcript as messages
 * and sends a frame whenever they change (see `BotThread` on the server).
 * Sending, stopping and answering cards are RPC calls; their effect comes
 * back as frames.
 */

type Frame = {
  type: "bot-thread"
  ids: string[]
  upsert: UIMessage[]
  busy: boolean
  error: string | null
  full?: boolean
}

type Socket = Pick<WebSocket, "addEventListener" | "removeEventListener">

export interface ThreadAgent extends Socket {
  stub: {
    sendMessage(text: string, metadata: MessageMeta): Promise<unknown>
    stop(): Promise<unknown>
    answerApproval(id: string, approved: boolean, reason?: string): Promise<unknown>
  }
}

export type ThreadStatus = "ready" | "submitted" | "streaming"

export function useBotThread(agent: ThreadAgent, initialMessages: UIMessage[]) {
  const [messages, setMessages] = useState<UIMessage[]>(initialMessages)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  // Sent but not yet in a frame: the chat shows "thinking" at once.
  const [submitted, setSubmitted] = useState(false)
  // The message just sent, shown until the server's copy arrives. The bot
  // reads the user's other bots and apps before it takes a message in,
  // which can take seconds.
  const [pending, setPending] = useState<UIMessage | null>(null)
  const pendingText = useRef<string | null>(null)
  const byId = useRef(new Map(initialMessages.map((m) => [m.id, m])))

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"bot-thread"')) {
        return
      }
      let frame: Frame
      try {
        frame = JSON.parse(event.data) as Frame
      } catch {
        return
      }
      if (frame.type !== "bot-thread") return
      if (frame.full) byId.current = new Map()
      // The server's copy is in, or the bot failed without taking it.
      if (
        pendingText.current !== null &&
        (frame.upsert.some(
          (m) => m.role === "user" && textOf(m) === pendingText.current
        ) ||
          (!frame.busy && frame.error))
      ) {
        pendingText.current = null
        setPending(null)
      }
      for (const message of frame.upsert) byId.current.set(message.id, message)
      const next = frame.ids.flatMap((id) => {
        const message = byId.current.get(id)
        return message ? [message] : []
      })
      // Keep only what the window shows; older ones live in the page's
      // "earlier" list (droppedFromFront).
      byId.current = new Map(next.map((m) => [m.id, m]))
      setMessages(next)
      setBusy(frame.busy)
      if (frame.busy) setSubmitted(false)
      setError(frame.error ? new Error(frame.error) : null)
    }
    agent.addEventListener("message", onMessage as EventListener)
    return () => agent.removeEventListener("message", onMessage as EventListener)
  }, [agent])

  const sendMessage = useCallback(
    async ({ text, metadata }: { text: string; metadata: MessageMeta }) => {
      setSubmitted(true)
      setError(null)
      pendingText.current = text.trim()
      setPending({
        id: `pending-${crypto.randomUUID()}`,
        role: "user",
        parts: [{ type: "text", text: text.trim() }],
        metadata: { at: Date.now(), ...metadata },
      })
      try {
        await agent.stub.sendMessage(text, metadata)
      } catch (err) {
        pendingText.current = null
        setPending(null)
        setSubmitted(false)
        setError(err instanceof Error ? err : new Error(String(err)))
      }
    },
    [agent]
  )

  const stop = useCallback(async () => {
    setSubmitted(false)
    await agent.stub.stop()
  }, [agent])

  const addToolApprovalResponse = useCallback(
    async ({ id, approved, reason }: { id: string; approved: boolean; reason?: string }) => {
      try {
        await agent.stub.answerApproval(id, approved, reason)
      } catch (err) {
        setError(err instanceof Error ? err : new Error(String(err)))
      }
    },
    [agent]
  )

  const shown = useMemo(
    () => (pending ? [...messages, pending] : messages),
    [messages, pending]
  )
  const status: ThreadStatus = busy ? "streaming" : submitted ? "submitted" : "ready"
  return { messages: shown, status, error, sendMessage, stop, addToolApprovalResponse }
}

function textOf(message: UIMessage) {
  return message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("")
    .trim()
}
