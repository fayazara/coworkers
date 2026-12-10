import type {
  AssistantMessage,
  JsonValue,
  Message,
  ToolResultMessage,
} from "@earendil-works/pi-ai"
import type { EntryRecord, LiveState } from "@earendil-works/pi-durable"
import type { UIMessage } from "ai"
import type { MessageMeta, MessageOrigin } from "@/lib/types"

/**
 * The thread the UI renders, projected from Pi's transcript.
 *
 * Pi keeps entries: the user's inputs, each assistant message, each tool
 * result. The thread keeps the shape the UI was built on (AI SDK
 * `UIMessage`s): a user message per input, and one assistant message per
 * stretch of the bot's work between inputs, with its text and tool calls
 * as parts. A tool part's state comes from the result entry, the live
 * view (running, parked) and the bot's approvals table.
 *
 * Pure, so it can be tested without a Durable Object.
 */

/** Entry kind of an input the bot placed itself, with who sent it. */
export const INPUT_KIND = "app.input"
/** Entry kind of a message the bot shows without the model writing it. */
export const NOTICE_KIND = "app.notice"

/**
 * Where an input came from: "chat" for what the user typed, otherwise the
 * kind of its origin (routine, email, webhook, bot, ...). The auto-mode
 * reviewer trusts only what the user wrote (see `USER_SOURCES`).
 */
export type InputSource = "chat" | MessageOrigin["kind"]

export type InputData = {
  /** The UI message id. */
  readonly id: string
  readonly text: string
  readonly metadata: MessageMeta
  readonly source: InputSource
}

export type NoticeData = {
  readonly id: string
  readonly parts: UIMessage["parts"]
  readonly metadata?: MessageMeta
}

/** An approval card's state, by tool call id. */
export type ApprovalView = {
  readonly status: "pending" | "approved" | "denied" | "expired"
  readonly reason?: string | null
}

export type ProjectInput = {
  readonly entries: readonly EntryRecord[]
  readonly live?: LiveState
  readonly approvals: ReadonlyMap<string, ApprovalView>
  /** Extra metadata on assistant messages, such as how long they took. */
  readonly meta: ReadonlyMap<string, MessageMeta>
  /** Messages pruned from the thread (Pi cannot delete entries). */
  readonly hidden: ReadonlySet<string>
}

type Part = UIMessage["parts"][number]

type ToolPart = {
  type: string
  toolCallId: string
  state: string
  input: unknown
  output?: unknown
  errorText?: string
  approval?: { id: string; approved?: boolean; reason?: string }
}

export function inputData(entry: EntryRecord): InputData | null {
  if (entry.kind !== INPUT_KIND) return null
  return entry.data as unknown as InputData
}

function userText(message: Message | undefined): string {
  if (message?.role !== "user") return ""
  return typeof message.content === "string"
    ? message.content
    : message.content
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("\n")
}

/** The id of the assistant message that follows boundary entry `after`. */
export function replyId(after: number) {
  return `r${after}`
}

function assistantParts(
  message: AssistantMessage,
  streaming: boolean
): Part[] {
  const parts: Part[] = [{ type: "step-start" } as Part]
  for (const content of message.content) {
    if (content.type === "text") {
      parts.push({
        type: "text",
        text: content.text,
        state: streaming ? "streaming" : "done",
      } as Part)
    } else if (content.type === "thinking") {
      if (content.thinking.trim()) {
        parts.push({
          type: "reasoning",
          text: content.thinking,
          state: streaming ? "streaming" : "done",
        } as Part)
      }
    } else if (content.type === "toolCall") {
      parts.push({
        type: `tool-${content.name}`,
        toolCallId: content.id,
        state: streaming ? "input-streaming" : "input-available",
        input: content.arguments,
      } as unknown as Part)
    }
  }
  return parts
}

function resultText(result: ToolResultMessage) {
  return result.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n")
}

function applyResult(part: ToolPart, result: ToolResultMessage, approval?: ApprovalView) {
  const details = result.details as JsonValue | undefined
  if (result.isError) {
    const text = resultText(result)
    if (approval?.status === "denied" || approval?.status === "expired") {
      part.state = "output-denied"
      part.approval = {
        id: part.toolCallId,
        approved: false,
        ...(approval.reason ? { reason: approval.reason } : {}),
      }
      part.errorText = text
      return
    }
    part.state = "output-error"
    part.errorText = text || "The tool failed."
    return
  }
  part.state = "output-available"
  part.output = details !== undefined && details !== null ? details : resultText(result)
  if (approval?.status === "approved") {
    part.approval = { id: part.toolCallId, approved: true }
  }
}

