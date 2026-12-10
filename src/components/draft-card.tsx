import { useContext, useState } from "react"
import { Button } from "@cloudflare/kumo/components/button"
import { DropdownMenu } from "@cloudflare/kumo/components/dropdown"
import {
  CaretDownIcon,
  CheckIcon,
  EnvelopeSimpleIcon,
} from "@/components/icons"
import { DIVIDER, FRAME } from "@/components/call-preview"
import { BotContext } from "@/lib/bot-context"
import { draftOf } from "@/lib/call-preview"
import type { DraftField } from "@/lib/call-preview"
import { useOptionalHub } from "@/lib/hub-context"
import { DEFAULT_RULES } from "@/lib/types"
import type { ToolCall } from "@/lib/message-parts"
import type { OnApproval } from "@/components/thread"

const LABELS: Record<DraftField["key"], string> = {
  to: "To",
  cc: "Cc",
  subject: "Subject",
  body: "Message",
}

/**
 * An outgoing message waiting for the user's OK, editable in place. Edits
 * go to the bot (answerDraft) just before the card approves the call, and
 * the message is sent as edited.
 */
export function DraftCard({
  call,
  onApproval,
}: {
  call: ToolCall
  onApproval?: OnApproval
}) {
  const bot = useContext(BotContext)
  const hub = useOptionalHub()
  const draft = draftOf(call.name, call.input)
  const [values, setValues] = useState<
    Partial<Record<DraftField["key"], string>>
  >(() => Object.fromEntries(draft?.fields.map((f) => [f.key, f.value]) ?? []))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!draft) return null

  const app = draft.connectionId
    ? hub?.state.connections.find((c) => c.id === draft.connectionId)?.name
    : undefined
  const label = draft.inReplyTo ? "Reply" : (app ?? "Mail")
  const ready = Boolean(onApproval && call.approvalId && bot?.agent)
  const field = (key: DraftField["key"]) =>
    draft.fields.find((f) => f.key === key)

  async function send() {
    if (!onApproval || !call.approvalId || !bot?.agent) return
    setSending(true)
    setError(null)
    try {
      const edits = Object.fromEntries(
        draft!.fields
          .filter(
            (f) => values[f.key] !== undefined && values[f.key] !== f.value
          )
          .map((f) => [f.key, values[f.key]])
      )
      if (Object.keys(edits).length) {
        await bot.agent.stub.answerDraft(call.id, edits)
      }
      onApproval(call.approvalId, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that.")
      setSending(false)
    }
  }

  const set = (key: DraftField["key"]) => (value: string) =>
    setValues((v) => ({ ...v, [key]: value }))
  const disabled = !ready || sending

  return (
    <div className="w-full max-w-[640px] rounded-3xl bg-kumo-tint p-3">
      <div className={FRAME}>
        <p className="flex items-center gap-1.5 px-4 py-3 text-[13px] font-medium text-kumo-subtle">
          <EnvelopeSimpleIcon size={14} />
          {label}
        </p>
        {field("subject") ? (
          <div className={`${DIVIDER} px-4 py-2`}>
            <input
              aria-label={LABELS.subject}
              value={values.subject ?? ""}
              disabled={disabled}
              onChange={(e) => set("subject")(e.target.value)}
              className="w-full bg-transparent py-0.5 text-[15px] font-semibold text-kumo-default outline-none placeholder:text-kumo-subtle"
              placeholder="Subject"
            />
          </div>
        ) : null}
        {(["to", "cc"] as const).map((key) =>
          field(key) ? (
            <label
              key={key}
              className={`${DIVIDER} flex items-baseline gap-3 px-4 py-2`}
            >
              <span className="w-6 shrink-0 text-[13px] text-kumo-subtle">
                {LABELS[key]}
              </span>
              <input
                value={values[key] ?? ""}
                disabled={disabled}
                onChange={(e) => set(key)(e.target.value)}
                placeholder="name@example.com"
                className="min-w-0 flex-1 bg-transparent py-0.5 text-[15px] text-kumo-default outline-none placeholder:text-kumo-subtle"
              />
            </label>
          ) : null
        )}
        {draft.inReplyTo ? (
          <div className={`${DIVIDER} flex items-baseline gap-3 px-4 py-2.5`}>
            <span className="w-6 shrink-0 text-[13px] text-kumo-subtle">
              Re
            </span>
            <p className="min-w-0 flex-1 text-[15px] break-words text-kumo-default">
              {draft.inReplyTo}
            </p>
          </div>
        ) : null}
        <div className={`${DIVIDER} px-4 py-3`}>
          <textarea
            aria-label={LABELS.body}
            value={values.body ?? ""}
            disabled={disabled}
            onChange={(e) => set("body")(e.target.value)}
            className="field-sizing-content max-h-80 min-h-24 w-full resize-none bg-transparent text-[15px] leading-[1.6] text-pretty text-kumo-default outline-none"
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="px-1 pt-2 text-sm text-kumo-danger">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-2 pt-3 pb-0.5">
        <AskMenu toolName={call.name} disabled={!bot?.agent} />
        <span className="flex-1" />
        <Button
          variant="outline"
          className="rounded-full"
          disabled={disabled}
          onClick={() =>
            onApproval?.(
              call.approvalId!,
              false,
              "The user discarded the draft."
            )
          }
        >
          Discard
        </Button>
        <Button
          variant="primary"
          className="btn-ink rounded-full"
          loading={sending}
          disabled={disabled}
          onClick={() => void send()}
        >
          Send
        </Button>
      </div>
    </div>
  )
}

/**
 * Whether the bot asks before sending next time, set right on the card.
 * The bot's own email is the "email" rule; app tools share the "apps" one.
 */
function AskMenu({
  toolName,
  disabled,
}: {
  toolName: string
  disabled: boolean
}) {
  const bot = useContext(BotContext)
  const cls =
    toolName === "send_email" || toolName === "reply_email" ? "email" : "apps"
  const current = bot?.state.rules[cls] ?? DEFAULT_RULES[cls]
  const choices = [
    { value: "ask" as const, label: "Ask me each time" },
    { value: "auto" as const, label: "Ask only when it looks off" },
    {
      value: "allow" as const,
      label:
        cls === "email"
          ? "Send email without asking"
          : "Use apps without asking",
    },
  ]
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        disabled={disabled}
        render={(props) => (
          <button
            {...props}
            type="button"
            className="pressable flex items-center gap-1 rounded-full px-2 py-1 text-[13px] text-kumo-subtle hover:text-kumo-default"
          >
            {current === "allow"
              ? "Won't ask next time"
              : current === "auto"
                ? "Auto next time"
                : "Asks first"}
            <CaretDownIcon size={14} />
          </button>
        )}
      />
      <DropdownMenu.Content side="top" align="start">
        {choices.map((choice) => (
          <DropdownMenu.Item
            key={choice.value}
            icon={
              choice.value === current ||
              (choice.value === "ask" && current === "block") ? (
                <CheckIcon />
              ) : (
                <span />
              )
            }
            onClick={() =>
              void bot?.agent?.stub.updateSettings({
                rules: { [cls]: choice.value },
              })
            }
          >
            {choice.label}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  )
}
