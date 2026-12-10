import { sameEndpoint } from "@/lib/choices"
import { Agent, callable, getAgentByName } from "agents"
import {
  Client as McpClient,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client"
import type { Connection as AgentConnection, ConnectionContext } from "agents"
import { generateText } from "ai"
import { z } from "zod"
import * as webpush from "web-push"
import { DEFAULT_MODEL_SETTINGS, isModelId } from "@/lib/models"
import type { ModelSettings, ModelTestResult } from "@/lib/models"
import { botIdFromLink } from "@/lib/bot-links"
import { BOT_AVATARS, NEW_BOT_NAME, botInstanceName } from "@/lib/types"
import { emailDirectory } from "./email-directory"
import { SHOP_MCP_URL } from "@/lib/shop"
import type {
  ShopCheckout,
  ShopProduct,
  ShopQuery,
  ShopSearchResult,
} from "@/lib/shop"
import type {
  BotState,
  AppCatalog,
  AppEvent,
  AppEventWatch,
  AppTool,
  BotAttachment,
  BotSummary,
  BotTask,
  Connection,
  DeskCard,
  DeskCardInput,
  DeskOrigin,
  HubState,
  BotSkillCatalog,
  InstalledSkill,
  Pipeline,
  PipelineDraft,
  PipelineRun,
  PipelineRunStep,
  PipelineStep,
  PushSubscriptionData,
  SkillInstallRequest,
  SkillPreview,
  SpendSummary,
  TaskOutcome,
} from "@/lib/types"
import * as ops from "@/control/bots"
import { runAsUser } from "@/control/operations"
import type {
  BotSettingsPatch,
  ClientRef,
  ClientTask,
  Delivery,
  FailureCode,
  HubPort,
} from "@/control/operation"
import type { BotAgent } from "./bot-agent"
import { demoSeed } from "./demo-seed"
import { DEMO_USER_ID } from "@/lib/auth"
import {
  SkillSourceError,
  fetchSkillBundle,
  parseSkillMd,
  parseSkillRef,
  skillSource,
} from "./skill-fetch"
import { resourceKind } from "./skill-sources"
import { SkillStore } from "./skill-store"
import { pipelineApprovalCard, visibleCards } from "./desk"
import type { Surface } from "@/lib/surface/types"
import {
  SHOP_PAGE_SIZE,
  searchArgs,
  toCheckout,
  toProduct,
  toSearchResult,
} from "./shop"
import { MAX_MEMORY_CHARS, appendFact } from "./memory"
import { deploymentModels, gatewayId, languageModel } from "./models"
import {
  LOGS_PER_PAGE,
  advance,
  afterFilter,
  newLogs,
  summarize,
  tally,
} from "./spend"
import type { GatewayLog, SpendCursor, SpendRow } from "./spend"
import {
  MAX_PIPELINE_INPUT_CHARS,
  delegationPrompt,
  pipelineStepPrompt,
  validatePipeline,
} from "./pipelines"

const READ_VERBS =
  /(^|[_\-.])(get|list|search|read|fetch|find|query|lookup|describe|view|show|count)([_\-.]|$)/i
const WRITE_VERBS =
  /(^|[_\-.])(send|create|delete|remove|update|edit|post|write|set|move|archive|reply|forward|draft|cancel|pay|approve|invite|share|execute|run)([_\-.]|$)/i

/**
 * Background turns may only use read-only app tools. Servers that do not
 * annotate their tools get a conservative guess from the name.
 */
function looksReadOnly(name: string) {
  return READ_VERBS.test(name) && !WRITE_VERBS.test(name)
}

const MAX_PIPELINES = 50
/** Runs kept in state (and their outputs in SQL), across all pipelines. */
const MAX_PIPELINE_RUNS = 30
/** A step's output as broadcast to the browser; the full text stays in SQL. */
const MAX_STEP_OUTPUT_IN_STATE = 4_000
/** A finished task's result kept for an outside agent's task_status. */
const MAX_CLIENT_RESULT_CHARS = 100_000
/** Tasks outside agents handed out are forgotten after this long. */
const CLIENT_TASK_KEEP_MS = 7 * 24 * 3_600_000
/** SQLite rows top out at 2 MB; bigger files are not passed between steps. */
const MAX_STORED_FILE_BYTES = 1_900_000

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** A message for the user, without internals when it was not their input. */
function skillError(err: unknown) {
  if (err instanceof SkillSourceError) return err.message
  console.error("Reading a skill failed", err)
  return "Could not read that skill. Try again."
}

/** MCP server id for a connection; it namespaces the connection's tools. */
function serverId(connectionId: string) {
  return `c${connectionId}`
}

/** MCP Events extension (SEP-3415): apps that can tell bots what changed. */
const EVENTS_EXTENSION = "io.modelcontextprotocol/events"
/** Watches end on their own after this, unless the bot asks for longer. */
const WATCH_DEFAULT_HOURS = 24
const WATCH_MAX_HOURS = 7 * 24
/** A bot can watch this many things at once. */
const MAX_WATCHES_PER_BOT = 10
/** Poll bounds, whatever the app suggests with nextPollMs. */
const EVENT_POLL_MIN_S = 2
const EVENT_POLL_MAX_S = 300
/** A first poll picks up events from just before the watch started. */
const WATCH_LOOKBACK_MS = 10 * 60_000

const anyResult = z.looseObject({})

interface WatchRow {
  id: string
  bot_id: string
  connection_id: string
  name: string
  args: string | null
  cursor: string | null
  note: string
  expires_at: number
  failures: number
}

/** A checkout's status is read from Shop at most this often. */
const CHECKOUT_RECHECK_MS = 15_000

/** How often new AI Gateway logs are read for the Spend page. */
const SPEND_SYNC_S = 30 * 60
/** Pages of 50 logs one sync reads before leaving the rest for the next. */
const SPEND_MAX_PAGES = 40
/** Daily spend rows older than this are dropped. */
const SPEND_KEEP_DAYS = 62

/**
 * One per user (instance name = user id). Owns the bot directory that powers
 * the sidebar, the user's connections, and routing between bots.
 *
 * Connections are MCP servers held here, once per user: one sign-in (OAuth
 * or headers) serves every bot. Bots read the tool catalog and call tools
 * through this hub over Durable Object RPC.
 *
 * `@callable()` methods are invoked by the browser over the agent
 * WebSocket. Plain public methods are Durable Object RPC, called by bots.
 */
/**
 * Your own profile's demo lives in demo-seed-devrel.ts, which is gitignored
 * (it holds personal details). A glob, so a clone without it still builds.
 */
const ownSeedModules = import.meta.glob<{
  devrelSeed: (now: number) => ReturnType<typeof demoSeed>
}>("./demo-seed-devrel.ts")

async function ownSeed(now: number) {
  const load = ownSeedModules["./demo-seed-devrel.ts"]
  if (!load) throw new Error("No local demo for your own profile.")
  return (await load()).devrelSeed(now)
}

export class UserHub extends Agent<Env, HubState> implements HubPort {
  initialState: HubState = {
    bots: [],
    connections: [],
    pipelines: [],
    pipelineRuns: [],
  }

  #skills?: SkillStore
  /**
   * Bots still being set up. A new bot opens before its setup is done, so
   * anything that calls one waits for it first.
   */
  #setups = new Map<string, Promise<void>>()
  /** Shop's MCP client, connected on first use. */
  #shop?: Promise<McpClient>

  private get skills() {
    this.#skills ??= new SkillStore(this.ctx.storage.sql)
    return this.#skills
  }

  async onStart() {
    this.skills.init()
    // Push endpoints are capability URLs: keep them out of broadcast state.
    this.sql`CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`
    // Each pipeline step's full result, and the files it passes on. State
    // carries a clipped copy for the browser.
    this.sql`CREATE TABLE IF NOT EXISTS pipeline_outputs (
      run_id TEXT NOT NULL,
      step INTEGER NOT NULL,
      output TEXT NOT NULL,
      PRIMARY KEY (run_id, step)
    )`
    // Tasks outside agents (MCP clients) handed out, until they read the
    // result with task_status.
    this.sql`CREATE TABLE IF NOT EXISTS client_tasks (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      bot_name TEXT NOT NULL,
      task TEXT NOT NULL,
      status TEXT NOT NULL,
      result TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      finished_at INTEGER
    )`
    this
      .sql`DELETE FROM client_tasks WHERE created_at < ${Date.now() - CLIENT_TASK_KEEP_MS}`
    this.sql`CREATE TABLE IF NOT EXISTS pipeline_files (
      run_id TEXT NOT NULL,
      step INTEGER NOT NULL,
      name TEXT NOT NULL,
      bytes BLOB NOT NULL
    )`
    // Pipeline runs, whole. State only carries each pipeline's latest run
    // and any still going, without outputs, so it stays small.
    this.sql`CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      data TEXT NOT NULL
    )`
    // Hubs from before kept every run in state; move them over once.
    if (
      this.state.pipelineRuns?.length &&
      !this.sql`SELECT 1 FROM pipeline_runs LIMIT 1`.length
    ) {
      for (const run of this.state.pipelineRuns) this.saveRun(run)
    }
    // The deployment's MODEL or gateway may have changed since last start.
    this.setState({
      ...this.state,
      pipelines: this.state.pipelines ?? [],
      pipelineRuns: this.liveRuns(),
      models: { ...DEFAULT_MODEL_SETTINGS, ...this.state.models },
      deployment: deploymentModels(this.env),
    })
    // Copies of the surfaces bots pinned to the Desk: the Desk page talks
    // to the hub, not to every bot. Keyed by card id.
    this.sql`CREATE TABLE IF NOT EXISTS desk_surfaces (
      card_id TEXT PRIMARY KEY,
      body TEXT NOT NULL
    )`
    // Memory every bot of this user reads, with its edit history.
    this.sql`CREATE TABLE IF NOT EXISTS shared_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      source TEXT NOT NULL,
      content TEXT NOT NULL
    )`
    // Model spend per bot and UTC day, read back from AI Gateway logs.
    this.sql`CREATE TABLE IF NOT EXISTS spend_daily (
      day TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      turn TEXT NOT NULL,
      cost REAL NOT NULL,
      tokens_in INTEGER NOT NULL,
      tokens_out INTEGER NOT NULL,
      requests INTEGER NOT NULL,
      PRIMARY KEY (day, bot_id, turn)
    )`
    // Desk cards. State carries the open ones; `data` is the whole card.
    this.sql`CREATE TABLE IF NOT EXISTS desk_cards (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      lane TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      data TEXT NOT NULL
    )`
    // Checkouts bots set up, as last read from Shop, so a paid one stays paid.
    this.sql`CREATE TABLE IF NOT EXISTS shop_checkouts (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      checked_at INTEGER NOT NULL
    )`
    // Bots waiting on an app's MCP events, polled by pollAppEvents.
    this.sql`CREATE TABLE IF NOT EXISTS app_event_watches (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      connection_id TEXT NOT NULL,
      name TEXT NOT NULL,
      args TEXT,
      cursor TEXT,
      note TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0
    )`
    // Google sign-in was removed; drop any client secret a hub still holds.
    this.sql`DROP TABLE IF EXISTS google_client`
    // Watches whose poll loop stopped (a deploy, or the bug where a poll
    // dropped its own follow-up) pick up again.
    if (this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM app_event_watches`[0].n) {
      await this.scheduleEventPoll(EVENT_POLL_MIN_S)
    }
    this.refreshDesk()
    await this.startSpend()
    // After an MCP sign-in completes, send the user back to Connections.
    this.mcp.configureOAuthCallback({
      customHandler: (result) => {
        this.syncConnectionStatus()
        const query = result.authSuccess
          ? ""
          : `&error=${encodeURIComponent(result.authError)}`
        return new Response(null, {
          status: 302,
          headers: { Location: `/settings?tab=integrations${query}` },
        })
      },
    })
    await this.restoreLegacyConnections()
    await this.dropOrphanServers()
  }

  // ── Spend ───────────────────────────────────────────────────────────

  private spendAccess() {
    const account = this.env.ACCOUNT_ID?.trim()
    const token = this.env.AI_GATEWAY_API_TOKEN?.trim()
    return account && token ? { account, token } : null
  }

  /** Sync on a schedule when the deployment can read the logs. */
  private async startSpend() {
    if (!this.spendAccess()) {
      if (this.state.spend !== null)
        this.setState({ ...this.state, spend: null })
      return
    }
    if (!this.getSchedules().some((s) => s.callback === "syncSpend")) {
      await this.scheduleEvery(SPEND_SYNC_S, "syncSpend")
    }
    if (!this.state.spend) {
      this.setState({ ...this.state, spend: this.spendSummary(null) })
      await this.schedule(5, "syncSpend", undefined, { idempotent: true })
    }
  }

  #syncingSpend?: Promise<void>

  /**
   * Schedule callback: read new AI Gateway logs into spend_daily. A read
   * can take minutes (up to SPEND_MAX_PAGES fetches), longer than the
   * scheduler lets a job run before it calls it hung, restarts it, and
   * after three restarts gives up on it. So the job only starts the read
   * and returns; keepAliveWhile holds the object until it finishes.
   */
  async syncSpend() {
    void this.keepAliveWhile(() => this.spendRead()).catch((err) =>
      console.error("Reading AI Gateway logs failed", err)
    )
  }

  /** One read at a time; a second caller waits for the running one. */
  private spendRead() {
    const access = this.spendAccess()
    if (!access) return Promise.resolve()
    this.#syncingSpend ??= this.readSpend(access.account, access.token).finally(
      () => (this.#syncingSpend = undefined)
    )
    return this.#syncingSpend
  }

  private async readSpend(account: string, token: string) {
    let cursor = this.ctx.storage.kv.get<SpendCursor>("spend_cursor") ?? null
    const now = new Date()
    // The first read starts at the beginning of the month.
    const from =
      cursor?.at ??
      new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
      ).toISOString()
    const bots = new Set(this.state.bots.map((b) => b.id))
    let error: string | undefined
    let more = false
    try {
      for (let page = 1; page <= SPEND_MAX_PAGES; page++) {
        const url = new URL(
          `https://api.cloudflare.com/client/v4/accounts/${account}/ai-gateway/gateways/${gatewayId(this.env)}/logs`
        )
        url.searchParams.set("per_page", String(LOGS_PER_PAGE))
        url.searchParams.set("page", String(page))
        url.searchParams.set("order_by", "created_at")
        url.searchParams.set("order_by_direction", "asc")
        url.searchParams.set("filters", afterFilter(from))
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(20_000),
        })
        const body = (await res.json().catch(() => ({}))) as {
          success?: boolean
          result?: GatewayLog[]
          errors?: { message?: string }[]
        }
        if (!res.ok || !body.success) {
          throw new Error(
            body.errors?.[0]?.message ?? `AI Gateway answered ${res.status}.`
          )
        }
        const batch = body.result ?? []
        const logs = newLogs(batch, cursor)
        this.addSpend(tally(logs, bots))
        cursor = advance(logs, cursor)
        // Saved per page, so a failure later keeps what was read.
        if (cursor) this.ctx.storage.kv.put("spend_cursor", cursor)
        if (batch.length < LOGS_PER_PAGE) break
        if (page === SPEND_MAX_PAGES) more = true
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
      console.error("Reading AI Gateway logs failed", err)
    }
    const cutoff = new Date(Date.now() - SPEND_KEEP_DAYS * 86_400_000)
      .toISOString()
      .slice(0, 10)
    this.sql`DELETE FROM spend_daily WHERE day < ${cutoff}`
    this.setState({
      ...this.state,
      spend: this.spendSummary(
        error ? (this.state.spend?.syncedAt ?? null) : Date.now(),
        error
      ),
    })
    // A big backlog is read over several runs.
    if (more && !error) await this.schedule(60, "syncSpend")
  }

  private addSpend(rows: SpendRow[]) {
    for (const r of rows) {
      this
        .sql`INSERT INTO spend_daily (day, bot_id, turn, cost, tokens_in, tokens_out, requests)
        VALUES (${r.day}, ${r.botId}, ${r.turn}, ${r.cost}, ${r.tokensIn}, ${r.tokensOut}, ${r.requests})
        ON CONFLICT(day, bot_id, turn) DO UPDATE SET cost = cost + excluded.cost,
          tokens_in = tokens_in + excluded.tokens_in,
          tokens_out = tokens_out + excluded.tokens_out,
          requests = requests + excluded.requests`
    }
  }

  private spendSummary(syncedAt: number | null, error?: string): SpendSummary {
    const since = new Date(Date.now() - 31 * 86_400_000)
      .toISOString()
      .slice(0, 10)
    const rows = this.sql<{
      day: string
      bot_id: string
      turn: string
      cost: number
      tokens_in: number
      tokens_out: number
      requests: number
    }>`SELECT * FROM spend_daily WHERE day >= ${since}`.map((r): SpendRow => ({
      day: r.day,
      botId: r.bot_id,
      turn: r.turn === "background" ? "background" : "chat",
      cost: r.cost,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      requests: r.requests,
    }))
    return {
      ...summarize(rows, Date.now()),
      syncedAt,
      ...(error ? { error } : {}),
    }
  }

  /** Read the newest logs now, from the Spend page. */
  @callable()
  async refreshSpend() {
    if (!this.spendAccess()) throw new Error("Spend is not set up.")
    await this.spendRead()
  }

  /**
   * Remember the app's origin to build MCP OAuth callback URLs, and the
   * user's country so shopping shows prices and stock for where they are.
   */
  onConnect(_connection: AgentConnection, ctx: ConnectionContext) {
    this.ctx.storage.kv.put("origin", new URL(ctx.request.url).origin)
    const country = (ctx.request as { cf?: { country?: unknown } }).cf?.country
    // XX and T1 are Cloudflare's "unknown" and Tor.
    if (typeof country === "string" && /^[A-Z]{2}$/.test(country)) {
      if (country !== "XX" && country !== "T1") {
        this.ctx.storage.kv.put("country", country)
      }
    }
    this.syncConnectionStatus()
  }

  private get userId() {
    return this.name
  }

  private get origin() {
    return this.ctx.storage.kv.get<string>("origin")
  }

  private async bot(botId: string) {
    await this.#setups.get(botId)
    return this.botStub(botId)
  }

  private botStub(botId: string) {
    // The binding is declared by Worker name in cloudflare.config.ts, so its
    // generated type does not carry the class.
    return getAgentByName(
      this.env.BotAgent as unknown as DurableObjectNamespace<BotAgent>,
      botInstanceName(this.userId, botId)
    )
  }

  private patchBot(botId: string, patch: Partial<BotSummary>) {
    this.setState({
      ...this.state,
      bots: this.state.bots.map((b) =>
        b.id === botId ? { ...b, ...patch } : b
      ),
    })
  }

  // ── Bots (operations in src/control/bots.ts) ─────────────────────────

  async addBot(): Promise<BotSummary> {
    // Each bot gets its own shape until the roster runs out.
    const taken = new Set(this.state.bots.map((b) => b.avatar))
    const avatar =
      BOT_AVATARS.find((a) => !taken.has(a)) ??
      BOT_AVATARS[this.state.bots.length % BOT_AVATARS.length]
    const summary: BotSummary = {
      id: crypto.randomUUID().slice(0, 8),
      name: NEW_BOT_NAME,
      avatar,
      status: "idle",
      preview: "",
      updatedAt: Date.now(),
      unread: false,
    }
    this.setState({ ...this.state, bots: [summary, ...this.state.bots] })

    // Setting up takes a few round trips. The browser opens the bot right
    // away instead of waiting on them; its socket catches the greeting.
    const setup = this.botStub(summary.id)
      .then((bot) => bot.setup(summary.avatar))
      .catch((err) => console.error(`Setting up bot ${summary.id}`, err))
      .finally(() => this.#setups.delete(summary.id))
    this.#setups.set(summary.id, setup)
    this.ctx.waitUntil(setup)
    return summary
  }

  async removeBot(botId: string) {
    // Drop it from the directory first: `destroy()` aborts the bot's isolate,
    // so calls to it reject ("destroyed") even when the teardown went through.
    // That includes the lookup, which calls the bot too, so neither may fail
    // the delete.
    this.setState({
      ...this.state,
      bots: this.state.bots.filter((b) => b.id !== botId),
    })
    this.sql`DELETE FROM app_event_watches WHERE bot_id = ${botId}`
    // A step it was working on would never report back.
    for (const run of this.runs) {
      const index = run.steps.findIndex((s) => s.status === "running")
      const step = run.plan[index]
      if (step?.kind === "bot" && step.botId === botId) {
        await this.failStep(run.id, index, "Its bot was deleted.")
      }
    }
    // Outside agents waiting on it get an answer instead of waiting forever.
    this.sql`UPDATE client_tasks SET status = 'failed',
      error = 'That bot was deleted.', finished_at = ${Date.now()}
      WHERE bot_id = ${botId} AND status = 'open'`
    // Bots that handed it work hear it failed.
    await Promise.allSettled(
      this.state.bots.map(async (b) =>
        (await this.bot(b.id)).delegateGone(botId)
      )
    )
    this.sql`DELETE FROM desk_cards WHERE bot_id = ${botId}`
    this.refreshDesk()
    for (const skill of this.skills.list()) {
      this.skills.removeBot(skill.name, botId)
    }
    this.publishSkills()
    try {
      await emailDirectory(this.env).release(this.userId, botId)
    } catch (err) {
      console.warn(`removeBot ${botId}: email name not released`, err)
    }
    try {
      const bot = await this.bot(botId)
      // What it handed out stops with it.
      await bot.cancelDelegations().catch((err) => {
        console.warn(`removeBot ${botId}: its tasks were not stopped`, err)
      })
      await bot.releaseEmail().catch((err) => {
        console.warn(`removeBot ${botId}: routing rule not removed`, err)
      })
      await bot.destroy()
    } catch (err) {
      console.warn(`removeBot ${botId}: teardown reported`, err)
    }
  }

  async configureBot(botId: string, patch: BotSettingsPatch) {
    if (!this.state.bots.some((b) => b.id === botId)) return false
    const bot = await this.bot(botId)
    await bot.applySettings(patch)
    return true
  }

  async setPaused(botId: string, paused: boolean) {
    if (!this.state.bots.some((b) => b.id === botId)) return false
    this.patchBot(botId, { paused })
    const bot = await this.bot(botId)
    await bot.setPaused(paused)
    return true
  }

  async readBot(botId: string, limit: number) {
    const summary = this.state.bots.find((b) => b.id === botId)
    if (!summary) return null
    const bot = await this.bot(botId)
    return { name: summary.name, messages: await bot.transcript(limit) }
  }

  // ── Browser-facing ──────────────────────────────────────────────────

  @callable()
  async createBot(): Promise<BotSummary> {
    return (await runAsUser(ops.createBot, { hub: this }, {})).bot
  }

  /** Onboarding's first bot: one that sets up and runs the others. */
  @callable()
  async createChiefOfStaff(): Promise<BotSummary> {
    return (await runAsUser(ops.createBot, { hub: this }, ops.CHIEF_OF_STAFF))
      .bot
  }

  @callable()
  async deleteBot(botId: string) {
    await runAsUser(ops.deleteBot, { hub: this }, { bot: botId })
  }

  @callable()
  async pauseBot(botId: string) {
    await runAsUser(ops.pauseBot, { hub: this }, { bot: botId })
  }

  @callable()
  async resumeBot(botId: string) {
    await runAsUser(ops.resumeBot, { hub: this }, { bot: botId })
  }

  @callable()
  markRead(botId: string) {
    if (this.state.bots.find((b) => b.id === botId)?.unread) {
      this.patchBot(botId, { unread: false })
    }
  }

  /** A bot's unanswered cards, for answering them from the sidebar. */
  @callable()
  async waitingParts(botId: string) {
    if (!this.state.bots.some((b) => b.id === botId)) return null
    return (await this.bot(botId)).waitingParts()
  }

  @callable()
  async answerApproval(botId: string, approvalId: string, approved: boolean) {
    if (!this.state.bots.some((b) => b.id === botId)) {
      throw new Error("No such bot.")
    }
    await (await this.bot(botId)).answerApproval(approvalId, approved)
  }

  /** What a source holds, for the user to read. Nothing is saved yet. */
  @callable()
  async previewSkill(input: string): Promise<SkillPreview> {
    try {
      const ref = parseSkillRef(input)
      const bundle = await fetchSkillBundle(ref)
      return {
        source: bundle.source,
        version: bundle.version,
        global: ref.global,
        named: ref.skills.length > 0,
        skills: bundle.skills.map((skill) => {
          const installed = this.skills.get(skill.name)
          return {
            name: skill.name,
            description: skill.description,
            digest: skill.digest,
            instructions:
              parseSkillMd(skill.files[0].content)?.body ??
              skill.files[0].content,
            files: skill.files.slice(1).map((f) => ({
              path: f.path,
              size: f.content.length,
            })),
            skipped: skill.skipped,
            ...(installed && installed.source !== bundle.source
              ? { replaces: installed.source }
              : {}),
          }
        }),
      }
    } catch (err) {
      throw new Error(skillError(err))
    }
  }

  /**
   * Install what the user reviewed. It is fetched again at the same version
   * and must hash the same, so what they read is what bots get. If any one
   * changed, none are installed.
   */
  @callable()
  async installSkills(request: SkillInstallRequest): Promise<InstalledSkill[]> {
    const { source, version, skills: wanted, scope } = request
    if (scope !== "all" && !this.state.bots.some((b) => b.id === scope)) {
      throw new Error("No such bot.")
    }
    try {
      const ref = {
        ...parseSkillRef(source),
        skills: wanted.map((s) => s.name),
      }
      const bundle = await fetchSkillBundle(ref, version)
      const found = wanted.map(({ name, digest }) => {
        const skill = bundle.skills.find((s) => s.name === name)
        if (!skill) throw new SkillSourceError(`${name} is no longer there.`)
        if (skill.digest !== digest) {
          throw new SkillSourceError(
            `${name} changed after you looked at it. Open it again to review the new version.`
          )
        }
        return skill
      })
      const installed = found.map((skill) => {
        const current = this.skills.get(skill.name)
        const sameSource = current?.source === bundle.source
        // Installing for one bot never narrows a skill all bots already have.
        const bots =
          scope === "all" || (sameSource && current.bots === null)
            ? null
            : [...new Set([...(sameSource ? current.bots! : []), scope])]
        const record: InstalledSkill = {
          name: skill.name,
          description: skill.description,
          source: bundle.source,
          version: bundle.version,
          digest: skill.digest,
          bots,
          installedAt: Date.now(),
        }
        this.skills.put(record, skill.files)
        return record
      })
      this.publishSkills()
      return installed
    } catch (err) {
      throw new Error(skillError(err))
    }
  }

  /** Remove a skill: for one bot when `botId` is given and it is scoped. */
  @callable()
  async removeSkill(name: string, botId?: string) {
    if (botId && this.skills.get(name)?.bots) {
      this.skills.removeBot(name, botId)
    } else {
      this.skills.remove(name)
    }
    this.publishSkills()
  }

  private publishSkills() {
    this.setState({ ...this.state, installedSkills: this.skills.list() })
  }

  /** A skill's record, if this bot may use it. */
  private skillFor(botId: string, name: string) {
    const skill = this.skills.get(name)
    return skill && (!skill.bots || skill.bots.includes(botId)) ? skill : null
  }

  /** Durable Object RPC: the skills a bot lists before each turn. */
  async skillCatalog(botId: string): Promise<BotSkillCatalog> {
    const skills = this.skills
      .list()
      .filter((s) => !s.bots || s.bots.includes(botId))
    return {
      fingerprint: skills.map((s) => `${s.name}:${s.digest}`).join("|"),
      skills: skills.map((s) => ({
        name: s.name,
        description: s.description,
      })),
    }
  }

  /** Durable Object RPC: a skill's instructions, when the model activates it. */
  async skillContent(botId: string, name: string) {
    const skill = this.skillFor(botId, name)
    const raw = skill && this.skills.file(name, "SKILL.md")
    if (!skill || raw === null) return null
    return {
      name,
      description: skill.description,
      body: parseSkillMd(raw)?.body ?? raw,
      resources: this.skills
        .files(name)
        .filter((f) => f.path !== "SKILL.md")
        .map((f) => ({
          path: f.path,
          kind: resourceKind(f.path),
          size: f.size,
        })),
    }
  }

  /** Durable Object RPC: one file bundled with a skill. */
  async skillResource(botId: string, name: string, path: string) {
    if (!this.skillFor(botId, name)) return null
    const content = this.skills.file(name, path)
    if (content === null) return null
    return { path, kind: resourceKind(path), content }
  }

  /** Durable Object RPC: what the install_skill card put in place. */
  async installedFrom(botId: string, source: string) {
    const ref = parseSkillRef(source)
    const from = skillSource(ref)
    return this.skills
      .list()
      .filter(
        (s) =>
          s.source === from &&
          (!s.bots || s.bots.includes(botId)) &&
          (!ref.skills.length || ref.skills.includes(s.name))
      )
      .map((s) => s.name)
  }

  /** A bot's script app calls waiting on the user, for the sidebar. */
  @callable()
  async waitingScripts(botId: string) {
    if (!this.state.bots.some((b) => b.id === botId)) return []
    return (await this.bot(botId)).waitingScripts()
  }

  @callable()
  async answerScriptApproval(
    botId: string,
    runId: string,
    callId: string,
    approved: boolean,
    all = false
  ) {
    if (!this.state.bots.some((b) => b.id === botId)) {
      throw new Error("No such bot.")
    }
    await (
      await this.bot(botId)
    ).answerScriptApproval(runId, callId, approved, all)
  }

  @callable()
  async addConnection(input: {
    name: string
    url: string
    headers?: Record<string, string>
  }): Promise<Connection> {
    const url = new URL(input.url)
    if (url.protocol !== "https:" && url.hostname !== "localhost") {
      throw new Error("Connection URL must use https")
    }
    const headers = input.headers ?? {}
    const id = crypto.randomUUID().slice(0, 8)
    const name = input.name.trim() || url.hostname
    // The MCP client persists the URL and headers itself; only header names
    // go into `state`, which is broadcast to the browser.
    try {
      await this.addMcpServer(name, url.toString(), {
        id: serverId(id),
        callbackHost: this.origin,
        transport: { headers },
      })
    } catch (err) {
      // A server that answers the handshake but wants a sign-in for its
      // tools fails discovery while already waiting for the
      // user: that is a connection to keep, with its sign-in link.
      const server = this.getMcpServers().servers[serverId(id)]
      if (server?.state !== "authenticating") {
        if (server) await this.removeMcpServer(serverId(id))
        throw err
      }
    }
    const connection: Connection = {
      id,
      name,
      url: url.toString(),
      headerNames: Object.keys(headers),
      status: "connecting",
      tools: 0,
    }
    this.setState({
      ...this.state,
      connections: [...this.state.connections, connection],
    })
    this.syncConnectionStatus()
    return this.state.connections.find((c) => c.id === id) ?? connection
  }

  @callable()
  async removeConnection(connectionId: string) {
    if (this.getMcpServers().servers[serverId(connectionId)]) {
      await this.removeMcpServer(serverId(connectionId))
    }
    this.setState({
      ...this.state,
      connections: this.state.connections.filter((c) => c.id !== connectionId),
    })
    this.sql`DELETE FROM app_event_watches WHERE connection_id = ${connectionId}`
  }

  /**
   * Re-read connection state, e.g. when the Connections page opens. Right
   * after a sign-in the MCP client finishes connecting in the background, so
   * wait for it before reporting.
   */
  @callable()
  async refreshConnections() {
    this.syncConnectionStatus()
    await this.mcp.waitForConnections({ timeout: 10_000 })
    this.syncConnectionStatus()
  }

  /** One connection's tools, names and descriptions, for its detail page. */
  @callable()
  connectionTools(
    connectionId: string
  ): { name: string; description: string; readOnly: boolean }[] {
    const id = serverId(connectionId)
    return this.mcp
      .listTools()
      .filter((t) => t.serverId === id)
      .map((t) => ({
        name: t.name,
        description: t.description ?? "",
        readOnly: t.annotations?.readOnlyHint ?? looksReadOnly(t.name),
      }))
  }

  /**
   * MCP servers the client still holds but no connection points to, left
   * by an add that failed halfway. Connection servers are the `c…` ids.
   */
  private async dropOrphanServers() {
    const known = new Set(this.state.connections.map((c) => serverId(c.id)))
    for (const id of Object.keys(this.getMcpServers().servers)) {
      if (id.startsWith("c") && !known.has(id)) await this.removeMcpServer(id)
    }
  }

  /**
   * A sign-in link made now. The SDK keeps the first link it made, but its
   * state lasts ten minutes, and once a callback finds it expired every
   * later click fails with "State not found". Null if no sign-in is needed.
   */
  @callable()
  async freshSignIn(connectionId: string): Promise<string | null> {
    const id = serverId(connectionId)
    let result = await this.mcp.connectToServer(id)
    // The tokens refresh fine but the server still answers 401 (Executor
    // does this), so the SDK wants a sign-in yet has no link to offer.
    // Forget those tokens: the next handshake starts a real sign-in.
    if (result.state === "failed" && /missing authUrl/.test(result.error)) {
      const provider =
        this.mcp.mcpConnections[id]?.options.transport.authProvider
      await provider?.invalidateCredentials?.("tokens")
      result = await this.mcp.connectToServer(id)
    }
    if (result.state === "connected") await this.mcp.discoverIfConnected(id)
    this.syncConnectionStatus()
    return result.state === "authenticating" ? (result.authUrl ?? null) : null
  }

  /** Retry a connection: a fresh sign-in link, or a new handshake. */
  @callable()
  async reconnect(connectionId: string) {
    const id = serverId(connectionId)
    const result = await this.mcp.connectToServer(id)
    if (result.state === "connected") await this.mcp.discoverIfConnected(id)
    this.syncConnectionStatus()
  }

  // ── Push notifications ──────────────────────────────────────────────

  /** Null when the deployment has no VAPID keys, so push is unavailable. */
  @callable()
  pushPublicKey(): string | null {
    return this.env.VAPID_PUBLIC_KEY && this.env.VAPID_PRIVATE_KEY
      ? this.env.VAPID_PUBLIC_KEY
      : null
  }

  @callable()
  subscribePush(subscription: PushSubscriptionData) {
    const url = new URL(subscription.endpoint)
    if (url.protocol !== "https:") throw new Error("Invalid push endpoint")
    if (!subscription.keys?.p256dh || !subscription.keys?.auth) {
      throw new Error("Push subscription is missing its keys")
    }
    this
      .sql`INSERT OR REPLACE INTO push_subscriptions (endpoint, data, created_at)
      VALUES (${subscription.endpoint}, ${JSON.stringify(subscription)}, ${Date.now()})`
  }

  @callable()
  unsubscribePush(endpoint: string) {
    this.sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`
  }

  @callable()
  isPushSubscribed(endpoint: string): boolean {
    return (
      this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM push_subscriptions
        WHERE endpoint = ${endpoint}`[0]?.n > 0
    )
  }

  /** Send a test notification to every device this user subscribed. */
  @callable()
  async testPush() {
    return this.push({
      title: "Coworkers",
      body: "Notifications are on. Your bots will reach you here.",
      tag: "test",
      url: "/",
    })
  }

  private async push(payload: {
    title: string
    body: string
    tag: string
    url: string
  }): Promise<{ sent: number }> {
    const publicKey = this.pushPublicKey()
    if (!publicKey) return { sent: 0 }
    const rows = this.sql<{ endpoint: string; data: string }>`
      SELECT endpoint, data FROM push_subscriptions`
    if (rows.length === 0) return { sent: 0 }
    webpush.setVapidDetails(
      this.env.VAPID_SUBJECT,
      publicKey,
      this.env.VAPID_PRIVATE_KEY
    )
    let sent = 0
    await Promise.all(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification(
            JSON.parse(row.data) as PushSubscriptionData,
            JSON.stringify(payload),
            { TTL: 60 * 60 * 12 }
          )
          sent++
        } catch (err) {
          const status =
            err instanceof webpush.WebPushError ? err.statusCode : 0
          // The browser unsubscribed or the subscription expired.
          if (status === 404 || status === 410) {
            this
              .sql`DELETE FROM push_subscriptions WHERE endpoint = ${row.endpoint}`
          } else {
            console.error("Push failed", status, err)
          }
        }
      })
    )
    return { sent }
  }

  /** Copy live MCP client state (status, sign-in URL, tool count) into `state`. */
  private syncConnectionStatus() {
    const { servers, tools } = this.getMcpServers()
    const connections = this.state.connections.map((c) => {
      const server = servers[serverId(c.id)]
      const next: Connection = {
        id: c.id,
        name: c.name,
        url: c.url,
        headerNames: c.headerNames,
        status: server?.state ?? "failed",
        tools: tools.filter((t) => t.serverId === serverId(c.id)).length,
        ...(c.lastFailure ? { lastFailure: c.lastFailure } : {}),
        ...(server?.auth_url ? { authUrl: server.auth_url } : {}),
        ...(server?.error
          ? { error: server.error }
          : server
            ? {}
            : { error: "Not connected. Remove it and add it again." }),
      }
      return next
    })
    if (
      JSON.stringify(connections) !== JSON.stringify(this.state.connections)
    ) {
      this.setState({ ...this.state, connections })
    }
  }

  /**
   * Connections used to live on each bot, with header values in a table
   * here. Re-register any that the hub's MCP client does not know yet.
   */
  private async restoreLegacyConnections() {
    const legacy = this.sql<{ name: string }>`
      SELECT name FROM sqlite_master
      WHERE type = 'table' AND name = 'connection_headers'`
    const rows = legacy.length
      ? this.sql<{ connection_id: string; headers: string }>`
          SELECT connection_id, headers FROM connection_headers`
      : []
    const headers = new Map(
      rows.map((r) => [
        r.connection_id,
        JSON.parse(r.headers) as Record<string, string>,
      ])
    )
    const known = this.getMcpServers().servers
    for (const c of this.state.connections) {
      if (known[serverId(c.id)]) continue
      try {
        await this.addMcpServer(c.name, c.url, {
          id: serverId(c.id),
          callbackHost: this.origin,
          transport: { headers: headers.get(c.id) ?? {} },
        })
      } catch (err) {
        console.error(`Restoring connection "${c.name}" failed`, err)
      }
    }
    if (legacy.length) this.sql`DROP TABLE connection_headers`
    // Older states also carried a per-bot toolkit; every bot now gets all.
    if (this.state.bots.some((b) => "connectionIds" in b)) {
      this.setState({
        ...this.state,
        bots: this.state.bots.map(
          ({
            connectionIds: _unused,
            ...b
          }: BotSummary & {
            connectionIds?: string[]
          }) => b
        ),
      })
    }
    this.syncConnectionStatus()
  }

  // ── Server-facing (Durable Object RPC) ──────────────────────────────

  /** State for the first server render, before the WebSocket connects. */
  async snapshot(): Promise<HubState> {
    return this.state
  }

  /**
   * A bot's state and history, for opening it in the browser. One trip to
   * the hub, which is next to its bots, instead of several from the Worker.
   */
  @callable()
  async botSnapshot(
    botId: string
  ): Promise<{ state: BotState; messagesJson: string } | null> {
    if (!this.state.bots.some((b) => b.id === botId)) return null
    const { state, messages } = await (await this.bot(botId)).snapshot()
    // As JSON: message parts hold `unknown` tool payloads, which RPC types
    // cannot carry.
    return { state, messagesJson: JSON.stringify(messages) }
  }

  // ── Bot-facing (Durable Object RPC) ─────────────────────────────────

  /** A bot reports its own status, preview, or new name. */
  async reportBot(
    botId: string,
    patch: Partial<
      Pick<
        BotSummary,
        "name" | "status" | "preview" | "unread" | "role" | "access" | "paused"
      >
    >
  ) {
    const touched = patch.preview !== undefined || patch.name !== undefined
    this.patchBot(botId, {
      ...patch,
      ...(touched ? { updatedAt: Date.now() } : {}),
    })
  }

  // ── Desk ────────────────────────────────────────────────────────────

  private cardRows(where: "live" | { id: string }): DeskCard[] {
    const rows =
      where === "live"
        ? this.sql<{ data: string; status: DeskCard["status"] }>`
            SELECT data, status FROM desk_cards
            WHERE status IN ('open', 'snoozed')`
        : this.sql<{ data: string; status: DeskCard["status"] }>`
            SELECT data, status FROM desk_cards WHERE id = ${where.id}`
    return rows.map((r) => ({
      ...(JSON.parse(r.data) as DeskCard),
      status: r.status,
    }))
  }

  /** Rebuild the Desk in state from SQL. */
  private refreshDesk() {
    const desk = visibleCards(this.cardRows("live"), Date.now())
    if (JSON.stringify(desk) !== JSON.stringify(this.state.desk ?? [])) {
      this.setState({ ...this.state, desk })
    }
  }

  private insertCard(botId: string, input: DeskCardInput) {
    const card: DeskCard = {
      ...input,
      id: `${botId}:${input.key}`,
      botId,
      status: "open",
    }
    const now = Date.now()
    this.sql`INSERT INTO desk_cards
      (id, bot_id, lane, status, created_at, updated_at, data)
      VALUES (${card.id}, ${botId}, ${card.lane}, 'open', ${card.createdAt},
              ${now}, ${JSON.stringify(card)})
      ON CONFLICT (id) DO UPDATE SET data = excluded.data,
        lane = excluded.lane, updated_at = excluded.updated_at
      WHERE desk_cards.status = 'open'`
  }

  private setCardStatus(ids: string[], status: DeskCard["status"]) {
    const now = Date.now()
    for (const id of ids) {
      this.sql`UPDATE desk_cards SET status = ${status}, updated_at = ${now}
        WHERE id = ${id}`
    }
    // Closed cards are kept a month, for undo and later for feedback.
    this.sql`DELETE FROM desk_cards WHERE status IN ('acted', 'dismissed')
      AND updated_at < ${now - 30 * 24 * 60 * 60 * 1000}`
  }

  /** Durable Object RPC: a bot puts something on the Desk, once per key. */
  async postCard(botId: string, input: DeskCardInput) {
    if (!this.state.bots.some((b) => b.id === botId)) return
    const id = `${botId}:${input.key}`
    if (this.sql`SELECT 1 FROM desk_cards WHERE id = ${id}`.length) return
    this.insertCard(botId, input)
    this.refreshDesk()
  }

  /**
   * Durable Object RPC: everything a bot is waiting on right now. Cards for
   * approvals no longer in the list were answered or expired, so they close.
   */
  async syncWaiting(botId: string, inputs: DeskCardInput[]) {
    if (!this.state.bots.some((b) => b.id === botId)) return
    const live = new Set<string>()
    for (const input of inputs) {
      live.add(`${botId}:${input.key}`)
      this.insertCard(botId, input)
    }
    const stale = this.sql<{ id: string }>`SELECT id FROM desk_cards
      WHERE bot_id = ${botId} AND lane = 'needs_you' AND status = 'open'
        AND (id LIKE ${`${botId}:approval:%`} OR id LIKE ${`${botId}:script:%`})`
      .map((r) => r.id)
      .filter((id) => !live.has(id))
    this.setCardStatus(stale, "acted")
    this.refreshDesk()
  }

  /**
   * Durable Object RPC: a bot pinned a surface to the Desk, or changed one
   * it pinned. The card says who and why; the surface is the content. A
   * card the user dismissed stays dismissed (insertCard only updates open
   * ones), and every change brings an open one back to the top.
   */
  async pinSurface(botId: string, surface: Surface, origin: DeskOrigin) {
    if (!this.state.bots.some((b) => b.id === botId) || !surface.desk) return
    const input: DeskCardInput = {
      key: `surface:${surface.id}`,
      lane: surface.desk.lane,
      origin,
      title: surface.title ?? "Update",
      why: surface.desk.why,
      found: "",
      sources: [],
      actions: [{ id: "open", label: "Open chat", kind: "open_chat" }],
      refs: { surface: { id: surface.id, version: surface.version } },
      createdAt: surface.updatedAt,
    }
    const cardId = `${botId}:${input.key}`
    this.sql`INSERT INTO desk_surfaces (card_id, body)
      VALUES (${cardId}, ${JSON.stringify(surface)})
      ON CONFLICT (card_id) DO UPDATE SET body = excluded.body`
    this.insertCard(botId, input)
    this.refreshDesk()
  }

  /** Durable Object RPC: a bot unpinned or finished a pinned surface. */
  async unpinSurface(botId: string, surfaceId: string) {
    const cardId = `${botId}:surface:${surfaceId}`
    this.sql`DELETE FROM desk_surfaces WHERE card_id = ${cardId}`
    this.setCardStatus([cardId], "acted")
    this.refreshDesk()
  }

  /** The surfaces on these Desk cards, by card id. */
  @callable()
  getDeskSurfaces(cardIds: string[]): Record<string, Surface> {
    const out: Record<string, Surface> = {}
    for (const id of cardIds.slice(0, 100)) {
      const row = this.sql<{ body: string }>`
        SELECT body FROM desk_surfaces WHERE card_id = ${id}`[0]
      if (row) out[id] = JSON.parse(row.body) as Surface
    }
    return out
  }

  /** A button on a pinned surface: the bot that owns it handles it. */
  @callable()
  async deskSurfaceAction(
    cardId: string,
    version: number,
    target: string,
    values: unknown,
    say?: boolean
  ) {
    const card = this.cardRows({ id: cardId })[0]
    const ref = card?.refs.surface
    if (!card || card.status !== "open" || !ref) {
      throw new Error("That card is gone.")
    }
    const bot = await this.bot(card.botId)
    if (say) await bot.surfaceSay(ref.id, target)
    else await bot.surfaceAction(ref.id, version, target, values)
  }

  /** Press a card's button: approve or reject what it is waiting on. */
  @callable()
  async actOnCard(cardId: string, actionId: string) {
    const card = this.cardRows({ id: cardId })[0]
    const action = card?.actions.find((a) => a.id === actionId)
    if (!card || card.status !== "open" || !action) {
      throw new Error("That card is gone.")
    }
    if (action.kind === "open_chat") return
    const approved = action.kind !== "reject"
    try {
      if (card.refs.pipeline) {
        await this.answerPipelineStep(card.refs.pipeline.runId, approved)
        return
      }
      const bot = await this.bot(card.botId)
      if (card.refs.approvalId) {
        await bot.answerApproval(card.refs.approvalId, approved)
      } else if (card.refs.script) {
        await bot.answerScriptApproval(
          card.refs.script.runId,
          card.refs.script.callId,
          approved,
          action.kind === "approve_all"
        )
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : ""
      // Answered somewhere else first: the card was just out of date.
      if (!/already answered|no longer waiting/i.test(message)) throw err
    }
    this.setCardStatus([cardId], "acted")
    this.refreshDesk()
  }

  /** "Got it" on one card, or "Clear all" on a lane. */
  @callable()
  dismissCards(cardIds: string[]) {
    this.setCardStatus(cardIds, "dismissed")
    this.refreshDesk()
  }

  /** Undo a dismissal. */
  @callable()
  restoreCards(cardIds: string[]) {
    const now = Date.now()
    for (const id of cardIds) {
      this.sql`UPDATE desk_cards SET status = 'open', updated_at = ${now}
        WHERE id = ${id} AND status = 'dismissed'`
    }
    this.refreshDesk()
  }

  /** The user looked at the Desk; newer cards get the "new" marker. */
  @callable()
  markDeskSeen() {
    this.setState({ ...this.state, deskSeenAt: Date.now() })
  }

  /**
   * Durable Object RPC from /api/demo-profile: replace a local profile's
   * bots, chats and Desk with fresh demo data. "jane" gets the VP demo, your
   * own local profile ("demo") the developer advocate one.
   */
  async seedDemo() {
    if (this.userId !== "jane" && this.userId !== DEMO_USER_ID) {
      throw new Error("Demo data only goes in a local profile.")
    }
    for (const bot of [...this.state.bots]) await this.removeBot(bot.id)
    for (const p of [...this.pipelines]) await this.deletePipeline(p.id)
    this.sql`DELETE FROM desk_cards`
    const now = Date.now()
    const seed = this.userId === "jane" ? demoSeed(now) : await ownSeed(now)
    for (const bot of seed.bots) {
      await (await this.bot(bot.id)).seedDemo(bot)
    }
    const bots: BotSummary[] = seed.bots.map((b) => {
      const last = b.messages.findLast((m) => m.role === "assistant")
      const text = last?.parts.find((p) => p.type === "text")
      return {
        id: b.id,
        name: b.name,
        avatar: b.avatar,
        status: "idle",
        preview: clip(
          (text?.type === "text" ? text.text : "")
            .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
            .replace(/[`*_#>|]+/g, "")
            .replace(/\s+/g, " ")
            .trim(),
          140
        ),
        updatedAt: (last?.metadata as { at?: number } | undefined)?.at ?? now,
        unread: b.unread,
      }
    })
    // Cards from the last 50 minutes count as new.
    this.setState({ ...this.state, bots, deskSeenAt: now - 50 * 60_000 })
    for (const { botId, card } of seed.cards) this.insertCard(botId, card)
    // Pipelines go in unscheduled; a waiting run posts its real approval
    // card, so answering it runs the rest for real.
    const pipelines = seed.pipelines ?? []
    this.setState({
      ...this.state,
      pipelines: pipelines.map((p) => p.pipeline),
    })
    for (const { runs } of pipelines) {
      for (const run of runs) {
        run.steps.forEach((step, i) => {
          if (step.output === undefined) return
          this.sql`INSERT OR REPLACE INTO pipeline_outputs (run_id, step, output)
            VALUES (${run.id}, ${i}, ${step.output})`
          step.output = clip(step.output, MAX_STEP_OUTPUT_IN_STATE)
        })
        this.saveRun(run)
        const waiting = run.steps.findIndex((s) => s.status === "waiting")
        if (waiting !== -1) this.postPipelineCard(run, waiting)
      }
    }
    this.publishRuns()
    this.refreshDesk()
    await this.setSharedMemory(seed.sharedMemory)
  }

  // ── Models ──────────────────────────────────────────────────────────

  /** Durable Object RPC: what a bot's next turn runs on. */
  async modelSettings(): Promise<ModelSettings> {
    return { ...DEFAULT_MODEL_SETTINGS, ...this.state.models }
  }

  @callable()
  setModels(patch: Partial<ModelSettings>) {
    const next = { ...DEFAULT_MODEL_SETTINGS, ...this.state.models }
    for (const key of ["chat", "background"] as const) {
      const value = patch[key]
      if (value === undefined) continue
      const id = value?.trim() || null
      if (id && !isModelId(id)) throw new Error(`"${id}" is not a model id.`)
      next[key] = id
    }
    if (patch.fallback !== undefined) next.fallback = !!patch.fallback
    this.setState({ ...this.state, models: next })
  }

  /**
   * One short call through the gateway, without the fallback, so the
   * Models page can say whether a model actually works before bots use it.
   */
  @callable()
  async testModel(modelId: string): Promise<ModelTestResult> {
    const started = Date.now()
    try {
      if (!isModelId(modelId)) throw new Error("That is not a model id.")
      const result = await generateText({
        model: languageModel(this.env, modelId, {
          settings: { ...DEFAULT_MODEL_SETTINGS, fallback: false },
          metadata: { source: "model-test" },
        }),
        prompt:
          "Say hello to the person setting you up, in one short, warm sentence. No preamble.",
        maxOutputTokens: 400,
      })
      const meta = result.providerMetadata?.cloudflare as
        { logId?: string } | undefined
      return {
        ok: true,
        ms: Date.now() - started,
        reply: result.text.trim().slice(0, 300) || "(empty reply)",
        logId: meta?.logId,
      }
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String(err.code)
          : "unknown"
      return {
        ok: false,
        ms: Date.now() - started,
        code,
        message: (err instanceof Error ? err.message : String(err)).slice(
          0,
          400
        ),
      }
    }
  }

  // ── Shared memory ───────────────────────────────────────────────────

  /** Durable Object RPC: what every bot reads in its prompt. */
  async sharedMemory(): Promise<string> {
    return (
      this.sql<{
        content: string
      }>`SELECT content FROM shared_memory ORDER BY id DESC LIMIT 1`[0]
        ?.content ?? ""
    )
  }

  /** Durable Object RPC: a bot saves a fact for all of the user's bots. */
  async rememberShared(fact: string, botName: string) {
    const result = appendFact(await this.sharedMemory(), fact)
    if ("content" in result) this.saveShared(result.content, botName)
    return "content" in result
      ? { saved: true }
      : "duplicate" in result
        ? { saved: false, reason: "Already remembered." }
        : { saved: false, error: result.error }
  }

  @callable()
  async getSharedMemory() {
    return {
      content: await this.sharedMemory(),
      revisions: this.sql<{
        id: number
        at: number
        source: string
      }>`SELECT id, at, source
        FROM shared_memory ORDER BY id DESC LIMIT 20`,
    }
  }

  @callable()
  async setSharedMemory(content: string) {
    if (content.length > MAX_MEMORY_CHARS) {
      throw new Error(
        `Shared memory is limited to ${MAX_MEMORY_CHARS} characters.`
      )
    }
    if (content !== (await this.sharedMemory())) this.saveShared(content, "You")
  }

  @callable()
  async restoreSharedMemory(revisionId: number) {
    const row = this.sql<{
      content: string
    }>`SELECT content FROM shared_memory WHERE id = ${revisionId}`[0]
    if (row) this.saveShared(row.content, "You (restored)")
  }

  private saveShared(content: string, source: string) {
    this
      .sql`INSERT INTO shared_memory (at, source, content) VALUES (${Date.now()}, ${source}, ${content})`
    this
      .sql`DELETE FROM shared_memory WHERE id <= (SELECT MAX(id) FROM shared_memory) - 50`
  }

  async listBots(): Promise<BotSummary[]> {
    return this.state.bots
  }

  /** Inbound email and webhooks check this before waking a bot. */
  async hasBot(botId: string): Promise<boolean> {
    return this.state.bots.some((b) => b.id === botId)
  }

  /** A bot has something for the user: push it to their devices. */
  async notifyUser(botId: string, body: string) {
    const bot = this.state.bots.find((b) => b.id === botId)
    if (!bot) return { sent: 0 }
    return this.push({
      title: bot.name,
      body,
      // One notification per bot: a newer one replaces the older.
      tag: `bot-${botId}`,
      url: `/bots/${botId}`,
    })
  }

  /** Every connected tool, for a bot's next turn. */
  async appCatalog(): Promise<AppCatalog> {
    await this.mcp.waitForConnections({ timeout: 5000 })
    this.syncConnectionStatus()
    const names = new Map(
      this.state.connections.map((c) => [serverId(c.id), c] as const)
    )
    const tools: AppTool[] = []
    for (const t of this.mcp.listTools()) {
      const connection = names.get(t.serverId)
      if (!connection) continue
      tools.push({
        connectionId: connection.id,
        connectionName: connection.name,
        name: t.name,
        description: t.description ?? "",
        inputSchema: t.inputSchema as Record<string, unknown>,
        readOnly: t.annotations?.readOnlyHint ?? looksReadOnly(t.name),
      })
    }
    return {
      apps: this.state.connections.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        tools: c.tools,
        ...(c.error ? { error: c.error } : {}),
        ...(this.eventsClient(c.id) ? { events: true } : {}),
      })),
      tools,
    }
  }

  /** The MCP client for a connection whose server offers MCP Events. */
  private eventsClient(connectionId: string) {
    const client = this.mcp.mcpConnections[serverId(connectionId)]?.client
    const caps = client?.getServerCapabilities() as
      | { extensions?: Record<string, unknown> }
      | undefined
    return caps?.extensions?.[EVENTS_EXTENSION] ? client : null
  }

  private async requireEvents(connectionId: string) {
    await this.mcp.waitForConnections({ timeout: 5000 })
    const connection = this.state.connections.find((c) => c.id === connectionId)
    if (!connection) throw new Error("That connection was removed.")
    const client = this.eventsClient(connectionId)
    if (!client) throw new Error(`${connection.name} does not offer events.`)
    return { client, connection }
  }

  /** Durable Object RPC from a bot: the events an app can send. */
  async listAppEvents(connectionId: string) {
    const { client } = await this.requireEvents(connectionId)
    const result = (await client.request(
      { method: "events/list", params: {} },
      anyResult
    )) as { events?: { name: string; description?: string; inputSchema?: unknown }[] }
    return (result.events ?? []).map((e) => ({
      name: e.name,
      description: e.description ?? "",
      ...(e.inputSchema ? { arguments: e.inputSchema } : {}),
    }))
  }

  /** Durable Object RPC from a bot: start waiting on an app's events. */
  async watchAppEvents(
    botId: string,
    input: {
      connectionId: string
      name: string
      arguments?: Record<string, unknown>
      note: string
      hours?: number
    }
  ): Promise<AppEventWatch> {
    const { connection } = await this.requireEvents(input.connectionId)
    const count = this.sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM app_event_watches WHERE bot_id = ${botId}`[0].n
    if (count >= MAX_WATCHES_PER_BOT) {
      throw new Error(
        `You already watch ${MAX_WATCHES_PER_BOT} things. Stop one with app_events_stop first.`
      )
    }
    const hours = Math.min(
      WATCH_MAX_HOURS,
      Math.max(1, input.hours ?? WATCH_DEFAULT_HOURS)
    )
    const watch: AppEventWatch = {
      id: crypto.randomUUID().slice(0, 8),
      connectionId: connection.id,
      app: connection.name,
      name: input.name,
      ...(input.arguments ? { arguments: input.arguments } : {}),
      note: input.note.slice(0, 300),
      expiresAt: Date.now() + hours * 3600_000,
    }
    const args = input.arguments ? JSON.stringify(input.arguments) : null
    this.sql`INSERT INTO app_event_watches
      (id, bot_id, connection_id, name, args, cursor, note, created_at, expires_at)
      VALUES (${watch.id}, ${botId}, ${watch.connectionId}, ${watch.name},
        ${args}, NULL, ${watch.note}, ${Date.now()}, ${watch.expiresAt})`
    // A first poll now, so a bad event name fails here and not later.
    const row = this.sql<WatchRow>`
      SELECT * FROM app_event_watches WHERE id = ${watch.id}`[0]
    try {
      await this.pollWatch(row)
    } catch (err) {
      this.sql`DELETE FROM app_event_watches WHERE id = ${watch.id}`
      throw new Error(
        `${connection.name} refused the watch: ${err instanceof Error ? err.message : String(err)}`
      )
    }
    await this.scheduleEventPoll(EVENT_POLL_MIN_S)
    return watch
  }

  /** Durable Object RPC from a bot: stop a watch. */
  async unwatchAppEvents(botId: string, id: string) {
    const before = this.sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM app_event_watches WHERE id = ${id} AND bot_id = ${botId}`[0].n
    this.sql`DELETE FROM app_event_watches WHERE id = ${id} AND bot_id = ${botId}`
    return { stopped: before > 0 }
  }

  /** Durable Object RPC from a bot: what it is watching. */
  async appEventWatches(botId: string): Promise<AppEventWatch[]> {
    const names = new Map(this.state.connections.map((c) => [c.id, c.name]))
    return this.sql<WatchRow>`
      SELECT * FROM app_event_watches WHERE bot_id = ${botId}`.map((w) => ({
      id: w.id,
      connectionId: w.connection_id,
      app: names.get(w.connection_id) ?? "A removed app",
      name: w.name,
      ...(w.args ? { arguments: JSON.parse(w.args) } : {}),
      note: w.note,
      expiresAt: w.expires_at,
    }))
  }

  /**
   * One events/poll for a watch. Moves its cursor and returns new events and
   * how soon the app wants to be asked again.
   */
  private async pollWatch(w: WatchRow) {
    const client = this.eventsClient(w.connection_id)
    if (!client) throw new Error("The app is not connected or no longer offers events.")
    const result = (await client.request(
      {
        method: "events/poll",
        params: {
          name: w.name,
          ...(w.args ? { arguments: JSON.parse(w.args) } : {}),
          ...(w.cursor ? { cursor: w.cursor } : { maxAgeMs: WATCH_LOOKBACK_MS }),
        },
      },
      anyResult
    )) as {
      events?: { name?: string; timestamp?: string; data?: unknown }[]
      cursor?: string
      nextPollMs?: number
    }
    if (result.cursor) {
      this.sql`UPDATE app_event_watches SET cursor = ${result.cursor}, failures = 0
        WHERE id = ${w.id}`
    }
    const events: AppEvent[] = (result.events ?? []).map((e) => ({
      name: e.name ?? w.name,
      ...(e.timestamp ? { timestamp: e.timestamp } : {}),
      data: e.data ?? null,
    }))
    return { events, nextPollMs: result.nextPollMs }
  }

  private async scheduleEventPoll(seconds: number) {
    const now = Date.now()
    const at = now + seconds * 1000
    // Only polls still to come. The poll that is running now stays listed
    // until it returns, and counting it as the sooner one would end the loop.
    const existing = this.getSchedules().filter(
      (s) => s.callback === "pollAppEvents" && s.time * 1000 > now
    )
    // One poll loop: keep the sooner of the two.
    if (existing.some((s) => s.time * 1000 <= at)) return
    for (const s of existing) await this.cancelSchedule(s.id)
    await this.schedule(seconds, "pollAppEvents")
  }

  /** Schedule callback: poll every watch, hand new events to their bots. */
  async pollAppEvents() {
    this.sql`DELETE FROM app_event_watches WHERE expires_at < ${Date.now()}`
    const watches = this.sql<WatchRow>`SELECT * FROM app_event_watches`
    if (watches.length === 0) return
    await this.mcp.waitForConnections({ timeout: 5000 })
    let next = EVENT_POLL_MAX_S
    for (const w of watches) {
      try {
        const { events, nextPollMs } = await this.pollWatch(w)
        next = Math.min(next, Math.ceil((nextPollMs ?? 30_000) / 1000))
        if (events.length) {
          const app =
            this.state.connections.find((c) => c.id === w.connection_id)?.name ??
            "An app"
          const bot = await this.bot(w.bot_id)
          await bot.receiveAppEvents(
            app,
            { id: w.id, name: w.name, note: w.note },
            events
          )
        }
      } catch (err) {
        // Sign-in lapsed, app down: back off, and give up after a while.
        const failures = w.failures + 1
        console.error("events/poll failed", w.name, err)
        if (failures >= 20) {
          this.sql`DELETE FROM app_event_watches WHERE id = ${w.id}`
        } else {
          this.sql`UPDATE app_event_watches SET failures = ${failures} WHERE id = ${w.id}`
          next = Math.min(next, 60)
        }
      }
    }
    await this.scheduleEventPoll(
      Math.max(EVENT_POLL_MIN_S, Math.min(EVENT_POLL_MAX_S, next))
    )
  }

  /** The connection to one MCP endpoint, for a bot's connect_app card. */
  async connectionByUrl(
    url: string
  ): Promise<Pick<Connection, "name" | "status" | "tools" | "error"> | null> {
    await this.mcp.waitForConnections({ timeout: 5000 })
    this.syncConnectionStatus()
    const c = this.state.connections.find((c) => sameEndpoint(c.url, url))
    return c
      ? {
          name: c.name,
          status: c.status,
          tools: c.tools,
          ...(c.error ? { error: c.error } : {}),
        }
      : null
  }

  /** Run a connection's tool on behalf of a bot. Credentials stay here. */
  async callAppTool(
    connectionId: string,
    name: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    if (!this.state.connections.some((c) => c.id === connectionId)) {
      throw new Error("That connection was removed.")
    }
    let result: unknown
    try {
      result = await this.mcp.callTool({
        serverId: serverId(connectionId),
        name,
        arguments: args,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const kind = classifyAppFailure(message)
      this.noteAppCall(connectionId, {
        at: Date.now(),
        message: message.slice(0, 300),
        kind,
      })
      const app =
        this.state.connections.find((c) => c.id === connectionId)?.name ??
        "This app"
      throw new Error(
        kind === "auth"
          ? `${app} rejected the request because its sign-in expired or was revoked. Tell the user to reconnect ${app} in Settings, Integrations. Do not retry until they have.`
          : kind === "unreachable"
            ? `${app} could not be reached (${message.slice(0, 120)}). It may be down. Tell the user if it matters; do not retry more than once.`
            : message
      )
    }
    this.noteAppCall(connectionId, null)
    // Structured clone over RPC: keep the plain JSON parts of the result.
    return JSON.parse(JSON.stringify(result)) as unknown
  }

  /** Remember the latest failed call per connection, for the Connections page. */
  private noteAppCall(
    connectionId: string,
    failure: Connection["lastFailure"] | null
  ) {
    const current = this.state.connections.find((c) => c.id === connectionId)
    if (!current || (!failure && !current.lastFailure)) return
    this.setState({
      ...this.state,
      connections: this.state.connections.map((c) => {
        if (c.id !== connectionId) return c
        const { lastFailure: _, ...rest } = c
        return failure ? { ...rest, lastFailure: failure } : rest
      }),
    })
  }

  // ── Shop (Shop MCP: search and checkout across Shopify stores) ──────

  /** Where results should ship to, unless the user said otherwise. */
  private get shopCountry() {
    return this.ctx.storage.kv.get<string>("country")
  }

  /**
   * Call a Shop tool. Search and checkout need no sign-in. Shop speaks only
   * the stateless MCP protocol (2026-07-28), and the agents MCP client fails
   * on its discovery (resources/templates/list lacks ttlMs), so the hub calls
   * tools with a bare client and never lists anything.
   */
  private async shopCall(name: string, args: Record<string, unknown>) {
    let result: {
      content?: { type: string; text?: string }[]
      structuredContent?: unknown
      isError?: boolean
    }
    try {
      this.#shop ??= this.connectShop()
      const client = await this.#shop
      result = (await client.callTool({
        name,
        arguments: args,
      })) as typeof result
    } catch (err) {
      // A dropped client is rebuilt on the next call.
      this.#shop = undefined
      const message = err instanceof Error ? err.message : String(err)
      console.error(`Shop ${name} failed`, message)
      throw new Error(
        `Shop could not be reached (${message.slice(0, 120)}). Try once more, then tell the user.`
      )
    }
    if (result.isError) {
      const detail = result.content?.map((c) => c.text ?? "").join("\n")
      throw new Error(detail?.trim() || `Shop's ${name} failed.`)
    }
    return result.structuredContent ?? {}
  }

  private async connectShop() {
    const client = new McpClient(
      { name: "coworkers", version: "1.0.0" },
      { capabilities: {}, versionNegotiation: { mode: "auto" } }
    )
    await client.connect(
      new StreamableHTTPClientTransport(new URL(SHOP_MCP_URL))
    )
    return client
  }

  /** Bot-facing: search every Shopify store. */
  async shopSearch(
    query: ShopQuery,
    limit = SHOP_PAGE_SIZE,
    cursor?: string
  ): Promise<ShopSearchResult> {
    const scoped: ShopQuery = {
      ...query,
      ...(query.country || !this.shopCountry
        ? {}
        : { country: this.shopCountry }),
    }
    const raw = await this.shopCall(
      "search_catalog",
      searchArgs(scoped, limit, cursor)
    )
    return toSearchResult(raw, scoped)
  }

  /** Bot-facing: one product, with the variant for the chosen options. */
  async shopProduct(
    productId: string,
    selected: { name: string; label: string }[] = [],
    country?: string
  ): Promise<ShopProduct> {
    const where = country ?? this.shopCountry
    const raw = await this.shopCall("get_product", {
      catalog: {
        id: productId,
        ...(selected.length ? { selected } : {}),
        ...(where ? { context: { address_country: where } } : {}),
      },
    })
    const product = toProduct(raw)
    if (!product) throw new Error("Shop has no buyable offer for that product.")
    return product
  }

  /**
   * Bot-facing: prepare a checkout at one store. It creates no order: the
   * user reviews and pays on Shop.
   */
  async shopCreateCheckout(input: {
    shop: string
    store: string
    items: { variantId: string; quantity: number }[]
    country?: string
  }): Promise<ShopCheckout> {
    const where = input.country ?? this.shopCountry
    const raw = await this.shopCall("create_checkout", {
      shop: input.shop,
      checkout: {
        line_items: input.items.map((i) => ({
          item: { id: i.variantId },
          quantity: i.quantity,
        })),
        ...(where ? { context: { address_country: where } } : {}),
      },
      meta: { "idempotency-key": crypto.randomUUID() },
    })
    const checkout = toCheckout(raw, input.shop, input.store)
    if (!checkout) throw new Error("Shop did not return a checkout.")
    this.saveCheckout(checkout)
    return checkout
  }

  /** Bot-facing: a checkout as Shop has it now (paid, still open, gone). */
  async shopCheckoutStatus(
    shop: string,
    id: string,
    store = ""
  ): Promise<ShopCheckout> {
    const cached = this.cachedCheckout(id)
    // A paid or canceled checkout does not change again.
    if (
      cached &&
      (cached.checkout.status === "completed" ||
        cached.checkout.status === "canceled" ||
        Date.now() - cached.checkedAt < CHECKOUT_RECHECK_MS)
    ) {
      return cached.checkout
    }
    const raw = await this.shopCall("get_checkout", { shop, id })
    const checkout = toCheckout(
      raw,
      shop,
      store || cached?.checkout.store || ""
    )
    if (!checkout) throw new Error("Shop did not return that checkout.")
    this.saveCheckout(checkout)
    return checkout
  }

  private cachedCheckout(id: string) {
    const row = this.sql<{ data: string; checked_at: number }>`
      SELECT data, checked_at FROM shop_checkouts WHERE id = ${id}`[0]
    return row
      ? {
          checkout: JSON.parse(row.data) as ShopCheckout,
          checkedAt: row.checked_at,
        }
      : null
  }

  private saveCheckout(checkout: ShopCheckout) {
    this.sql`INSERT OR REPLACE INTO shop_checkouts (id, data, checked_at)
      VALUES (${checkout.id}, ${JSON.stringify(checkout)}, ${Date.now()})`
  }

  /** The next page of a search card, fetched by the card itself. */
  @callable()
  async moreShopResults(query: ShopQuery, cursor: string) {
    return this.shopSearch(query, SHOP_PAGE_SIZE, cursor)
  }

  /** The product panel: details, and the variant for the chosen options. */
  @callable()
  async viewProduct(
    productId: string,
    selected: { name: string; label: string }[],
    country?: string
  ) {
    return this.shopProduct(productId, selected, country)
  }

  /** A checkout card asking whether its order went through. */
  @callable()
  async refreshCheckout(shop: string, id: string, store: string) {
    return this.shopCheckoutStatus(shop, id, store)
  }

  /** Where the user opens Coworkers, so bots can hand out full app links. */
  async appOrigin(): Promise<string | null> {
    return this.origin ?? null
  }

  /** Deliver a message from one bot to another, matched by name or id. */
  async relayMessage(
    fromBotId: string,
    to: string,
    text: string,
    delivery: { key?: string; hops?: number; files?: BotAttachment[] } = {}
  ): Promise<Delivery & { files?: string[] }> {
    const found = this.recipient(fromBotId, to)
    if ("error" in found) return { delivered: false, ...found }
    const { from, target } = found
    const bot = await this.bot(target.id)
    const saved = await bot.receiveBotMessage(
      { kind: "bot", name: from.name, avatar: from.avatar },
      text,
      delivery
    )
    return {
      delivered: true,
      to: target.name,
      botId: target.id,
      ...(saved.length ? { files: saved } : {}),
    }
  }

  /** The sender and the bot it named (by link, id or name), for bot-to-bot calls. */
  private recipient(
    fromBotId: string,
    to: string
  ):
    | { from: BotSummary; target: BotSummary }
    | { code: FailureCode; error: string } {
    const from = this.state.bots.find((b) => b.id === fromBotId)
    if (!from) return { code: "not_found", error: "Unknown sender" }
    const found = this.target(to, fromBotId)
    if ("error" in found) return found
    if (found.target.id === fromBotId) {
      return { code: "invalid", error: "A bot cannot message itself" }
    }
    return { from, target: found.target }
  }

  /** The bot `to` names (link, id or name), if it can take work now. */
  private target(
    to: string,
    exceptId?: string
  ): { target: BotSummary } | { code: FailureCode; error: string } {
    const needle = (botIdFromLink(to) ?? to.trim().replace(/^@/, ""))
      .trim()
      .toLowerCase()
    const target = this.state.bots.find(
      (b) => b.id === needle || b.name.toLowerCase() === needle
    )
    if (!target) {
      const names = this.state.bots
        .filter((b) => b.id !== exceptId)
        .map((b) => `${b.name} (${b.id})`)
      return {
        code: "not_found",
        error: `No bot named "${to}". Available: ${names.join(", ") || "none"}`,
      }
    }
    if (target.paused) {
      return {
        code: "paused",
        error: `${target.name} is paused. Do the work yourself, or ask the user to resume it.`,
      }
    }
    return { target }
  }

  // ── Outside agents (MCP clients) ────────────────────────────────────

  async messageFromClient(
    client: ClientRef,
    to: string,
    text: string,
    key: string
  ): Promise<Delivery> {
    const found = this.target(to)
    if ("error" in found) return { delivered: false, ...found }
    const { target } = found
    const bot = await this.bot(target.id)
    await bot.receiveAgentMessage(client.label, text, key)
    return { delivered: true, to: target.name, botId: target.id }
  }

  async delegateFromClient(
    client: ClientRef,
    to: string,
    task: string,
    taskId: string
  ): Promise<Delivery> {
    const found = this.target(to)
    if ("error" in found) return { delivered: false, ...found }
    const { target } = found
    // A retry with the same request id gets the task it already started.
    const existing = this.sql<{ bot_id: string; bot_name: string }>`
      SELECT bot_id, bot_name FROM client_tasks
      WHERE id = ${taskId} AND client_id = ${client.clientId}`[0]
    if (existing) {
      return { delivered: true, to: existing.bot_name, botId: existing.bot_id }
    }
    this.sql`INSERT INTO client_tasks
      (id, client_id, bot_id, bot_name, task, status, created_at)
      VALUES (${taskId}, ${client.clientId}, ${target.id}, ${target.name},
              ${clip(task, 4_000)}, 'open', ${Date.now()})`
    const bot = await this.bot(target.id)
    await bot.receiveTask(
      { kind: "agent", name: client.label },
      delegationPrompt(client.label, task, "agent"),
      {
        task: {
          id: taskId,
          replyTo: { kind: "client", clientId: client.clientId },
        },
        key: `client-task:${taskId}`,
        hops: 1,
        // Not background: approvals it needs reach the user as Needs-you
        // cards instead of the work being blocked.
        background: false,
      }
    )
    return { delivered: true, to: target.name, botId: target.id }
  }

  async clientTask(
    clientId: string,
    taskId: string
  ): Promise<ClientTask | null> {
    const row = this.sql<{
      id: string
      bot_id: string
      bot_name: string
      status: ClientTask["status"]
      result: string | null
      error: string | null
      created_at: number
      finished_at: number | null
    }>`SELECT * FROM client_tasks WHERE id = ${taskId} AND client_id = ${clientId}`[0]
    if (!row) return null
    return {
      id: row.id,
      botId: row.bot_id,
      botName: row.bot_name,
      status: row.status,
      result: row.result,
      error: row.error,
      createdAt: row.created_at,
      finishedAt: row.finished_at,
    }
  }

  /** A bot hands another a task; the result comes back through `completeTask`. */
  async delegateTask(
    fromBotId: string,
    to: string,
    task: string,
    delivery: {
      taskId: string
      key: string
      hops: number
      background: boolean
      files?: BotAttachment[]
    }
  ): Promise<Delivery> {
    const found = this.recipient(fromBotId, to)
    if ("error" in found) return { delivered: false, ...found }
    const { from, target } = found
    const bot = await this.bot(target.id)
    await bot.receiveTask(
      { kind: "bot", name: from.name, avatar: from.avatar },
      delegationPrompt(from.name, task),
      {
        task: {
          id: delivery.taskId,
          replyTo: { kind: "bot", botId: fromBotId },
        },
        key: delivery.key,
        hops: delivery.hops,
        background: delivery.background,
        ...(delivery.files ? { files: delivery.files } : {}),
      }
    )
    return { delivered: true, to: target.name, botId: target.id }
  }

  /** Durable Object RPC: stop a task a bot or a pipeline handed out. */
  async cancelTask(botId: string, taskId: string) {
    if (!this.state.bots.some((b) => b.id === botId)) return
    try {
      const bot = await this.bot(botId)
      await bot.cancelTask(taskId)
    } catch (err) {
      console.error(`Stopping task ${taskId} on ${botId} failed`, err)
    }
  }

  /** A bot finished a task: send the result to whoever handed it out. */
  async completeTask(botId: string, task: BotTask, outcome: TaskOutcome) {
    const { replyTo } = task
    if (replyTo.kind === "pipeline") {
      await this.finishBotStep(replyTo.runId, replyTo.step, botId, outcome)
      return
    }
    if (replyTo.kind === "client") {
      // Waits here for the agent's task_status.
      this.sql`UPDATE client_tasks SET status = ${outcome.status},
        result = ${clip(outcome.result, MAX_CLIENT_RESULT_CHARS)},
        error = ${outcome.error ?? null}, finished_at = ${Date.now()}
        WHERE id = ${task.id} AND client_id = ${replyTo.clientId}`
      return
    }
    if (!this.state.bots.some((b) => b.id === replyTo.botId)) return
    const from = this.state.bots.find((b) => b.id === botId)
    const sender = await this.bot(replyTo.botId)
    await sender.receiveTaskResult(
      {
        kind: "bot",
        name: from?.name ?? "A deleted bot",
        ...(from ? { avatar: from.avatar } : {}),
      },
      task.id,
      outcome
    )
  }

  // ── Pipelines ───────────────────────────────────────────────────────

  private get pipelines() {
    return this.state.pipelines ?? []
  }

  /** Recent runs of every pipeline, newest first, outputs clipped. */
  private get runs(): PipelineRun[] {
    return this.sql<{ data: string }>`SELECT data FROM pipeline_runs
      ORDER BY started_at DESC`.map((r) => JSON.parse(r.data) as PipelineRun)
  }

  private saveRun(run: PipelineRun) {
    this.sql`INSERT INTO pipeline_runs (id, pipeline_id, started_at, data)
      VALUES (${run.id}, ${run.pipelineId}, ${run.startedAt},
              ${JSON.stringify(run)})
      ON CONFLICT (id) DO UPDATE SET data = excluded.data`
  }

  /** What state carries: each pipeline's latest run and any still going. */
  private liveRuns(): PipelineRun[] {
    const seen = new Set<string>()
    const live: PipelineRun[] = []
    for (const run of this.runs) {
      const going = run.status === "running" || run.status === "waiting"
      if (!going && seen.has(run.pipelineId)) continue
      seen.add(run.pipelineId)
      live.push({
        ...run,
        steps: run.steps.map(({ output: _output, ...step }) => step),
      })
    }
    return live
  }

  /** Mirror the runs into state, only when what the browser sees changed. */
  private publishRuns() {
    const pipelineRuns = this.liveRuns()
    if (
      JSON.stringify(pipelineRuns) !==
      JSON.stringify(this.state.pipelineRuns ?? [])
    ) {
      this.setState({ ...this.state, pipelineRuns })
    }
  }

  /** Every recent run of one pipeline, newest first, for its run history. */
  @callable()
  pipelineRunHistory(pipelineId: string): PipelineRun[] {
    return this.runs.filter((r) => r.pipelineId === pipelineId)
  }

  @callable()
  async savePipeline(
    input: PipelineDraft & { id?: string }
  ): Promise<Pipeline> {
    const draft = validatePipeline(
      input,
      new Set(this.state.bots.map((b) => b.id))
    )
    const now = Date.now()
    const existing = input.id
      ? this.pipelines.find((p) => p.id === input.id)
      : undefined
    if (!existing && this.pipelines.length >= MAX_PIPELINES) {
      throw new Error(`You can have at most ${MAX_PIPELINES} pipelines.`)
    }
    const pipeline: Pipeline = existing
      ? { ...existing, ...draft, updatedAt: now }
      : {
          id: crypto.randomUUID().slice(0, 8),
          ...draft,
          createdAt: now,
          updatedAt: now,
        }
    this.setState({
      ...this.state,
      pipelines: existing
        ? this.pipelines.map((p) => (p.id === pipeline.id ? pipeline : p))
        : [pipeline, ...this.pipelines],
    })
    await this.cancelPipelineSchedule(pipeline.id)
    if (pipeline.cron) {
      await this.schedule(pipeline.cron, "runScheduledPipeline", {
        id: pipeline.id,
      })
    }
    return pipeline
  }

  @callable()
  async deletePipeline(pipelineId: string) {
    await this.cancelPipelineSchedule(pipelineId)
    const gone = this.runs.filter((r) => r.pipelineId === pipelineId)
    for (const run of gone) {
      this.dropRunData(run.id)
      this.closePipelineCards(run.id)
    }
    this.sql`DELETE FROM pipeline_runs WHERE pipeline_id = ${pipelineId}`
    this.setState({
      ...this.state,
      pipelines: this.pipelines.filter((p) => p.id !== pipelineId),
      pipelineRuns: this.liveRuns(),
    })
  }

  @callable()
  async runPipeline(pipelineId: string, input = ""): Promise<PipelineRun> {
    const pipeline = this.pipelines.find((p) => p.id === pipelineId)
    if (!pipeline) throw new Error("No such pipeline.")
    return this.startRun(pipeline, "manual", input)
  }

  /** The user's answer to an approval step. */
  @callable()
  async answerPipelineStep(runId: string, approved: boolean) {
    const run = this.runs.find((r) => r.id === runId)
    const index = run?.steps.findIndex((s) => s.status === "waiting") ?? -1
    if (!run || run.status !== "waiting" || index === -1) {
      throw new Error("That step was already answered.")
    }
    this.closePipelineCards(runId)
    if (!approved) {
      this.patchStep(runId, index, {
        status: "failed",
        error: "You turned it down.",
        finishedAt: Date.now(),
      })
      await this.finishRun(runId, "stopped")
      return
    }
    this.patchStep(runId, index, { status: "done", finishedAt: Date.now() })
    this.patchRun(runId, { status: "running" })
    await this.advanceRun(runId)
  }

  /** Stop a run, and the bot working on its current step. */
  @callable()
  async stopPipelineRun(runId: string) {
    const run = this.runs.find((r) => r.id === runId)
    if (!run || (run.status !== "running" && run.status !== "waiting")) return
    const index = run.steps.findIndex(
      (s) => s.status === "running" || s.status === "waiting"
    )
    if (index !== -1) {
      this.patchStep(runId, index, {
        status: "failed",
        error: "Stopped.",
        finishedAt: Date.now(),
      })
    }
    await this.finishRun(runId, "stopped")
    const step = index === -1 ? undefined : run.plan[index]
    if (step?.kind === "bot" && run.steps[index].status === "running") {
      await this.cancelTask(step.botId, `${runId}:${index}`)
    }
  }

  /** A step's full result; state only carries the start of it. */
  @callable()
  pipelineOutput(runId: string, step: number): string | null {
    return (
      this.sql<{ output: string }>`SELECT output FROM pipeline_outputs
        WHERE run_id = ${runId} AND step = ${step}`[0]?.output ?? null
    )
  }

  /** Schedule callback. */
  async runScheduledPipeline(payload: { id: string }) {
    const pipeline = this.pipelines.find((p) => p.id === payload.id)
    if (!pipeline?.cron) return
    // Two runs of one pipeline at once would do the same work twice.
    const busy = this.runs.some(
      (r) =>
        r.pipelineId === pipeline.id &&
        (r.status === "running" || r.status === "waiting")
    )
    if (busy) return
    await this.startRun(pipeline, "schedule", "")
  }

  private async cancelPipelineSchedule(pipelineId: string) {
    const matches = this.getSchedules<{ id: string }>().filter(
      (s) =>
        s.callback === "runScheduledPipeline" && s.payload.id === pipelineId
    )
    for (const match of matches) await this.cancelSchedule(match.id)
  }

  private async startRun(
    pipeline: Pipeline,
    trigger: PipelineRun["trigger"],
    input: string
  ): Promise<PipelineRun> {
    const run: PipelineRun = {
      id: crypto.randomUUID().slice(0, 8),
      pipelineId: pipeline.id,
      name: pipeline.name,
      status: "running",
      trigger,
      input: input.trim().slice(0, MAX_PIPELINE_INPUT_CHARS),
      plan: pipeline.steps,
      steps: pipeline.steps.map(() => ({ status: "pending" })),
      startedAt: Date.now(),
      finishedAt: null,
    }
    this.saveRun(run)
    for (const old of this.runs.slice(MAX_PIPELINE_RUNS)) {
      this.dropRunData(old.id)
      this.sql`DELETE FROM pipeline_runs WHERE id = ${old.id}`
    }
    this.publishRuns()
    await this.advanceRun(run.id)
    return this.runs.find((r) => r.id === run.id) ?? run
  }

  /** Start the run's next pending step, or finish the run. */
  private async advanceRun(runId: string) {
    const run = this.runs.find((r) => r.id === runId)
    if (!run || run.status !== "running") return
    const index = run.steps.findIndex((s) => s.status === "pending")
    if (index === -1) {
      await this.finishRun(runId, "done")
      return
    }
    const step = run.plan[index]
    if (step.kind === "approval") {
      this.patchStep(runId, index, { status: "waiting", startedAt: Date.now() })
      this.patchRun(runId, { status: "waiting" })
      this.postPipelineCard(run, index)
      await this.push({
        title: `Pipeline · ${run.name}`,
        body: step.note
          ? `Needs your OK: ${clip(step.note, 140)}`
          : `Step ${index + 1} needs your OK to continue`,
        tag: `pipeline-${run.pipelineId}`,
        url: `/pipelines/${run.pipelineId}`,
      })
      return
    }

    const bot = this.state.bots.find((b) => b.id === step.botId)
    if (!bot) {
      await this.failStep(runId, index, "Its bot was deleted.")
      return
    }
    if (bot.paused) {
      await this.failStep(runId, index, `${bot.name} is paused.`)
      return
    }
    this.patchStep(runId, index, {
      status: "running",
      botName: bot.name,
      startedAt: Date.now(),
    })
    const previous = this.previousResult(run, index)
    try {
      const target = await this.bot(bot.id)
      await target.receiveTask(
        { kind: "pipeline", name: run.name },
        pipelineStepPrompt({
          pipeline: run.name,
          step: index,
          steps: run.plan.length,
          instructions: step.instructions,
          from: previous.from,
          input: previous.text,
          next: this.nextRecipient(run.plan, index),
        }),
        {
          task: {
            id: `${run.id}:${index}`,
            replyTo: { kind: "pipeline", runId: run.id, step: index },
          },
          key: `pipeline:${run.id}:${index}`,
          hops: 1,
          // Nobody is watching a scheduled run: no approvals, cheaper model.
          background: run.trigger === "schedule",
          ...(previous.files.length ? { files: previous.files } : {}),
        }
      )
    } catch (err) {
      console.error(`Pipeline ${run.id} step ${index} did not start`, err)
      await this.failStep(runId, index, "The bot could not be reached.")
    }
  }

  /** A bot step reported back. */
  private async finishBotStep(
    runId: string,
    index: number,
    botId: string,
    outcome: TaskOutcome
  ) {
    const run = this.runs.find((r) => r.id === runId)
    const step = run?.plan[index]
    // Stopped runs, and re-delivered results, are ignored.
    if (
      !run ||
      run.status !== "running" ||
      run.steps[index]?.status !== "running" ||
      step?.kind !== "bot" ||
      step.botId !== botId
    ) {
      return
    }
    this.sql`INSERT OR REPLACE INTO pipeline_outputs (run_id, step, output)
      VALUES (${runId}, ${index}, ${outcome.result})`
    const passed: string[] = []
    const notes: string[] = []
    for (const file of outcome.files ?? []) {
      if (file.bytes.byteLength > MAX_STORED_FILE_BYTES) {
        notes.push(`${file.name} was too big to pass on.`)
        continue
      }
      // The tagged `sql` helper takes no blobs.
      this.ctx.storage.sql.exec(
        "INSERT INTO pipeline_files (run_id, step, name, bytes) VALUES (?, ?, ?, ?)",
        runId,
        index,
        file.name,
        file.bytes.slice().buffer
      )
      passed.push(file.name)
    }
    if (outcome.status !== "done") {
      this.patchStep(runId, index, {
        output: clip(outcome.result, MAX_STEP_OUTPUT_IN_STATE),
      })
      await this.failStep(
        runId,
        index,
        outcome.error ??
          (outcome.status === "stopped" ? "It was stopped." : "It failed.")
      )
      return
    }
    const error = [outcome.error, ...notes].filter(Boolean).join(" ")
    this.patchStep(runId, index, {
      status: "done",
      output: clip(outcome.result, MAX_STEP_OUTPUT_IN_STATE),
      ...(passed.length ? { files: passed } : {}),
      ...(error ? { error } : {}),
      finishedAt: Date.now(),
    })
    await this.advanceRun(runId)
  }

  private async failStep(runId: string, index: number, error: string) {
    this.patchStep(runId, index, {
      status: "failed",
      error,
      finishedAt: Date.now(),
    })
    await this.finishRun(runId, "failed")
  }

  private async finishRun(
    runId: string,
    status: "done" | "failed" | "stopped"
  ) {
    const run = this.runs.find((r) => r.id === runId)
    if (!run) return
    this.patchRun(runId, {
      status,
      finishedAt: Date.now(),
      steps: run.steps.map((s) =>
        s.status === "pending" ? { ...s, status: "skipped" } : s
      ),
    })
    // Outputs stay for the run history; files were only for the next step.
    this.sql`DELETE FROM pipeline_files WHERE run_id = ${runId}`
    this.closePipelineCards(runId)
    if (status === "stopped") return
    const failed = run.steps.findIndex((s) => s.status === "failed")
    const last = run.steps.findLast((s) => s.output)
    await this.push({
      title: `Pipeline · ${run.name}`,
      body:
        status === "done"
          ? clip(last?.output?.replace(/\s+/g, " ").trim() || "Finished.", 160)
          : `Step ${failed + 1} failed: ${clip(run.steps[failed]?.error ?? "", 140)}`,
      tag: `pipeline-${run.pipelineId}`,
      url: `/pipelines/${run.pipelineId}`,
    })
  }

  /**
   * Put an approval step on the Desk, under the bot whose work it checks
   * (the one before it, else the run's first bot).
   */
  private postPipelineCard(run: PipelineRun, index: number) {
    const step = run.plan[index]
    if (step.kind !== "approval") return
    const exists = (id: string) => this.state.bots.some((b) => b.id === id)
    const before = run.plan
      .slice(0, index)
      .findLast((s) => s.kind === "bot" && exists(s.botId))
    const any = run.plan.find((s) => s.kind === "bot" && exists(s.botId))
    const owner = before ?? any
    if (owner?.kind !== "bot") return
    const previous = this.previousResult(run, index)
    this.insertCard(
      owner.botId,
      pipelineApprovalCard({
        pipelineId: run.pipelineId,
        runId: run.id,
        step: index,
        steps: run.plan.length,
        name: run.name,
        ...(step.note ? { note: step.note } : {}),
        ...(previous.from !== "the user" ? { previous: previous.text } : {}),
        at: Date.now(),
      })
    )
    this.refreshDesk()
  }

  /** The run's approval cards are answered, wherever that happened. */
  private closePipelineCards(runId: string) {
    const ids = this.sql<{ id: string }>`SELECT id FROM desk_cards
      WHERE status = 'open' AND id LIKE ${`%:pipeline:${runId}:%`}`.map(
      (r) => r.id
    )
    if (!ids.length) return
    this.setCardStatus(ids, "acted")
    this.refreshDesk()
  }

  /** What a step starts from: the latest finished bot step, or the user's input. */
  private previousResult(run: PipelineRun, index: number) {
    for (let i = index - 1; i >= 0; i--) {
      if (run.plan[i].kind !== "bot" || run.steps[i].status !== "done") {
        continue
      }
      const files = this.sql<{ name: string; bytes: ArrayBuffer }>`
        SELECT name, bytes FROM pipeline_files
        WHERE run_id = ${run.id} AND step = ${i}`.map((f): BotAttachment => ({
        name: f.name,
        bytes: new Uint8Array(f.bytes),
      }))
      return {
        from: `${run.steps[i].botName ?? "the previous bot"} (step ${i + 1})`,
        text: this.pipelineOutput(run.id, i) ?? "",
        files,
      }
    }
    return { from: "the user", text: run.input, files: [] }
  }

  /** Who sees a step's result next: the next bot, or the user. */
  private nextRecipient(plan: PipelineStep[], index: number) {
    for (const step of plan.slice(index + 1)) {
      if (step.kind === "approval") return "the user, for approval"
      const bot = this.state.bots.find((b) => b.id === step.botId)
      if (bot) return `the ${bot.name} bot`
    }
    return "the user"
  }

  private patchRun(runId: string, patch: Partial<PipelineRun>) {
    const run = this.runs.find((r) => r.id === runId)
    if (!run) return
    this.saveRun({ ...run, ...patch })
    this.publishRuns()
  }

  private patchStep(
    runId: string,
    index: number,
    patch: Partial<PipelineRunStep>
  ) {
    const run = this.runs.find((r) => r.id === runId)
    if (!run) return
    this.patchRun(runId, {
      steps: run.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    })
  }

  private dropRunData(runId: string) {
    this.sql`DELETE FROM pipeline_outputs WHERE run_id = ${runId}`
    this.sql`DELETE FROM pipeline_files WHERE run_id = ${runId}`
  }
}

/** Sorts a failed app call: an expired sign-in, a server that is down, or the tool itself. */
function classifyAppFailure(message: string): "auth" | "unreachable" | "tool" {
  if (
    /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid[_ ]token|token (has )?expired/i.test(
      message
    )
  ) {
    return "auth"
  }
  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network|timed? ?out|\b(502|503|504)\b|not connected/i.test(
      message
    )
  ) {
    return "unreachable"
  }
  return "tool"
}
