# First minute, one-tap cards, a chat that feels alive — plan

> Status: built (all six steps). Differences from the plan below: write-capable
> app tools ask (approval card) during the first look instead of being blocked,
> since many apps do not mark their tools read-only; the approval menu offers
> "Ask me each time" / "without asking" (rules are per class, so no
> per-recipient option); and "Mark as unread" is not in the message menu yet.

A new bot should prove itself before you type anything. Today it says
"What do you want me around for?" and waits. Grok Bot and Claude Duet
look at your mail and calendar first, say something true about you, and
offer real tasks to pick from. This plan gets Coworkers there with the
pieces it already has, and the UI it already uses.

Three parts, shipped in this order:

1. **First minute.** A new bot opens with a starter card, takes a
   read-only first look, tells you what it noticed, and offers tasks.
2. **One-tap cards.** Drafts you can edit and send in place, an approval
   mode on the card, and follow-up chips after an action.
3. **A chat that feels alive.** Reply to a message, react to it, and let
   reactions teach the bot.

## What exists today

- **Greeting.** `BotAgent.setup()` adds a static `GREETING` message.
  `turnContext()` tells a nameless bot to `set_name` once it has a job.
  Check-ins skip a bot with no job.
- **Choice card.** `ask_user` renders `ChoiceCard` with lettered options
  and a detail line per option (`src/lib/choices.ts`). This is the A–E
  "Where should I start?" card already.
- **Connect card.** `connect_app` renders `ConnectCard`. On success it
  already tells the model to describe what it can do and offer, with
  `ask_user`, a read-only look for work.
