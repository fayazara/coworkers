import {
  SkillResourceNotFoundError,
  SkillSourceError,
  parseSkillName,
  parseSkillResourcePath,
} from "agents/skills"
import type {
  InvalidSkill,
  ListedSkill,
  Skill,
  SkillName,
  SkillResourceInfo,
  SkillSource,
} from "agents/skills"
import type { BotSkillCatalog, Skill as LearnedSkill } from "@/lib/types"
import { parseSkillMd } from "./skill-fetch"

/**
 * Where a bot's skills come from, as `agents/skills` sources. The Pi
 * harness's `skills()` lists them each turn, puts their names and
 * descriptions in the prompt, and gives the model the activation tools.
 *
 * Neither source reads a folder. A workspace source would make any file
 * written there a skill on the next turn, and a bot's shell has the
 * internet, so it could fetch one in without the user seeing it.
 */

type ResourceKind = SkillResourceInfo["kind"]

/** A skill's instructions and files, as the hub serves them. */
export interface SkillContent {
  name: string
  description: string
  body: string
  resources?: { path: string; kind: ResourceKind; size?: number }[]
}

/** What a bot needs from the hub for the skills it may use. */
export interface InstalledSkillsPort {
  skillCatalog(botId: string): Promise<BotSkillCatalog>
  skillContent(botId: string, name: string): Promise<SkillContent | null>
  skillResource(
    botId: string,
    name: string,
    path: string
  ): Promise<{ path: string; kind: ResourceKind; content: string } | null>
}

function skillOf(name: SkillName, description: string, body: string): Skill {
  return {
    name,
    description,
    metadata: {},
    allowedTools: [],
    extraFields: {},
    body,
  }
}

function resourcesOf(content: SkillContent): SkillResourceInfo[] {
  const out: SkillResourceInfo[] = []
  for (const r of content.resources ?? []) {
    const path = parseSkillResourcePath(r.path)
    if (!path.ok) continue
    out.push({
      path: path.value,
      kind: r.kind,
      encoding: "text",
      ...(r.size !== undefined ? { size: r.size } : {}),
    })
  }
  return out
}

/** What the user installed for this bot or for every bot. Hub-side scoping. */
export function installedSkillSource(
  hub: () => Promise<InstalledSkillsPort>,
  botId: string
): SkillSource {
  // Bodies only change with the catalog's fingerprint.
  let cached: { fingerprint: string; skills: ListedSkill[]; invalid: InvalidSkill[] } | null =
    null
  return {
    id: "installed",
    async list() {
      try {
        const port = await hub()
        const catalog = await port.skillCatalog(botId)
        if (cached?.fingerprint === catalog.fingerprint) {
          return { ok: true, value: { skills: cached.skills, invalid: cached.invalid } }
        }
        const skills: ListedSkill[] = []
        const invalid: InvalidSkill[] = []
        for (const entry of catalog.skills) {
          const name = parseSkillName(entry.name)
          if (!name.ok) {
            invalid.push({ location: `installed:${entry.name}`, error: name.error })
            continue
          }
          const content = await port.skillContent(botId, entry.name)
          if (!content) continue
          skills.push({
            skill: skillOf(name.value, content.description, content.body),
            resources: resourcesOf(content),
            location: `installed:${entry.name}`,
          })
        }
        cached = { fingerprint: catalog.fingerprint, skills, invalid }
        return { ok: true, value: { skills, invalid } }
      } catch (err) {
        return { ok: false, error: new SkillSourceError("installed", "list", err) }
      }
    },
    async readResource(skill, path) {
      try {
        const resource = await (await hub()).skillResource(botId, skill, path)
        if (!resource) {
          return { ok: false, error: new SkillResourceNotFoundError(skill, path) }
        }
        return {
          ok: true,
          value: { path, kind: resource.kind, encoding: "text", content: resource.content },
        }
      } catch (err) {
        return {
          ok: false,
          error: new SkillSourceError("installed", "read-resource", err),
        }
      }
    },
  }
}

/** Skills this bot saved with save_skill. The list is its state, not a folder. */
export function learnedSkillSource(
  saved: () => LearnedSkill[],
  read: (path: string) => Promise<string | null>
): SkillSource {
  return {
    id: "learned",
    async list() {
      const skills: ListedSkill[] = []
      const invalid: InvalidSkill[] = []
      for (const entry of saved()) {
        const name = parseSkillName(entry.slug)
        if (!name.ok) {
          invalid.push({ location: learnedSkillPath(entry.slug), error: name.error })
          continue
        }
        const raw = await read(learnedSkillPath(entry.slug))
        if (raw === null) continue
        skills.push({
          skill: skillOf(name.value, entry.description, parseSkillMd(raw)?.body ?? raw),
          resources: [],
          location: learnedSkillPath(entry.slug),
        })
      }
      return { ok: true, value: { skills, invalid } }
    },
    async readResource(skill, path) {
      return { ok: false, error: new SkillResourceNotFoundError(skill, path) }
    },
  }
}

export function learnedSkillPath(slug: string) {
  return `/workspace/skills/${slug}.md`
}

/** A resource's kind, from the folders the Agent Skills format names. */
export function resourceKind(path: string): ResourceKind {
  if (path.startsWith("scripts/")) return "script"
  if (path.startsWith("references/")) return "reference"
  if (path.startsWith("assets/")) return "asset"
  return "file"
}
