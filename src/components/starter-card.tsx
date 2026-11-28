import { useState } from "react"
import { ArrowLeftIcon, XIcon } from "@/components/icons"
import { choiceKey } from "@/lib/choices"
import {
  FIRST_LOOK_ORIGIN,
  FIRST_LOOK_TEXT,
  JOB_TEMPLATES,
  starterOptions,
} from "@/lib/starter"
import type { StarterId } from "@/lib/starter"
import type { Connection, MessageMeta } from "@/lib/types"

const CONNECT_TEXT =
  "Help me connect the apps I use for work, like my email and calendar."

/**
 * Under a new bot's greeting: one tap to a first look, a job, or a plain
 * chat. Same shape as the ask_user card, but it needs no turn to show.
 */
export function StarterCard({
  connections,
  onSend,
}: {
  connections: Connection[]
  onSend: (text: string, meta?: Omit<MessageMeta, "at">) => void
}) {
  const [view, setView] = useState<"start" | "jobs" | "closed">("start")
  if (view === "closed") return null

  function choose(id: StarterId) {
    if (id === "first_look")
      onSend(FIRST_LOOK_TEXT, { origin: FIRST_LOOK_ORIGIN })
    else if (id === "connect") onSend(CONNECT_TEXT)
    else if (id === "job") setView("jobs")
    else {
      setView("closed")
      document.querySelector<HTMLTextAreaElement>("form textarea")?.focus()
    }
  }

  const rows =
    view === "jobs"
      ? JOB_TEMPLATES.map((job) => ({
          key: job.label,
          label: job.label,
          detail: job.detail,
          onClick: () => onSend(job.message),
        }))
      : starterOptions(connections).map((option) => ({
          key: option.id,
          label: option.label,
          detail: option.detail,
          onClick: () => choose(option.id),
        }))

  return (
    <div
      className="msg-enter w-full max-w-[640px] rounded-3xl bg-kumo-tint p-2"
      data-from="bot"
    >
      <div className="flex items-start gap-2 pt-1.5 pr-1 pb-1 pl-3">
        {view === "jobs" ? (
          <button
            type="button"
            aria-label="Back"
            className="icon-btn -ml-2"
            onClick={() => setView("start")}
          >
            <ArrowLeftIcon size={16} />
          </button>
        ) : null}
        <p className="min-w-0 flex-1 py-1.5 text-[15px] font-semibold text-pretty text-kumo-default">
          {view === "jobs" ? "Pick a job" : "Where should we start?"}
        </p>
        <button
          type="button"
          aria-label="Dismiss"
          className="icon-btn"
          onClick={() => setView("closed")}
        >
          <XIcon size={16} />
        </button>
      </div>
      <ul>
        {rows.map((row, index) => (
          <li key={row.key}>
            <button
              type="button"
              onClick={row.onClick}
              className="pressable flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left outline-none hover:bg-(--fill-hover) focus-visible:ring-2 focus-visible:ring-kumo-focus"
            >
              <span
                aria-hidden="true"
                className="mt-px flex size-6 shrink-0 items-center justify-center rounded-lg bg-kumo-base text-xs font-medium text-kumo-subtle ring-1 ring-kumo-line"
              >
                {choiceKey(index)}
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] text-pretty text-kumo-default">
                  {row.label}
                </span>
                {row.detail ? (
                  <span className="mt-0.5 block text-[13px] text-pretty text-kumo-subtle">
                    {row.detail}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
