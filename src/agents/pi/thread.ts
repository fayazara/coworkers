import type {
  ConversationView,
  ConversationWatch,
  EntryId,
  EntryRecord,
  LiveState,
  RunFailure,
} from "@earendil-works/pi-durable"
import type { PiHarness } from "agents/harness/pi"
import type { UIMessage } from "ai"
import type { MessageMeta } from "@/lib/types"
import { CLIENT_MESSAGES } from "@/lib/transcript-window"
import {
  INPUT_KIND,
  NOTICE_KIND,
  inputData,
  projectTranscript,
  replyId,
} from "./transcript"
import type { ApprovalView, InputData } from "./transcript"

/**
 * A bot's chat thread on Pi: the whole transcript in memory, kept current
 * by one watch on the root session, projected as the UI's messages and
 * mirrored to every open chat.
 *
 * Pi's watch carries a window of the newest entries; the thread merges
 * each one into the transcript it loaded at open, so lookups over the
 * whole history (the trigger of a turn, a card's reply) stay synchronous.
 */

/** The socket frame the chat reads (`useBotThread`). */
export const THREAD_FRAME = "bot-thread"

export type ThreadFrame = {
  readonly type: typeof THREAD_FRAME
  /** The newest messages' ids, oldest first: the window the chat shows. */
  readonly ids: readonly string[]
  /** Messages that are new or changed since the last frame. */
  readonly upsert: readonly UIMessage[]
  readonly busy: boolean
  readonly error: string | null
  /** A full frame replaces what the chat has; others patch it. */
  readonly full?: boolean
}

export type ApprovalRow = {
  call_id: string
  /** Pi's task id: a number (see `GateHost.asked`). */
  task_id: number
  tool: string
  input: string
  trigger_id: string | null
  reply_id: string
  asked_at: number
  status: "pending" | "approved" | "denied" | "expired"
  reason: string | null
  answer: string | null
  reminded_at: number | null
}

export type RunEnd = {
  /** The input the run answered: its entry id, or 0 before any. */
  readonly boundary: number
  readonly failure?: RunFailure
}

export interface ThreadEvents {
  /** A run started: Pi's live view shows one where there was none. */
  runStarted(): void
  /** A run ended. Called once per end this isolate sees. */
  runEnded(end: RunEnd): void
}

const FLUSH_MS = 60

function failureText(failure: RunFailure | undefined): string | null {
  if (!failure || failure.reason === "aborted") return null
  switch (failure.reason) {
    case "model_error":
      return failure.detail
        ? `The model call failed: ${failure.detail}`
        : "The model call failed. Try sending that again."
    case "no_model":
      return "No model is set up for this bot."
    case "turn_limit":
      return "The bot stopped after too many steps. Ask it to go on."
    default:
      return failure.detail
        ? `The bot stopped (${failure.reason}): ${failure.detail}`
        : `The bot stopped (${failure.reason}).`
  }
}

export class BotThread {
  readonly #harness: PiHarness
  readonly #sql: SqlStorage
  readonly #broadcast: (data: string) => void
  readonly #events: ThreadEvents
  #entries: EntryRecord[] = []
  #ids = new Set<number>()
  #live: LiveState = {}
  #watch?: ConversationWatch
  #opening?: Promise<void>
  #closed = false
  #projected: UIMessage[] | null = null
  #sent = new Map<string, string>()
  #flush?: ReturnType<typeof setTimeout>

  constructor(options: {
    harness: PiHarness
    sql: SqlStorage
    broadcast: (data: string) => void
    events: ThreadEvents
  }) {
    this.#harness = options.harness
    this.#sql = options.sql
    this.#broadcast = options.broadcast
    this.#events = options.events
  }