type Building = {
  id: string
  parts: Part[]
  tools: Map<string, ToolPart>
  metadata: MessageMeta
  createdAt: number
}

/** Project the transcript as the UI's messages, oldest first. */
export function projectTranscript(input: ProjectInput): UIMessage[] {
  const out: UIMessage[] = []
  let current: Building | null = null
  let boundary = 0
  let triggerMeta: MessageMeta = {}

  const close = () => {
    if (current && current.parts.length > 0 && !input.hidden.has(current.id)) {
      out.push({
        id: current.id,
        role: "assistant",
        parts: current.parts,
        metadata: {
          ...current.metadata,
          ...input.meta.get(current.id),
        },
      } as UIMessage)
    }
    current = null
  }

  const open = (at: number): Building => {
    if (current) return current
    current = {
      id: replyId(boundary),
      parts: [],
      tools: new Map(),
      metadata: {
        at,
        ...(triggerMeta.background ? { background: true } : {}),
        ...(triggerMeta.origin ? { origin: triggerMeta.origin } : {}),
      },
      createdAt: at,
    }
    return current
  }

  for (const entry of input.entries) {
    const message = entry.model?.[0]
    switch (entry.kind) {
      case "pi.user":
      case INPUT_KIND: {
        close()
        boundary = entry.id
        const data = inputData(entry)
        const id = data?.id ?? `u${entry.id}`
        triggerMeta = data?.metadata ?? {}
        if (input.hidden.has(id)) break
        out.push({
          id,
          role: "user",
          parts: [{ type: "text", text: data?.text ?? userText(message) }],
          metadata: data?.metadata ?? { at: message?.timestamp },
        } as UIMessage)
        break
      }
      case NOTICE_KIND: {
        close()
        boundary = entry.id
        const data = entry.data as unknown as NoticeData
        if (!input.hidden.has(data.id)) {
          out.push({
            id: data.id,
            role: "assistant",
            parts: data.parts,
            metadata: { ...data.metadata, ...input.meta.get(data.id) },
          } as UIMessage)
        }
        break
      }
      case "pi.assistant": {
        if (message?.role !== "assistant") break
        const building = open(message.timestamp)
        for (const part of assistantParts(message, false)) {
          building.parts.push(part)
          const tool = part as unknown as ToolPart
          if (tool.toolCallId) building.tools.set(tool.toolCallId, tool)
        }
        if (message.stopReason === "error" && message.errorMessage) {
          // Pi records a failed request as an answer with an error; the
          // run's failure shows it.
        }
        break
      }
      case "pi.tool-result": {
        if (message?.role !== "toolResult") break
        const building = open(message.timestamp)
        const part = building.tools.get(message.toolCallId)
        if (part) applyResult(part, message, input.approvals.get(message.toolCallId))
        break
      }
      default:
        break
    }
  }

  // The live view: what is streaming and which calls run or wait.
  const live = input.live
  const partial = live?.generation?.message as AssistantMessage | undefined
  if (partial && partial.content.length > 0) {
    const building = open(partial.timestamp ?? Date.now())
    for (const part of assistantParts(partial, true)) building.parts.push(part)
  }
  if (current || live?.tools?.length) {
    const tools = (current as Building | null)?.tools
    for (const slot of live?.tools ?? []) {
      const part = tools?.get(slot.callId)
      if (!part || part.state !== "input-available") continue
      const approval = input.approvals.get(slot.callId)
      if (approval?.status === "pending") {
        part.state = "approval-requested"
        part.approval = { id: slot.callId }
      } else if (approval?.status === "approved") {
        part.state = "approval-responded"
        part.approval = { id: slot.callId, approved: true }
      }
    }
  }
  // Cards a run moved past without a result (the gate's own row is the
  // source of truth when the live view has not caught up yet).
  const last = current as Building | null
  if (last) {
    for (const [callId, part] of last.tools) {
      if (part.state !== "input-available") continue
      if (input.approvals.get(callId)?.status === "pending") {
        part.state = "approval-requested"
        part.approval = { id: callId }
      }
    }
  }
  close()
  return out
}

/** A Pi assistant message for text the bot shows without the model. */
export function assistantMessage(text: string, model: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "cloudflare-ai",
    provider: "cloudflare",
    model,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  } as AssistantMessage
}
