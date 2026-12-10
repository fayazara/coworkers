# Pi harness — running bots on Pi Durable instead of Think

Status: **built** (Dec 2026) on `agents@0.35.1` + Pi `~1.8.0`, as a full
rewrite (no engine interface, no migration of old threads). The rest of this
doc is the original brainstorm; where it was wrong, "As built" below wins.

## As built

- `BotAgent extends Agent` and installs `PiHarness` with
  `this.lifecycle.use(this.harness)`. Lifecycle works on a plain `Agent`.
- **Approvals do have a Pi route** (5.1 was wrong). A `ToolTask` `beforeTool`
  hook (`src/agents/pi/permissions.ts`) decides every top-level call: allow,
  block (the reason goes back to the model as the call's error), or ask. An
  ask returns `{ sleep: { signals: [ApprovalSignal], until } }`: the call
  parks durably, holding no invocation, survives eviction, and the same turn
  continues when the user answers (`harness.signal(taskId, ApprovalSignal,
  "answer", …)`) or 24 h pass. Draft edits come back as
  `{ arguments }`. The verdict is memoized per task (`api.memo`), so loop
  guard counts and reviewer calls do not rerun on wake.
- **Auto mode** is a fourth rule policy, `auto`, after Claude Code's
  permission auto mode (`src/agents/pi/auto-mode.ts`). A separate reviewer
  model sees the user's own inputs, untrusted inputs labelled as such, and
  the bot's tool calls, but never tool results (prompt-injection guard). It
  answers allow or block with a reason; no answer is a block. With a person
  in the chat a block becomes a card carrying the reviewer's reason; in the
  background a block is final, and after three in a row the run is told to
  stop and report. `apps` defaults to `auto`.
- **Entry metadata works** (5.2): inputs are entries of kind `app.input`
  whose `data` carries the UI id, text, `MessageMeta` and source. Bot-written
  messages are `app.notice` entries. Only durations and pruning live in side
  tables (`message_meta`, `hidden_messages`); cards live in `approvals`.
- **The registry can change at runtime** (5.4 was wrong): the `apps` and
  `agents.skills` extensions are replaced before each turn. The core tool
  list is fixed.
- **Per-step control exists** (5.5): `GenerationTask` `beforeRequest` /
  `afterResponse` hooks shape tool results, add send times and pacing nudges,
  and cut tools on a stop.
- The client is `useBotThread` (`src/lib/use-bot-thread.ts`) on the Agent
  WebSocket; the server projects the transcript (`src/agents/pi/transcript.ts`,
  `thread.ts`) and broadcasts `bot-thread` frames.
- Model fallback is manual: Pi stores only provider + id, so on a
  `model_error` failure the bot switches model and continues the run.
- `operationId`s are sanitized (non-empty, no lone surrogates, no NUL), as
  Pi 1.8 requires.

Today every bot is a `BotAgent extends Think` (`src/agents/bot-agent.ts`,
~7.5k lines). The suggestion is to run the agent loop on **Pi** through the
Agents SDK's `PiHarness` (`agents/harness/pi`, built with Earendil) instead.
This doc lists what we use from Think, where Pi fits and where it doesn't, and
a staged plan that never leaves us without a working product.

## 1. Is the premise right?

Worth settling first, because it changes how urgent this is.

| Signal | What we found (2026-11-30) |
| --- | --- |
| Think releases | `@cloudflare/think` 0.22.0 (Oct 27), 0.23.0 (Oct 29), **0.24.0 (Nov 20)**. Still shipping often. We're on 0.21.0. |
| Think status | Still marked experimental / preview in the docs. |
| PiHarness status | **Beta.** Pi Durable is "new, experimental", "the PiHarness API will likely change." |
| Version pinning | Each `agents` release supports one Pi minor (`agents@0.34.1` → pi `~1.6.1`; pi is already at 1.7.0). We're on `agents@0.30.0`. |
| One-way migrations | Pi 1.4 changed session storage to a schema older versions can't read. Rolling back past such a release isn't possible. |

So Think doesn't look abandoned on npm. The real reasons to move are
direction (Cloudflare calls PiHarness its "first step toward first-class
support for third-party agent harnesses") and what Pi gives us: the inbox,
durable resume, compaction. **Action:** ask the Agents team directly whether
Think is headed for maintenance mode, and when, before we commit to a date.

## 2. Goals

1. A bot runs its loop on Pi with the same tools, rules, approvals, routines,
   computer, browser, apps and surfaces it has today.
2. No regressions users can see. The thread, Desk, draft cards and approval
   cards look and behave the same.
3. Ship in stages. Think and Pi run side by side behind a per-bot switch until
   Pi matches Think.
4. Keep the loop behind an interface we own, so the next harness change costs
   one adapter, not another rewrite. (Also a good story for content: "same
   agent, two harnesses.")

## Non-goals (v1)

- Pi's own coding-agent tools, `ExecutionEnv` or TUI. We keep
  `@cloudflare/computer` and our tools.
- Pi sub-agents. Bot-to-bot delegation already goes through the `UserHub`.
- Multiple Pi sessions per bot. One bot has one conversation (Pi session `"1"`).

## 3. What we use from Think today

This is what the migration has to replace. Line numbers refer to `bot-agent.ts`.

| Area | Think API we use | Pi equivalent | Gap |
| --- | --- | --- | --- |
| Loop config | `maxSteps`, `getModel()`, `getTools()` | Harness options, registry extension, `ToolRegistration` | Small |
| Per-turn setup | `beforeTurn` → system prompt, peer bots, app catalog, shared memory (1433) | Registry extension and/or a context message added to each submission | Medium |
| Per-step rewrite | `beforeStep`: `shapeToolResults`, pacing nudges, `toolChoice: "none"` stop (4771) | Unknown. Possibly a steer into the inbox. | **Spike** |
| Tool gate | `beforeToolCall`: loop guard, rules (`decide`), first-look block, draft edits (4835) | Our own middleware around each tool's `execute` | Small |
| Tool log | `afterToolCall` → `activity` table (4885) | Same middleware | Small |
| **Approvals** | `needsApproval` on ≥5 tools, `approval-requested` parts, draft cards, Desk sync through a patch of Think's private `_applyToolApproval` (976) | **None.** Pi Durable has no approval or permission step. | **Large** |
| Interrupted calls | `repairInterruptedToolPart` (4806) | `replay: "safe"` per tool. Unsafe tools get an "interrupted" result. | Small, if we can change the wording |
| Turn end | `onChatResponse`: tasks, routines, delegations, status, notifications (4930); `onChatError` | Harness events / `session.events()`, plus whatever comes back from `wait()` | Medium |
| Start a turn | `runTurn({ mode: "submit", idempotencyKey, input })` (3 places), `addMessages` (seeding) | `harness.submit(…, { requestId, whenBusy })`. Pi's inbox dedupes by request id. | Small. Better than today. |
| Transcript | `this.messages` as `UIMessage[]` (~30 reads), `MessageMeta` on each message | Pi `ConversationTranscript` entries | **Large**: metadata and 16 files typed on `UIMessage` |
| History tools | `session.search` (FTS), `getHistory`, `deleteMessages` | `session.entries()`. No search. Sessions can't be deleted. | Medium |
| Context blocks | `configureContext` (soul, `memory` at 2k tokens), `get/replaceContextBlock`, `refreshSystemPrompt` | Ours: a memory table rendered into the system prompt | Medium |
| Compaction | `pruneMessages` schedule plus Think's context handling | Pi compacts on its own and leaves `pi.compaction` entries | Win |
| Skills | `getSkills()` with Think's `skills` type | Our own loader that puts skills in the system prompt | Small |
| Schedules | `getScheduledTasks`, `getDefaultTimezone` | Keep the Agent's `schedule()`. A routine turns into a `submit`. | Small, but see alarm risk below |
| Browser | `createBrowserRuntime` from `@cloudflare/think/tools/browser` | Needs a home that isn't Think, or a check that it imports on its own | Small |
| Computer tools | `createAITools` (`@cloudflare/computer/tools/ai-sdk`) | `createPiTools` (`@cloudflare/computer/tools/pi-ai`) | Small |
| Client | `useAgentChat` from `@cloudflare/think/react` | Nothing ready-made. The example writes its own socket protocol, mirror and outbox. | **Large** |

These come from `Agent`, not Think, so they don't change: `setState`/state
broadcast, `@callable`, `schedule`/`scheduleEvery`, `onEmail`, `sql`,
connections, and `Workspace` from `@cloudflare/computer`.

Most of the work is in three places: **approvals**, **the transcript and
client**, and **per-step control**. The rest is plumbing.

## 4. Shape of the change

### Option A: swap Think for Pi in place
Rewrite `BotAgent` against Pi in one go. Quickest if it works, but every bot
moves at once, with one-way storage changes and no fallback. **No.**

### Option B (recommended): an engine interface first, then a Pi adapter
1. Pull the loop out behind an `Engine` interface inside Coworkers, still on
   Think, with no change in behavior.
2. Write `PiEngine` against the same interface.
3. Choose the engine per bot (`BotState.engine: "think" | "pi"`), shown as
   "Engine: Pi (beta)" in bot settings.

### Option C: stay on Think and spike Pi beside it
Upgrade Think to 0.24, then build a separate demo bot class on Pi for content.
Cheapest, but it doesn't move the product.

Sketch of the interface (illustrative, not final):

```
Engine
  submit(input: UserInput, opts: { requestId, meta, whenBusy: "queue" | "steer" })
  abort()
  transcript(): ThreadView              // projected to the shape the UI already uses
  page(beforeId): ThreadView
  search(query): Hit[]
  forget(ids)
  on("turn-end" | "status" | "tool-call" | "tool-result", …)

Bot-owned, the same on both engines:
  tools + ToolMiddleware (gate, edits, loop guard, activity log)
  PendingActions (approvals)
  Memory (table + render)
  SystemPrompt (soul + per-turn context)
```

## 5. Pi design decisions

### 5.1 Approvals: two-phase actions, owned by the bot
Pi has no approval primitive, and a tool that waits on a promise can't survive
an eviction. So a gated tool **doesn't run while the user decides**:

1. The model calls `send_email` (or another gated tool). The middleware sees
   `decide() === "ask"`, saves a `pending_actions` row (tool, input, draft
   fields, turn id), and returns right away:
   `"Waiting for the user's approval (action a_123). Don't repeat it."`
2. The turn ends normally. The bot shows the approval or draft card from
   `pending_actions` in the thread and on the Desk.
3. The user approves, maybe after editing the draft. The bot runs the action on
   the host with the edited input, then submits a follow-up into Pi's inbox:
   `[Approved a_123: email sent to …]` or `[Declined a_123]`.
4. A newer user message expires open cards with the same wording
   `repairInterruptedToolPart` uses today.

We already do this for script approvals (`scriptApprovals`, results arriving
as messages), so it reuses a pattern that works. It also removes the patch of
Think's private `_applyToolApproval`. **Cost:** the model continues in a new
turn instead of the same one. Prompt wording has to cover that.

### 5.2 Transcript: Pi owns it, the UI keeps `UIMessage`
- Pi stores the transcript. The server turns Pi entries into the
  `UIMessage`-shaped view that `thread.tsx`, `message-parts.ts`,
  `transcript-window.ts` and `surface/thread.ts` already render. One
  projection (`pi-view.ts`) means the 16 files that use `UIMessage` mostly
  stay as they are.
- **`MessageMeta`** (`origin`, `background`, `task`, `routine`, `hops`,
  `replyTo`, `surfaceAction`, `at`) goes in our own `message_meta` table keyed
  by Pi `requestId`/entry id, and gets joined in the projection. Spike: can
  Pi carry custom metadata on an entry itself?
- Pending approval cards and surfaces get merged into the view from our own
  tables, as they are now.

### 5.3 Client: our own `useBotThread` hook
Replace `useAgentChat` with a hook on the bot's existing Agent WebSocket that:
- receives a watch snapshot (the newest ~50–100 entries, already projected),
  then live batches;
- pages back with `entries` requests ("Load earlier");
- sends through an outbox tagged with an `operationId` and resends after a
  reconnect (Pi dedupes);
- exposes `send`, `steer`, `stop`, `approve(actionId, edits)`.

This follows `examples/next/harnesses/pi` (`sockets.ts`, `mirror.ts`,
`outbox.ts`). New behavior we get: **Steer**, meaning a message the user sends
mid-turn joins that turn instead of waiting in a queue.

### 5.4 Tools that change between turns
Pi fixes a session's tools when the session is created. We change them per
turn: app tools from the hub, rules, first look. Approach:
- Keep a **fixed tool list**. App tools already go through the
  `app_tools_search` and `app_tool_call` dispatcher, so the changing set stays
  behind one stable tool.
- Rules, first look and background mode are decided **when a tool is called**,
  in the middleware, not by hiding the tool.
- A deploy that adds a tool makes a new session (or uses whatever pi offers
  for this). Check how carry-over works.

### 5.5 Per-step control
- `shapeToolResults` moves to the source: each tool trims its own output
  before returning it.
- Pacing nudges (`TurnBudget`) go into Pi's inbox as a **steer**.
- The hard stop (`toolChoice: "none"`) becomes a steer that says to answer
  now, with `abort()` as the backstop. Spike: does Pi offer a before-step or
  model-request hook in its extension API?

### 5.6 System prompt, memory, skills
- Soul plus the memory block plus skills go in the system prompt through the
  registry extension. We stop needing `refreshSoulIfChanged`.
- Per-turn context (peer bots, app catalog, shared memory, time) is added to
  each submission as a hidden context block, because Pi places system-prompt
  changes by position.
- Memory moves to a `memory` table. `set_context` writes to it, keeping the
  2k-token cap from `memory.ts`.

### 5.7 Recovery
- `replay: "safe"` for `READ_ONLY_TOOLS` and read-only app tools. Everything
  else gets an "interrupted, check before repeating" result.
- `run_js` already replays from its own journal (`onInterrupt: "replay"`).
  Keep it unsafe at the Pi level, because its own journal handles replay.

### 5.8 Models
`agents/models/pi-ai` (`createAI({ binding: env.AI })`) for Workers AI and AI
Gateway. Map `src/lib/models.ts`, the account choice and `BotState.model` to
pi-ai model ids. Changing the model on a bot calls `session.setModel`.

## 6. Risks to spike before building (about 2–3 days)

1. **PiHarness inside an `Agent` subclass.** The example uses a plain
   `DurableObject` with `Lifecycle.install(this)`. We need `Agent` for state,
   `@callable`, schedules and email. Does `Lifecycle`'s alarm job get along
   with `Agent`'s alarm-based `schedule()`? This decides whether the plan
   works.
2. **Two-phase approvals** end to end: card, edit, run, follow-up submit, and
   the model continuing sensibly.
3. **Metadata on entries** and building `UIMessage` views from them.
4. **Bundle size.** Chord pulls in about 12 MB of `esbuild` that a Worker never
   uses. Check the size limit, especially for installer deploys.
5. **Dependency jump.** `agents` 0.30 → 0.34+ (MCP client/server 2.4, AI SDK
   peers). Upgrade on Think first, as its own PR.
6. **Known Pi limits.** A model stream over 15 minutes can be cut off.
   `abort()` waits for tools that ignore the signal, so every tool has to
   respect `abortSignal`, the container shell included. Side effects aren't
   guaranteed to happen exactly once.

## 7. Moving existing bots

- What carries over as is: `BotState` (rules, routines, skills, apps, model),
  the workspace files (same SQLite and `Workspace`), activity, surfaces,
  secrets.
- Conversation: **archive, don't convert.** The Think transcript stays read-only
  and shows as "Earlier conversation". The Pi session starts with memory and a
  short handover summary from the old thread. Leave the Think tables in place
  for at least two releases.
- Switching is per bot, one way, and only for idle bots, with no open approvals
  or running scripts.
- No new Durable Object class, so no `CLASS_HISTORY` entry in
  `installer/src/deploy/upload.ts`.
- Pin Pi exactly. Any Pi minor bump is its own PR, with a note because its
  storage can't be rolled back.

## 8. Phases

| Phase | What ships | Users see |
| --- | --- | --- |
| 0. Check and spike | Answer from the Agents team. Spikes 1–4. | Nothing |
| 1. Upgrade | `agents` and Think to latest, still on Think | Nothing |
| 2. Engine interface | `Engine` on Think. Tool middleware, `pending_actions`, memory table, message meta all moved out of Think hooks. | Nothing. Approvals stop depending on Think's private API. |
| 3. Pi engine (beta) | `PiEngine`, `pi-view.ts`, `useBotThread`, per-bot engine switch | "Engine: Pi (beta)" toggle, Steer button |
| 4. Parity | Go through the checklist below on demo bots and our own bots | Pi becomes the default for new bots |
| 5. Move and remove | Move existing bots, then drop `@cloudflare/think` | — |

## 9. Parity checklist

- [ ] Chat: send, stream, stop, reload mid-turn, load earlier, reply-to, reactions
- [ ] Approvals: tool approval, draft edit then send, decline, expiry on a new message, Desk card closes everywhere
- [ ] `ask_user` choices, `offer_next_steps`
- [ ] Rules: allow, ask, block; first look is read-only; background turns can't ask
- [ ] Routines, retries, quiet hours, push notifications
- [ ] Tasks between bots: delegate, results, cancel on stop, hop limit
- [ ] Computer: shell, `run_js` with replay and script approvals, Linux container, files
- [ ] Browser, teach mode, crawl polling
- [ ] Apps: build, serve, `codemode:apps` calls waiting for approval, app events
- [ ] Surfaces in the thread and pinned to the Desk
- [ ] Memory: `set_context`, shared memory, search, forget
- [ ] Email in and out, auto-reply detection
- [ ] Skills: installed and learned
- [ ] `/mcp` operations from outside agents
- [ ] Spend tracking, loop guard, turn budget
- [ ] Demo seeds (`demo-seed*.ts`) on Pi
- [ ] Compaction notice in the thread
- [ ] Eviction mid-tool: safe tools replay, unsafe ones report "interrupted"

## 10. Open questions

1. Is Think really heading for maintenance? Who owns PiHarness, and is it
   expected to leave beta?
2. Can pi-durable carry custom entry metadata, and does it offer a
   before-step or model-request hook?
3. Does `Lifecycle` work on an `Agent` subclass, or should `agents` ship an
   `Agent` + `PiHarness` base class (a Think-like opinionated class on Pi)?
   It's worth asking for. We could be the first big user.
4. With an approval step on Pi Durable's roadmap, would our two-phase design
   carry over to it?
5. Do we want Steer in the UI on day one?
