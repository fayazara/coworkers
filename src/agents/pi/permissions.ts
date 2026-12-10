import { defineSignal, hook, ToolTask } from "@earendil-works/pi-durable"
import type {
  EntryRecord,
  Extension,
  HookApi,
  JsonObject,
  TaskId,
  ToolHookCall,
} from "@earendil-works/pi-durable"
import { bool, obj, opt, str } from "@earendil-works/pi-schema"

/**
 * The permission gate: every tool call the model makes passes through
 * Pi's `beforeTool` hook here before it runs. Pi has no permissions of its
 * own; this is ours.
 *
 * The bot decides each call one of three ways:
 *
 * - `allow`: it runs.
 * - `block`: it does not run; the model gets the reason as the call's
 *   error and picks another way.
 * - `ask`: the call parks, holding no invocation, until the user answers
 *   its card (`ApprovalSignal`), or 24 hours pass. Pi runs this hook again
 *   on every wake, so the gate reads the answer and passes or blocks.
 *
 * The verdict is memoized on the call's task: a gate that ran once (a
 * loop-guard count, a classifier request) does not run again when Pi
 * reruns the hook after a wake or an eviction.
 */

/** The user's answer to an approval card, delivered to the parked call. */
export const ApprovalSignal = defineSignal({
  name: "bdots.approval",
  version: 1,
  schema: obj({ approved: bool(), reason: opt(str()) }),
})

export const APPROVAL_KEY = "answer"

/** How long a card waits for an answer before the call gives up. */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000

export const EXPIRED_REASON =
  "Nobody answered within 24 hours, so this was not done. If it still matters, ask again."

export const DECLINED_REASON =
  "The user declined this. Do not retry it; ask what they would like instead."

export type Verdict =
  | { readonly kind: "allow" }
  | { readonly kind: "block"; readonly reason: string }
  /** `reason`: why the card is shown, such as the auto-mode reviewer's note. */
  | { readonly kind: "ask"; readonly reason?: string }

/** What the gate needs from the bot. */
export interface GateHost {
  /**
   * Decide one call: the user's rules, the turn's situation (background,
   * first look), the loop guard, and auto mode. Runs once per call.
   */
  decide(call: ToolHookCall, api: HookApi): Promise<Verdict>
  /**
   * A call is now waiting on its card. Idempotent per call id. Answer it
   * with `harness.signal(taskId, ApprovalSignal, APPROVAL_KEY, …)`: the id
   * is a number, and a string of it is not found.
   */
  asked(call: ToolHookCall, taskId: TaskId, reason: string | undefined): void
  /**
   * The card was answered or expired. `approved` calls run with
   * `arguments` when the user edited them on the card.
   */
  answered(
    callId: string,
    approved: boolean
  ): { arguments?: JsonObject } | undefined
  /** A call passed the gate and is about to run. */
  passed(call: ToolHookCall): void
}

type Stored =
  | { kind: "allow" }
  | { kind: "block"; reason: string }
  | { kind: "ask"; reason: string | null }

function stored(verdict: Verdict): Stored {
  if (verdict.kind === "ask") return { kind: "ask", reason: verdict.reason ?? null }
  return verdict
}

/** The Pi extension that installs the gate. */
export function permissionsExtension(host: GateHost): Extension {
  return {
    name: "bdots-permissions",
    hooks: [
      hook(ToolTask, {
        async beforeTool(call, api, context) {
          // A call a running tool makes itself was decided with that tool.
          if (call.parent) return undefined
          let verdict = await api.memo<Stored>("verdict", context)
          if (verdict === undefined) {
            let decided: Verdict
            try {
              decided = await host.decide(call, api)
            } catch (err) {
              decided = {
                kind: "block",
                reason: `This could not be checked against the user's rules (${err instanceof Error ? err.message : String(err)}), so it was not done.`,
              }
            }
            verdict = await api.memo<Stored>("verdict", stored(decided), context)
          }
          if (verdict.kind === "block") return { block: verdict.reason }
          if (verdict.kind === "allow") {
            host.passed(call)
            return undefined
          }
          const answer = await api.readSignal(
            ApprovalSignal,
            APPROVAL_KEY,
            context
          )
          const deadline = await api.memo<number>("until", context)
          if (
            answer?.kind === "expired" ||
            (answer === undefined && deadline !== undefined && api.now() >= deadline)
          ) {
            host.answered(call.id, false)
            return { block: EXPIRED_REASON }
          }
          if (answer?.kind === "value") {
            const applied = host.answered(call.id, answer.value.approved)
            if (!answer.value.approved) {
              return { block: answer.value.reason || DECLINED_REASON }
            }
            host.passed(call)
            return applied?.arguments ? { arguments: applied.arguments } : undefined
          }
          const until = await api.memo<number>(
            "until",
            api.now() + APPROVAL_TTL_MS,
            context
          )
          host.asked(call, api.taskId, verdict.reason ?? undefined)
          return {
            sleep: { signals: [ApprovalSignal.key(APPROVAL_KEY)], until },
          }
        },
      }),
    ],
  }
}

/** The text of a user-role entry, for the auto-mode reviewer. */
export function entryText(entry: EntryRecord): string {
  const message = entry.model?.[0]
  if (!message) return ""
  if (message.role === "user") {
    return typeof message.content === "string"
      ? message.content
      : message.content
          .map((part) => (part.type === "text" ? part.text : "[image]"))
          .join("\n")
  }
  if (message.role === "assistant") {
    return message.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("")
  }
  return ""
}

/** A card the user moved past by sending a new message. Nothing ran. */
export const SUPERSEDED_REASON =
  "Not done: the user sent a new message instead of approving this. If it still matters, ask again."

/** An ask_user card the user answered by typing instead. */
export const SUPERSEDED_CHOICE =
  "The user did not pick an option. They replied in the chat instead: their newest message is the answer."
