import { asSchema } from "ai"
import type { Tool, ToolSet } from "ai"
import type { JsonValue } from "@earendil-works/chord/json"
import type {
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable"

/**
 * Bots define their tools with the AI SDK's `tool()` (zod schemas,
 * `toModelOutput`), and so do the packages they use (`@cloudflare/computer`,
 * `agents/browser/ai`). Pi wants its own `ToolRegistration`s. This adapter
 * turns one into the other, so the tool code stays as it is:
 *
 * - `parameters` is the tool's JSON Schema. Pi validates it, then the
 *   adapter validates again with the tool's own schema, which also runs
 *   zod refinements JSON Schema cannot express.
 * - The model gets `toModelOutput`, or the result as JSON. The raw result
 *   goes in `details`, which the thread renders (cards, Computer steps).
 * - `needsApproval` is not Pi's business: the permission gate reads it
 *   from `approvalOf()`.
 */

/** What the gate needs to know about a tool that the AI SDK kept on it. */
export type ApprovalRule =
  | boolean
  | ((input: unknown) => boolean | PromiseLike<boolean>)
  | undefined

type AnyTool = Tool<any, any, any>

const approvals = new WeakMap<object, ApprovalRule>()

/** The tool's own `needsApproval`, as the AI SDK definition had it. */
export function approvalOf(tool: ToolRegistration): ApprovalRule {
  return approvals.get(tool)
}

export interface AdaptOptions {
  /** Tools that may run again after an eviction cut them off. */
  replaySafe: (name: string) => boolean
  /** Tools whose calls in one round must run one after another. */
  sequential?: (name: string) => boolean
}

function asJson(value: unknown): JsonValue {
  if (value === undefined) return null
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue
  } catch {
    return String(value)
  }
}

type ModelContent = NonNullable<ToolExecutionResult["output"]>

function text(value: string): ModelContent {
  return [{ type: "text", text: value }]
}

/** The AI SDK's model output, as Pi's tool result content. */
function toContent(output: unknown): ModelContent {
  const o = output as { type?: string; value?: unknown } | null
  switch (o?.type) {
    case "text":
    case "error-text":
      return text(String(o.value ?? ""))
    case "json":
    case "error-json":
      return text(JSON.stringify(o.value ?? null))
    case "content": {
      const parts = Array.isArray(o.value) ? o.value : []
      const content: ModelContent = []
      for (const part of parts as {
        type: string
        text?: string
        data?: string
        mediaType?: string
      }[]) {
        if (part.type === "text") content.push({ type: "text", text: part.text ?? "" })
        else if (
          (part.type === "media" || part.type === "image-data") &&
          part.data &&
          part.mediaType?.startsWith("image/")
        ) {
          content.push({ type: "image", data: part.data, mimeType: part.mediaType })
        }
      }
      return content.length ? content : text("")
    }
    default:
      return text(typeof output === "string" ? output : JSON.stringify(output ?? null))
  }
}

function isError(output: unknown) {
  const type = (output as { type?: string } | null)?.type
  return type === "error-text" || type === "error-json"
}

/**
 * What a tool's `execute` finally returns: the last value of a streaming
 * tool (an async iterable of preliminary results), or the value itself.
 * A wrapper around another tool's `execute` must use this: awaiting a
 * streaming tool gives the iterator, which never runs the tool and reads
 * as `{}`.
 */
export async function finalResult(output: unknown): Promise<unknown> {
  const value = await output
  if (!value || typeof value !== "object" || !(Symbol.asyncIterator in value)) {
    return value
  }
  let last: unknown
  for await (const step of value as AsyncIterable<unknown>) last = step
  return last
}

/** One AI SDK tool as a Pi tool. */
export function adaptTool(
  name: string,
  def: AnyTool,
  options: AdaptOptions
): ToolRegistration | null {
  const run = (def as { execute?: (...args: unknown[]) => unknown }).execute
  if (typeof run !== "function") return null
  const schema = asSchema(def.inputSchema as never)
  let parameters: object | undefined
  const description =
    typeof def.description === "string" ? def.description : ""
  const registration: ToolRegistration = {
    name,
    description,
    get parameters() {
      // Built lazily: zod's JSON Schema conversion is not free, and most
      // tools of a turn are never called.
      if (parameters === undefined) {
        const json = schema.jsonSchema as object
        const { $schema: _s, ...rest } = json as Record<string, unknown>
        parameters = rest.type === "object" ? rest : { type: "object", ...rest }
      }
      return parameters as never
    },
    replay: options.replaySafe(name) ? "safe" : "unsafe",
    ...(options.sequential?.(name) ? { executionMode: "sequential" as const } : {}),
    async execute(args, api, context) {
      let input: unknown = args
      if (schema.validate) {
        const checked = await schema.validate(args)
        if (!checked.success) {
          return {
            output: text(`Invalid arguments: ${checked.error.message}`),
            isError: true,
          }
        }
        input = checked.value
      }
      let result: unknown
      try {
        const value = run(input, {
          toolCallId: api.callId,
          messages: [],
          abortSignal: context.abortSignal,
          context: {},
        })
        if (value && typeof value === "object" && Symbol.asyncIterator in value) {
          // A streaming tool: each value is a preliminary result, the last
          // one is the result.
          for await (const step of value as AsyncIterable<unknown>) {
            result = step
            await api.details(asJson(step), context)
          }
        } else {
          result = await value
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return {
          output: text(message),
          isError: true,
          details: { error: message },
        }
      }
      const details = asJson(result)
      if (def.toModelOutput) {
        const output = await def.toModelOutput({
          toolCallId: api.callId,
          input,
          output: result,
        })
        return { output: toContent(output), isError: isError(output), details }
      }
      return {
        output: text(
          typeof result === "string" ? result : JSON.stringify(result ?? null)
        ),
        details,
      }
    },
  }
  approvals.set(registration, def.needsApproval as ApprovalRule)
  return registration
}

/** Every tool of a set, in its order. */
export function adaptTools(
  tools: ToolSet,
  options: AdaptOptions
): ToolRegistration[] {
  const out: ToolRegistration[] = []
  for (const [name, def] of Object.entries(tools)) {
    const tool = adaptTool(name, def as AnyTool, options)
    if (tool) out.push(tool)
  }
  return out
}
