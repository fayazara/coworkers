import { createContext, useContext, useRef, useState } from "react"
import { CopyIcon, ReplyIcon } from "@/components/icons"
import { GROUP_LIST } from "@/components/group"
import { Sheet } from "@/components/sheet"
import { excerptOf } from "@/lib/reactions"
import { useIsPhone } from "@/lib/use-is-phone"
import { DISLIKE_REASONS, REACTIONS } from "@/lib/types"
import type {
  DislikeReason,
  MessageQuote,
  MessageReaction,
  Reaction,
} from "@/lib/types"

/** What the bot's chat can do with one of its messages. */
interface MessageMenu {
  reactions: Record<string, MessageReaction>
  onReact: (messageId: string, emoji: Reaction | null) => void
  onReason: (messageId: string, reason: DislikeReason) => void
  onReply: (quote: MessageQuote) => void
}

export const MessageMenuContext = createContext<MessageMenu | null>(null)

/** Hold this long on a phone to open the menu. */
const LONG_PRESS_MS = 450

/**
 * One of the bot's text bubbles, with its menu: a hover bar on a computer,
 * a sheet on a long press on a phone. Reactions and Reply act on the whole
 * message; Copy and the quote use this bubble's text.
 */
export function BotBubble({
  messageId,
  text,
  /** The message's last bubble shows its reaction under it. */
  showReaction,
  className,
  children,
}: {
  messageId: string
  text: string
  showReaction: boolean
  className: string
  children: React.ReactNode
}) {
  const menu = useContext(MessageMenuContext)
  const phone = useIsPhone()
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  if (!menu) return <div className={className}>{children}</div>

  const reaction = menu.reactions[messageId]
  const react = (emoji: Reaction) => {
    menu.onReact(messageId, reaction?.emoji === emoji ? null : emoji)
    setOpen(false)
  }
  const reply = () => {
    menu.onReply({ messageId, excerpt: excerptOf(text) })
    setOpen(false)
  }
  const copy = () => {
    void navigator.clipboard.writeText(text)
    setOpen(false)
  }
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  return (
    <div className="group/bubble flex max-w-full flex-col items-start gap-1.5">
      <div
        className={`relative ${className}`}
        onTouchStart={
          phone
            ? () => {
                cancel()
                timer.current = setTimeout(() => setOpen(true), LONG_PRESS_MS)
              }
            : undefined
        }
        onTouchMove={phone ? cancel : undefined}
        onTouchEnd={phone ? cancel : undefined}
        onContextMenu={phone ? (e) => e.preventDefault() : undefined}
      >
        {children}
        {phone ? null : (
          <div
            role="toolbar"
            aria-label="Message actions"
            className="pointer-events-none absolute -top-4 right-3 flex items-center gap-0.5 rounded-full bg-kumo-base p-1 opacity-0 shadow-[0_0_0_1px_var(--color-kumo-line),0_2px_8px_oklch(0_0_0/0.06)] transition-opacity duration-150 group-hover/bubble:pointer-events-auto group-hover/bubble:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
          >
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={`React ${emoji}`}
                aria-pressed={reaction?.emoji === emoji}
                onClick={() => react(emoji)}
                className="pressable flex size-7 items-center justify-center rounded-full text-[15px] hover:bg-(--fill-hover) aria-pressed:bg-(--fill-hover)"
              >
                {emoji}
              </button>
            ))}
            <span className="mx-0.5 h-4 w-px bg-kumo-line" aria-hidden />
            <button
              type="button"
              aria-label="Reply"
              onClick={reply}
              className="icon-btn size-7"
            >
              <ReplyIcon size={15} />
            </button>
            <button
              type="button"
              aria-label="Copy"
              onClick={copy}
              className="icon-btn size-7"
            >
              <CopyIcon size={15} />
            </button>
          </div>
        )}
      </div>
      {showReaction && reaction ? (
        <ReactionLine
          reaction={reaction}
          onClear={() => menu.onReact(messageId, null)}
          onReason={(reason) => menu.onReason(messageId, reason)}
        />
      ) : null}
      {phone ? (
        <Sheet
          side="right"
          label="Message"
          open={open}
          onClose={() => setOpen(false)}
        >
          <div className="space-y-4 px-4 pb-6">
            <div className="flex justify-between gap-2">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`React ${emoji}`}
                  aria-pressed={reaction?.emoji === emoji}
                  onClick={() => react(emoji)}
                  className="pressable flex size-12 items-center justify-center rounded-full bg-kumo-tint text-[22px] aria-pressed:ring-2 aria-pressed:ring-kumo-focus"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <ul className={GROUP_LIST}>
              <SheetAction icon={<ReplyIcon size={16} />} onClick={reply}>
                Reply
              </SheetAction>
              <SheetAction icon={<CopyIcon size={16} />} onClick={copy}>
                Copy
              </SheetAction>
            </ul>
          </div>
        </Sheet>
      ) : null}
    </div>
  )
}

function SheetAction({
  icon,
  onClick,
  children,
}: {
  icon: React.ReactNode
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <li className="border-t border-kumo-line first:border-t-0">
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] text-kumo-default active:bg-(--fill-hover)"
      >
        <span className="text-kumo-subtle">{icon}</span>
        {children}
      </button>
    </li>
  )
}

/** The reaction under a message, and for a 👎, "What was off?". */
function ReactionLine({
  reaction,
  onClear,
  onReason,
}: {
  reaction: MessageReaction
  onClear: () => void
  onReason: (reason: DislikeReason) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pl-1">
      <button
        type="button"
        aria-label={`Remove ${reaction.emoji}`}
        onClick={onClear}
        className="reaction-pop pressable inline-flex h-7 items-center rounded-full bg-kumo-base px-2.5 text-[14px] shadow-[0_0_0_1px_var(--color-kumo-line)]"
      >
        {reaction.emoji}
        {reaction.reason ? (
          <span className="ml-1.5 text-[13px] text-kumo-subtle">
            {reaction.reason}
          </span>
        ) : null}
      </button>
      {reaction.emoji === "👎" && !reaction.reason ? (
        <>
          <span className="text-[13px] text-kumo-subtle">What was off?</span>
          {DISLIKE_REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              onClick={() => onReason(reason)}
              className="pressable h-7 rounded-full border border-kumo-line px-2.5 text-[13px] text-kumo-default hover:bg-(--fill-hover)"
            >
              {reason}
            </button>
          ))}
        </>
      ) : null}
    </div>
  )
}
