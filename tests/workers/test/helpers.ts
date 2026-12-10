import { SELF, env } from "cloudflare:test"
import { getAgentByName } from "agents"
import type { UIMessage } from "ai"
import type { BotAgent } from "../../../src/agents/bot-agent"
import type { UserHub } from "../../../src/agents/user-hub"

export type Part = UIMessage["parts"][number] & {
  state?: string
  toolCallId?: string
  input?: unknown
  output?: unknown
  errorText?: string
  approval?: { id: string; approved?: boolean; reason?: string }
}

type ThreadFrame = {
  type: "bot-thread"
  ids: string[]
  upsert: UIMessage[]
  busy: boolean
  error: string | null
  full?: boolean
}

export function uniqueUser() {
  return `u${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`
}

export function hubStub(userId: string) {
  return getAgentByName(
    env.UserHub as unknown as DurableObjectNamespace<UserHub>,
    userId
  )
}

export function botStub(userId: string, botId: string) {
  return getAgentByName(
    env.BotAgent as unknown as DurableObjectNamespace<BotAgent>,
    `${userId}:${botId}`
  )
}

export async function waitFor<T>(
  check: () => T | undefined | null | false | Promise<T | undefined | null | false>,
  what: string,
  timeoutMs = 10_000
): Promise<T> {
  const start = Date.now()
  let last: unknown
  for (;;) {
    try {
      const value = await check()
      if (value) return value
    } catch (err) {
      last = err
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `Timed out waiting for ${what}${last ? ` (last error: ${String(last)})` : ""}`
      )
    }
    await new Promise((r) => setTimeout(r, 25))
  }
}

export function textOf(message: UIMessage) {
  return message.parts
    .map((p) => (p.type === "text" ? (p as { text: string }).text : ""))
    .join("")
}

export function toolParts(messages: UIMessage[], tool?: string): Part[] {
  return messages.flatMap((m) =>
    (m.parts as Part[]).filter((p) =>
      tool ? p.type === `tool-${tool}` : p.type.startsWith("tool-")
    )
  )
}

/**
 * A chat as the browser has one: a WebSocket to the bot through the
 * Worker's /agents/* route, the `bot-thread` frames applied as
 * use-bot-thread.ts does, and callables over the agents RPC protocol.
 */
export class ChatClient {
  readonly frames: ThreadFrame[] = []
  readonly #byId = new Map<string, UIMessage>()
  #ids: string[] = []
  busy = false
  error: string | null = null
  #pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()

  private constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => {
      const data = JSON.parse(String(event.data))
      if (data.type === "bot-thread") this.#apply(data as ThreadFrame)
      if (data.type === "rpc" && this.#pending.has(data.id)) {
        if (data.done === false) return
        const pending = this.#pending.get(data.id)!
        this.#pending.delete(data.id)
        if (data.success) pending.resolve(data.result)
        else pending.reject(new Error(String(data.error)))
      }
    })
  }

  static async open(userId: string, botId: string) {
    const name = `${userId}:${botId}`
    const res = await SELF.fetch(`https://bots.test/agents/bot-agent/${name}`, {
      headers: { Upgrade: "websocket" },
    })
    if (!res.webSocket) {
      throw new Error(`No WebSocket: ${res.status} ${await res.text()}`)
    }
    res.webSocket.accept()
    return new ChatClient(res.webSocket)
  }

  #apply(frame: ThreadFrame) {
    this.frames.push(frame)
    if (frame.full) this.#byId.clear()
    for (const m of frame.upsert) this.#byId.set(m.id, m)
    this.#ids = frame.ids
    this.busy = frame.busy
    this.error = frame.error
  }

  get messages(): UIMessage[] {
    return this.#ids.map((id) => this.#byId.get(id)).filter(Boolean) as UIMessage[]
  }

  call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    const id = crypto.randomUUID()
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.ws.send(JSON.stringify({ type: "rpc", id, method, args }))
    })
  }

  /** The newest assistant text that matches. */
  reply(match: string | RegExp) {
    return this.messages.findLast(
      (m) =>
        m.role === "assistant" &&
        (typeof match === "string"
          ? textOf(m).includes(match)
          : match.test(textOf(m)))
    )
  }

  waitIdle(what = "the turn to end") {
    return waitFor(() => !this.busy && this.frames.length > 0, what)
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // already closed
    }
  }
}

/** A bot made the way the app makes one (UserHub.createBot), set up. */
export async function createBot(userId: string) {
  const hub = await hubStub(userId)
  const summary = await hub.createBot()
  const bot = await botStub(userId, summary.id)
  // Setup (workspace folders, greeting) finishes in the hub's waitUntil.
  await waitFor(
    async () => (await bot.transcript(5)).length > 0,
    "the new bot's greeting"
  )
  return { hub, bot, summary }
}

/** The fake model's directive for one tool call (see fake-ai.ts). */
export function callDirective(tool: string, args: Record<string, unknown>) {
  return `[[call ${tool} ${JSON.stringify(args)}]]`
}
