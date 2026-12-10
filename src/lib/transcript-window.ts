import type { UIMessage } from "ai"

/**
 * How many of a chat's newest messages the browser gets. Older ones load
 * when the user asks ("Show earlier"), so a long chat does not send
 * megabytes on connect and after every change.
 */
export const CLIENT_MESSAGES = 40

/** Up to `limit` messages just before `beforeId`, oldest first. */
export function olderThan(
  messages: UIMessage[],
  beforeId: string,
  limit = CLIENT_MESSAGES
): UIMessage[] {
  const index = messages.findIndex((m) => m.id === beforeId)
  if (index <= 0) return []
  return messages.slice(Math.max(0, index - limit), index)
}

/**
 * Messages that fell off the front of the window between two updates. The
 * server sends only the newest ones, so each new message pushes the oldest
 * out; the browser keeps those to show above the window.
 */
export function droppedFromFront(
  previous: UIMessage[],
  next: UIMessage[]
): UIMessage[] {
  const first = next[0]
  if (!first) return []
  const at = previous.findIndex((m) => m.id === first.id)
  if (at <= 0) return []
  const kept = new Set(next.map((m) => m.id))
  return previous.slice(0, at).filter((m) => !kept.has(m.id))
}

/** Earlier messages, then the window, without repeats. */
export function withEarlier(
  earlier: UIMessage[],
  window: UIMessage[]
): UIMessage[] {
  if (earlier.length === 0) return window
  const inWindow = new Set(window.map((m) => m.id))
  return [...earlier.filter((m) => !inWindow.has(m.id)), ...window]
}