- **Read-only tools.** `READ_ONLY_TOOLS` plus `#readOnlyAppTools`
  (the hub's list of app tools that only read) decide what may run with
  nobody approving.
- **Shared memory.** `UserHub.sharedMemory()`, written by
  `remember_for_all_bots`, shown to every bot in `turnContext()`.
- **Approvals.** `ApprovalCard` shows "Approval needed", a preview from
  `previewOf()`, and approve / reject. Nothing on it is editable.
- **Live status.** `WorkGroup` shows a shimmering activity line;
  updates between tool calls are already their own bubbles (`toTurn`).
- **Heads.** `robot-heads` with per-state looks (`launch-splash.tsx`).

Gaps: the opening is static, the first look only happens if the model
thinks of it, drafts can't be edited, there is no lightweight "what next"
after an action, and messages have no reply or reactions.

---

## 1. First minute

### 1.1 Starter card instead of a question

`setup()` keeps the instant greeting (no model call on create), but the
message ends with a **starter card**, a new message part rendered by the
client. No model turn runs until the user taps.

```ts
// src/lib/types.ts
export interface StarterOption {
  id: "first_look" | "connect" | "job" | "chat"
  label: string
  detail?: string
  /** For "connect": catalog entry to offer. For "job": a template. */
  ref?: string
}
```

Options are picked server-side in `setup()` from what the hub knows:

| Situation | Options |
| --- | --- |
| Mail, calendar or work apps connected | **Take a look around** ("I'll read your recent mail and calendar. Nothing gets sent or changed.") · Give me a job · Just chat |
| Nothing connected | **Connect your work apps** (top 2–3 from the catalog) · Give me a job · Just chat |
| Shared memory has facts | Greeting names one: "Chief of Staff told me you run Cloudflare demos." |

- **Give me a job** opens 4 job templates as a choice card ("Inbox
  manager", "Research", "Marketplace hunter", "Weekly standup"). Picking
  one sends it as the user's first message, so `set_name` fires as today.
- **Just chat** dismisses the card and focuses the composer.
- The card is the existing `ChoiceCard` look (`rounded-3xl bg-kumo-tint`,
  lettered rows). Only the data source differs: a `data-starter` part on
  the greeting, answered with a `@callable() startWith(optionId)` that
  removes the card and starts the turn.

### 1.2 The first look

Tapping **Take a look around** starts a turn with a new origin
`{ kind: "first-look" }` and `firstLookPrompt()` in `prompt.ts`:

1. **Read only.** The turn uses the background tool policy:
   `READ_ONLY_TOOLS` and `#readOnlyAppTools` only. A write is refused,
   not asked, so the promise on the card holds. Enforced in the same
   place background turns are (`toolPolicy`), keyed on the origin.
2. **Look.** About 30 recent emails (senders, threads waiting on the
   user), the next 14 days of calendar, and open items in work apps
   (assigned issues, PRs waiting on review). Budget: 20 tool calls and
   60 seconds, then wrap up with what it has.
3. **Say something true.** Two to four short lines about the user,
   each tied to evidence ("Most of your inbox is your own tools talking
   back", "Your calendar is clear for two weeks"). Shown as normal
   bubbles, one per thought.
4. **Remember.** Up to 5 durable facts through `remember_for_all_bots`,
   shown as one event: "Remembered 3 things about you" (tap to see).
5. **Offer work.** `ask_user` "Where should I start?" with 3–6 tasks,
   each with a detail line of evidence (who, what, when). This is the
   existing card; the prompt just makes it mandatory here.
6. **Get a name.** If the user picks a task, the bot names itself after
   the job it is taking on (`set_name`), as today.

If the look finds nothing useful (empty inbox, nothing connected), the
bot says so in one line and falls back to the job templates.

### 1.3 Connecting from the first minute

**Connect your work apps** shows the existing `ConnectCard` for each
picked catalog app. When one connects, its `next` already asks for a
read-only look; change it to start the first-look flow (1.2) so the two
paths end in the same place.

Catalog gap: there is no mail or calendar entry today. Add official
remote MCP servers for Google Workspace and Microsoft 365 if they exist
(check before adding; never guess endpoints). Until then, the bot's own
email address (`EMAIL_DOMAIN`) is the fallback: "Forward me a few emails
and I'll take it from there."

### 1.4 Delight details

- **Head wakes up.** The new bot's head plays its wake state when the
  thread first opens, and a happy state on `set_name` (the "Renamed to"
  event). Same `robot-heads` states as the launch splash.
- **Name lands.** The header title slides to the new name (slide, not
  crossfade), and the sidebar row updates in place.
- **Second bot knows you.** A bot created when shared memory exists
  greets with one fact from it and skips questions it already has
  answers to.

---

## 2. One-tap cards

### 2.1 Editable draft card

For `send_email`, `reply_email`, and app tools that send a message
(detected from input fields `to` / `subject` / `body` or `text`), the
approval card becomes a **draft card**:

```
┌──────────────────────────────────────────┐
│ ✉  Mail                                  │
│ App Store Connect / TestFlight access    │  ← subject, editable
│ From  fez@coworkers…                     │
│ To    zeke@example.com                   │  ← editable
│ Cc    name@example.com                   │  ← placeholder until used
│                                          │
│ Body text, editable inline…              │
│                                          │
│ Needs approval ▾          Discard  [Send]│
└──────────────────────────────────────────┘
```

- Built from `PreviewView`'s fields, rendered as inputs inside the same
  `rounded-3xl bg-kumo-tint` card. Send is `btn-ink`, Discard is outline.
- **Edits.** AI SDK approvals do not carry edited input, so this reuses
  the `ask_user` pattern: `@callable() answerDraft(toolCallId, edits)`
  stores `draft:<toolCallId>` in kv, then the card approves. The tool's
  `execute` (and the `app_tool_call` wrapper) merges the edits over the
  model's input. The tool result says which fields the user changed, so
  the model can learn the user's style.
- Typing in the composer while a draft is open ("make it more casual")
  answers the card the way chat answers `ask_user` today: the call ends
  and the model writes a new draft.

### 2.2 Approval mode on the card

The "Needs approval ▾" menu sets the rule for next time, without opening
Settings: **Always ask** · **Allow for this recipient** · **Always
allow**. It writes to the bot's existing rules (`BotState.rules`) through
the same code Settings uses, and the card shows "Next time: allowed for
zeke@…" under the buttons.

### 2.3 Follow-up chips

After an action, the bot can offer one to three next steps as pill
buttons under its reply, like "Watch for a reply" or "Remind me Friday".

- New tool `offer_next_steps({ steps: [{ label, prompt }] })`. No
  approval, returns at once. Rendered as chips on the latest bot message
  only; older ones disappear.
- Tapping a chip sends `prompt` as the user's message. "Watch for a
  reply" maps to a routine with `watch`, which already exists.
- Chips use the existing small rounded-full outline button, with a
  leading Hugeicons arrow.

---

## 3. A chat that feels alive

### 3.1 Message menu

Long-press (phone, in the Base UI Drawer sheet, like other phone
panels) or hover button (desktop popover) on any message:

- A row of six reactions: 👍 👎 ❤️ 😂 🎉 👀
- **Reply** · **Copy** · **Mark as unread** (bot messages only)

### 3.2 Reply to a message

- The composer shows a quoted strip above the input (excerpt + close).
- The user message carries `metadata.replyTo: { messageId, excerpt }`
  and renders a small quote above its bubble that jumps to the original.
- The model sees `(Replying to your message: "<excerpt>")` before the
  text, so it knows what "this" means.

### 3.3 Reactions that teach

- Stored on the bot in a `reactions` table
  (`message_id, emoji, at`) and shown as a small pill under the bubble.
  Exposed with `@callable() react(messageId, emoji | null)`.
- **No model turn per reaction.** Reactions since the last turn are
  added to the next turn's context: "Since your last reply the user
  reacted 👎 to: <excerpt>".
- 👎 also shows a one-line prompt under the message: "What was off?"
  with chips (Wrong, Too long, Not now, Other). An answer is saved as
  feedback in the bot's memory, like Desk card feedback.

---

## Design rules

- Kumo components and tokens only; reuse `Group` / `Row`, `ChoiceCard`,
  `ApprovalCard`, `PreviewView`, `ShimmerText`, `WorkGroup`.
- Cards: `rounded-3xl bg-kumo-tint`, max width 640px, 15px text.
- Icons from `@/components/icons` (Hugeicons).
- Phones: menus and pickers open as Drawer sheets (`sheet.tsx`).
- Motion: slide, don't crossfade; heads pause when small and idle.
- No new colors. Primary action is `btn-ink`, secondary outline.

## Build order

1. Starter card + `startWith()` + job templates (1.1).
2. First-look origin, read-only policy, `firstLookPrompt()` (1.2), and
   the `connect_app` hand-off (1.3).
3. Head and name delight (1.4).
4. Draft card with edits (2.1), then approval mode (2.2).
5. `offer_next_steps` chips (2.3).
6. Message menu, reply, reactions (3.x).

Each step ships on its own and is useful without the next.

## Tests

- `message-parts.test.ts`: starter part, draft card detection for
  `send_email` and mail-shaped app tools, chips only on the latest
  message, reply quote parsing.
- `prompt.test.ts`: first-look prompt includes the budget and the
  read-only rule; reactions and replies appear in turn context.
- Unit test for merging draft edits over tool input (pure function).
- Unit test that the first-look origin resolves to the read-only policy.
- Manual: create a bot with and without connected apps, on phone and
  desktop, and walk the first minute end to end.

## Open questions

1. Is there an official remote MCP for Gmail / Google Calendar or
   Microsoft 365 to add to the catalog? Without one, first-look is weak
   for people without work apps connected.
2. Should the first look run automatically when the first app connects,
   or always wait for a tap? (Proposed: wait for the tap. It reads
   private mail.)
3. First look on the account's first bot only, or every new bot?
   (Proposed: every bot, but later ones lean on shared memory and skip
   what is known.)
4. Job templates: fixed list in code, or installable like skills later?
