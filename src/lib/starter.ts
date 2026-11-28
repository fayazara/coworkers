import type { UIMessage } from "ai"
import { integrationFor } from "@/lib/integrations"
import type { Connection, MessageOrigin } from "@/lib/types"
import { NEW_BOT_NAME } from "@/lib/types"

/**
 * The card under a new bot's greeting. It turns "What do you want me
 * around for?" into one tap, so the bot can prove itself before the user
 * has to think of a job. Shown only until the user says anything.
 */
export type StarterId = "first_look" | "connect" | "job" | "chat"

export interface StarterOption {
  id: StarterId
  label: string
  detail?: string
}

export interface JobTemplate {
  label: string
  detail: string
  /** Sent as the user's first message, so the bot names itself after it. */
  message: string
}

export const JOB_TEMPLATES: JobTemplate[] = [
  {
    label: "Inbox manager",
    detail: "Sort mail, draft replies, flag what needs you",
    message:
      "Be my inbox manager. Keep my email under control: flag what needs me, draft replies for me to approve, and clean up the noise.",
  },
  {
    label: "Researcher",
    detail: "Dig into a topic and keep watching it",
    message:
      "Be my researcher. When I give you a topic, dig into it properly, cite sources, and keep an eye on it for changes.",
  },
  {
    label: "Deal hunter",
    detail: "Find things to buy and track prices",
    message:
      "Be my deal hunter. Find the things I want to buy, compare prices across sites and tell me when one is worth it.",
  },
  {
    label: "Weekly standup",
    detail: "Sum up my week from my work apps",
    message:
      "Run my weekly standup. Every Monday, sum up what I did last week and what is coming up, from my work apps and calendar.",
  },
]

/** The visible message the first-look option sends. */
export const FIRST_LOOK_TEXT = "Take a look around"

export const FIRST_LOOK_ORIGIN: MessageOrigin = {
  kind: "first-look",
  name: "First look",
}

/**
 * Connections worth a first look: ready, with tools, and not a search
 * engine (those know nothing about the user).
 */
export function workApps(
  connections: Pick<Connection, "name" | "url" | "status" | "tools">[]
) {
  return connections.filter(
    (c) =>
      c.status === "ready" &&
      c.tools > 0 &&
      integrationFor(c.url)?.category !== "Search and web"
  )
}

export function starterOptions(
  connections: Pick<Connection, "name" | "url" | "status" | "tools">[]
): StarterOption[] {
  const apps = workApps(connections)
  const first: StarterOption =
    apps.length > 0
      ? {
          id: "first_look",
          label: "Take a look around",
          detail: `I'll read ${appList(apps.map((a) => a.name))} and find things I can take on. Nothing gets sent or changed.`,
        }
      : {
          id: "connect",
          label: "Connect your work apps",
          detail:
            "Email, calendar or tools like Linear and Notion, so I can find things to take on.",
        }
  return [
    first,
    {
      id: "job",
      label: "Give me a job",
      detail: "Pick one to start from, or tell me in your own words.",
    },
    { id: "chat", label: "Just chat" },
  ]
}

/** "Gmail", "Gmail and Linear", "Gmail, Linear and 2 more". */
export function appList(names: string[]) {
  if (names.length <= 1) return names[0] ?? "your apps"
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`
}

/**
 * The starter shows on a bot that has no job yet and has only greeted:
 * once the user says anything, it is gone for good.
 */
export function showsStarter(messages: UIMessage[], botName: string) {
  return (
    botName === NEW_BOT_NAME &&
    messages.length > 0 &&
    messages.every((m) => m.role === "assistant")
  )
}
