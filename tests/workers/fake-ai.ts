// A stand-in for the Workers AI binding (`env.AI`), injected by entry.ts.
// agents/models/pi-ai calls `env.AI.run(model, input, opts)`
// with an OpenAI chat-completions body for "@cf/..." models and reads the
// returned Response, so answering with chat-completions JSON drives Pi's
// real loop with no source change.
//
// The reply is scripted by directives in the newest user message:
//   [[call <tool> <json args>]]  -> one tool call (until a tool result comes back)
//   [[slow <ms>]]                -> wait (abortable) before answering
//   anything else                -> "Echo: <text>"
// After a tool result the model answers "Tool result: <result>".

function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((p: { text?: string } | string) =>
        typeof p === "string" ? p : p?.text || "")
      .join("\n")
  }
  return ""
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error("Request was aborted."))
    const timer = setTimeout(resolve, ms)
    if (signal) {
      signal.addEventListener("abort", () => {
        clearTimeout(timer)
        reject(new Error("Request was aborted."))
      })
    }
  })
}

let counter = 0

function reply(model: string, message: Record<string, unknown>) {
  return new Response(
    JSON.stringify({
      id: `fake-${++counter}`,
      object: "chat.completion",
      model,
      choices: [
        {
          index: 0,
          message: { role: "assistant", ...message },
          finish_reason: message.tool_calls ? "tool_calls" : "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
    { headers: { "content-type": "application/json" } }
  )
}

type ChatMessage = { role: string; content: unknown }

/** Every model call, in order, for tests to look at. */
export const calls: { model: string; messages: ChatMessage[] }[] = []

export function createFakeAI() {
  return {
    aiGatewayLogId: null,
    async run(
      model: string,
      input: { messages?: ChatMessage[] },
      options: { signal?: AbortSignal } = {}
    ) {
      const messages = input?.messages ?? []
      calls.push({ model, messages })
      const lastUser = messages.findLastIndex((m) => m.role === "user")
      const userText = lastUser === -1 ? "" : textOf(messages[lastUser].content)
      const after = messages.slice(lastUser + 1)
      const toolResult = after.findLast((m) => m.role === "tool")
      if (toolResult) {
        return reply(model, {
          content: `Tool result: ${textOf(toolResult.content).slice(0, 400)}`,
        })
      }
      const slow = /\[\[slow (\d+)\]\]/.exec(userText)
      if (slow) await sleep(Number(slow[1]), options.signal)
      const call = /\[\[call (\w+) (\{.*?\})\]\]/s.exec(userText)
      if (call) {
        return reply(model, {
          content: "",
          tool_calls: [
            {
              id: `call_${++counter}`,
              type: "function",
              function: { name: call[1], arguments: call[2] },
            },
          ],
        })
      }
      // BotAgent adds context lines such as "[Sent <date>]": skip those.
      const words =
        userText
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && !/^\[.*\]$/.test(line))
          .pop() ?? ""
      return reply(model, { content: `Echo: ${words.slice(0, 200)}` })
    },
    async fetch() {
      return new Response("fake AI binding: no gateway fetch", { status: 501 })
    },
  }
}
