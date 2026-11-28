import type { ActionClass, RulePolicy } from "@/lib/types"

/** Classes a first look may use: reading the web, notes in its own files. */
const FIRST_LOOK_CLASSES = new Set<ActionClass>(["browse", "files"])

/**
 * What a tool may do during a new bot's first look. The starter card
 * promises "nothing gets sent or changed", so anything that acts outside
 * the bot (email, shell, the logged-in browser, other bots, routines,
 * purchases) is blocked until the user picks a task, and app tools that
 * may write always ask.
 * Reading stays on the user's normal rules.
 */
export function firstLookPolicy(
  policy: RulePolicy,
  tool: {
    /** One of the user's connected app tools. */
    appTool: boolean
    /** The app marked it read-only. */
    readOnlyApp: boolean
    /** The bot's own tools that only read (READ_ONLY_TOOLS). */
    readOnly: boolean
    cls: ActionClass | undefined
  }
): RulePolicy {
  if (policy === "block") return "block"
  // Reading the user's apps is the point: no approval card mid-look. Many
  // apps do not mark their tools read-only, so the rest ask: the user sees
  // exactly what the call does, and nothing runs without their tap.
  if (tool.appTool) return tool.readOnlyApp ? "allow" : "ask"
  if (tool.readOnly || !tool.cls) return policy
  return FIRST_LOOK_CLASSES.has(tool.cls) ? policy : "block"
}
