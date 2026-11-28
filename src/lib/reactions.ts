import type { MessageQuote, MessageReaction } from "@/lib/types"

/** Reactions kept in bot state; older ones drop off. */
export const MAX_REACTIONS = 200

/** The first words of a message, on one line, for quotes and notes. */
export function excerptOf(text: string, max = 120) {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/**
 * The reactions map with one message's reaction set (or cleared). The
 * newest goes last, and only the latest MAX_REACTIONS are kept.
 */
export function withReaction(
  reactions: Record<string, MessageReaction> | undefined,
  messageId: string,
  reaction: MessageReaction | null,
  max = MAX_REACTIONS
): Record<string, MessageReaction> {
  const next = { ...reactions }
  delete next[messageId]
  if (reaction) next[messageId] = reaction
  const ids = Object.keys(next)
  for (const id of ids.slice(0, Math.max(0, ids.length - max))) delete next[id]
  return next
}

/** A reaction the bot has not seen yet, with what it was on. */
export interface UnseenReaction extends MessageReaction {
  messageId: string
  excerpt: string
}

/**
 * Reactions since the bot's last turn, for its turn context. They never
 * start a turn of their own: the bot reads them the next time it works.
 */
export function reactionsNote(unseen: UnseenReaction[]) {
  if (unseen.length === 0) return ""
  return [
    "# Reactions",
    "Since your last turn the user reacted to these messages of yours. A 👎 is feedback: do better from now on, and save it with remember if it is a lasting preference (too long, wrong tone). Do not mention the reactions unless it helps.",
    ...unseen.map(
      (r) =>
        `- ${r.emoji}${r.reason ? ` (${r.reason.toLowerCase()})` : ""} on: "${r.excerpt}"`
    ),
  ].join("\n")
}

/** What the model sees on a message that answers one of its own. */
export function replyNote(quote: MessageQuote | undefined) {
  return quote ? `[Replying to your message: "${quote.excerpt}"]` : undefined
}