  /** The thread's own tables, beside Pi's. */
  init() {
    this.#sql.exec(`CREATE TABLE IF NOT EXISTS approvals (
      call_id TEXT PRIMARY KEY,
      task_id INTEGER NOT NULL,
      tool TEXT NOT NULL,
      input TEXT NOT NULL,
      trigger_id TEXT,
      reply_id TEXT NOT NULL,
      asked_at INTEGER NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      answer TEXT,
      reminded_at INTEGER
    )`)
    this.#sql.exec(`CREATE TABLE IF NOT EXISTS message_meta (
      id TEXT PRIMARY KEY,
      meta TEXT NOT NULL
    )`)
    this.#sql.exec(`CREATE TABLE IF NOT EXISTS hidden_messages (
      id TEXT PRIMARY KEY,
      at INTEGER NOT NULL
    )`)
  }

  /** Load the transcript and start watching. Idempotent. */
  open(): Promise<void> {
    this.#opening ??= this.#open().catch((err) => {
      this.#opening = undefined
      throw err
    })
    return this.#opening
  }

  async #open() {
    const session = this.#harness.session()
    let from: EntryId | undefined
    for (;;) {
      const page = await session.entries(
        { order: "ascending", ...(from === undefined ? {} : { minEntryId: from }) },
        200
      )
      for (const entry of page.items) this.#add(entry)
      if (page.items.length < 200 && page.next === undefined) break
      const last = page.items.at(-1)
      if (!last) break
      from = (last.id + 1) as EntryId
    }
    await this.#startWatch()
  }

  async #startWatch() {
    const newest = this.#entries.at(-1)?.id
    const watch = await this.#harness
      .session()
      .watch(newest === undefined ? undefined : { from: (newest + 1) as EntryId })
    this.#watch = watch
    let first = true
    this.#apply(watch.value, first)
    first = false
    watch.start(async (call) => {
      if (call.kind === "value") this.#apply(call.value, false)
    })
    void watch.closed.then((end) => {
      if (this.#closed || this.#watch !== watch) return
      if (end.kind === "stopped") return
      // pi reopened (or failed): continue where this watch stopped.
      setTimeout(() => {
        if (!this.#closed) void this.#startWatch().catch((err) => {
          console.error("Re-watching the thread failed", err)
        })
      }, 500)
    })
  }

  close() {
    this.#closed = true
    void this.#watch?.stop()
  }

  #add(entry: EntryRecord) {
    if (this.#ids.has(entry.id)) return false
    this.#ids.add(entry.id)
    const last = this.#entries.at(-1)
    if (!last || last.id < entry.id) this.#entries.push(entry)
    else {
      this.#entries.push(entry)
      this.#entries.sort((a, b) => a.id - b.id)
    }
    return true
  }

  #apply(view: ConversationView, initial: boolean) {
    for (const entry of view.entries) this.#add(entry)
    const before = this.#live
    this.#live = (view.docs["pi.live"] ?? {}) as LiveState
    this.#projected = null
    this.scheduleFlush()
    if (initial) return
    const was = before.run !== undefined
    const now = this.#live.run !== undefined
    if (!was && now) this.#events.runStarted()
    if (was && !now) {
      this.#events.runEnded({
        boundary: this.lastBoundary()?.id ?? 0,
        ...(this.#live.runFailure ? { failure: this.#live.runFailure } : {}),
      })
    }
  }

  // ── Reads ───────────────────────────────────────────────────────────

  get entries(): readonly EntryRecord[] {
    return this.#entries
  }

  get live(): LiveState {
    return this.#live
  }

  /** A run is going (or parked on a card). */
  get busy() {
    return this.#live.run !== undefined
  }

  /**
   * Working, as the chat shows it: a run that only waits on cards is not,
   * so the user can type (a new message moves past the cards).
   */
  get working() {
    return this.busy && this.pendingApprovals().length === 0
  }

  get error() {
    return this.busy ? null : failureText(this.#live.runFailure)
  }

  get messages(): UIMessage[] {
    this.#projected ??= projectTranscript({
      entries: this.#entries,
      live: this.#live,
      approvals: this.#approvalViews(),
      meta: this.#metas(),
      hidden: this.#hidden(),
    })
    return this.#projected
  }

  /** The newest input or notice: what the bot's current work answers. */
  lastBoundary(): EntryRecord | undefined {
    for (let i = this.#entries.length - 1; i >= 0; i--) {
      const kind = this.#entries[i].kind
      if (kind === INPUT_KIND || kind === "pi.user" || kind === NOTICE_KIND) {
        return this.#entries[i]
      }
    }
    return undefined
  }

  /** The newest input, with who sent it. */
  lastInput(): InputData | undefined {
    for (let i = this.#entries.length - 1; i >= 0; i--) {
      const data = inputData(this.#entries[i])
      if (data) return data
    }
    return undefined
  }

  /** The reply id for the run that answers the newest boundary. */
  currentReplyId() {
    return replyId(this.lastBoundary()?.id ?? 0)
  }

  /** The input entry with this UI message id. */
  inputById(id: string): EntryRecord | undefined {
    return this.#entries.find((e) => inputData(e)?.id === id)
  }

  // ── Approvals ───────────────────────────────────────────────────────

  #approvalRows(where = "", ...args: unknown[]): ApprovalRow[] {
    return this.#sql
      .exec<ApprovalRow>(`SELECT * FROM approvals ${where}`, ...args)
      .toArray()
  }

  #approvalViews(): Map<string, ApprovalView> {
    const map = new Map<string, ApprovalView>()
    for (const row of this.#approvalRows()) {
      map.set(row.call_id, { status: row.status, reason: row.answer })
    }
    return map
  }

  approval(callId: string): ApprovalRow | undefined {
    return this.#approvalRows("WHERE call_id = ?", callId)[0]
  }

  pendingApprovals(): ApprovalRow[] {
    return this.#approvalRows("WHERE status = 'pending' ORDER BY asked_at")
  }

  /** Record a card. Idempotent: the gate runs again on every wake. */
  ask(row: Omit<ApprovalRow, "status" | "answer" | "reminded_at">) {
    const inserted = this.#sql.exec(
      `INSERT OR IGNORE INTO approvals
        (call_id, task_id, tool, input, trigger_id, reply_id, asked_at, status, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      row.call_id,
      row.task_id,
      row.tool,
      row.input,
      row.trigger_id,
      row.reply_id,
      row.asked_at,
      row.reason
    ).rowsWritten
    if (inserted) this.changed()
    return inserted > 0
  }

  /** Close a card. Returns false when it was not waiting. */
  settle(
    callId: string,
    status: "approved" | "denied" | "expired",
    answer?: string
  ) {
    const written = this.#sql.exec(
      `UPDATE approvals SET status = ?, answer = ?
        WHERE call_id = ? AND status = 'pending'`,
      status,
      answer ?? null,
      callId
    ).rowsWritten
    if (written) this.changed()
    return written > 0
  }

  markReminded(callId: string, at: number) {
    this.#sql.exec(
      `UPDATE approvals SET reminded_at = ? WHERE call_id = ?`,
      at,
      callId
    )
  }

  // ── Per-message extras ──────────────────────────────────────────────

  #metas(): Map<string, MessageMeta> {
    const map = new Map<string, MessageMeta>()
    for (const row of this.#sql
      .exec<{ id: string; meta: string }>(`SELECT id, meta FROM message_meta`)
      .toArray()) {
      try {
        map.set(row.id, JSON.parse(row.meta) as MessageMeta)
      } catch {
        // A broken row only loses its extras.
      }
    }
    return map
  }

  meta(id: string): MessageMeta {
    return this.#metas().get(id) ?? {}
  }

  setMeta(id: string, patch: MessageMeta) {
    const meta = { ...this.meta(id), ...patch }
    this.#sql.exec(
      `INSERT INTO message_meta (id, meta) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET meta = excluded.meta`,
      id,
      JSON.stringify(meta)
    )
    this.changed()
  }

  #hidden(): Set<string> {
    return new Set(
      this.#sql
        .exec<{ id: string }>(`SELECT id FROM hidden_messages`)
        .toArray()
        .map((r) => r.id)
    )
  }

  /** Take messages out of the thread. Pi keeps every entry. */
  hide(ids: readonly string[]) {
    for (const id of ids) {
      this.#sql.exec(
        `INSERT OR IGNORE INTO hidden_messages (id, at) VALUES (?, ?)`,
        id,
        Date.now()
      )
    }
    this.changed()
  }

  isHidden(id: string) {
    return this.#hidden().has(id)
  }

  // ── To the chat ─────────────────────────────────────────────────────

  /** Something the projection reads changed outside Pi. */
  changed() {
    this.#projected = null
    this.scheduleFlush()
  }

  scheduleFlush() {
    if (this.#flush) return
    this.#flush = setTimeout(() => {
      this.#flush = undefined
      this.flush()
    }, FLUSH_MS)
  }

  /** Send what changed to every open chat. */
  flush() {
    const window = this.messages.slice(-CLIENT_MESSAGES)
    const upsert: UIMessage[] = []
    const next = new Map<string, string>()
    for (const message of window) {
      const json = JSON.stringify(message)
      next.set(message.id, json)
      if (this.#sent.get(message.id) !== json) upsert.push(message)
    }
    const sameIds =
      next.size === this.#sent.size &&
      [...next.keys()].every((id, i) => [...this.#sent.keys()][i] === id)
    const frame: ThreadFrame = {
      type: THREAD_FRAME,
      ids: window.map((m) => m.id),
      upsert,
      busy: this.working,
      error: this.error,
    }
    const state = `${frame.busy}:${frame.error}`
    if (upsert.length === 0 && sameIds && state === this.#lastState) return
    this.#lastState = state
    this.#sent = next
    this.#broadcast(JSON.stringify(frame))
  }

  #lastState = ""

  /** Everything one chat needs on connect. */
  fullFrame(): string {
    const window = this.messages.slice(-CLIENT_MESSAGES)
    const frame: ThreadFrame = {
      type: THREAD_FRAME,
      ids: window.map((m) => m.id),
      upsert: window,
      busy: this.working,
      error: this.error,
      full: true,
    }
    return JSON.stringify(frame)
  }
}
