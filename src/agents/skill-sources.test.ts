import { describe, expect, it } from "vitest"
import {
  installedSkillSource,
  learnedSkillPath,
  learnedSkillSource,
  resourceKind,
} from "./skill-sources"
import type { InstalledSkillsPort } from "./skill-sources"

async function listed(source: { list(): Promise<unknown> }) {
  const result = (await source.list()) as {
    ok: boolean
    value: { skills: { skill: { name: string; description: string; body: string } }[] }
  }
  expect(result.ok).toBe(true)
  return result.value.skills.map((s) => s.skill)
}

describe("learnedSkillSource", () => {
  const skill = { slug: "report", name: "Report", description: "Weekly report" }
  const file = `---\nname: "Report"\ndescription: "Weekly report"\n---\n\n# Report\n\n1. Open it\n`

  it("lists only what save_skill recorded, whatever is on disk", async () => {
    const paths: string[] = []
    const source = learnedSkillSource(
      () => [skill],
      async (path) => {
        paths.push(path)
        return file
      }
    )
    const skills = await listed(source)
    expect(skills.map((s) => s.name)).toEqual(["report"])
    expect(paths).toEqual([learnedSkillPath("report")])
  })

  it("reads the steps without the frontmatter", async () => {
    const source = learnedSkillSource(
      () => [skill],
      async () => file
    )
    const [first] = await listed(source)
    expect(first).toMatchObject({
      name: "report",
      description: "Weekly report",
      body: "# Report\n\n1. Open it",
    })
  })
})

describe("installedSkillSource", () => {
  it("asks the hub for this bot, and loads bodies once per fingerprint", async () => {
    const asked: string[] = []
    let loads = 0
    const hub: InstalledSkillsPort = {
      skillCatalog: async (botId) => {
        asked.push(botId)
        return {
          fingerprint: "one:abc",
          skills: [{ name: "one", description: "Use it" }],
        }
      },
      skillContent: async (_botId, name) => {
        loads++
        return { name, description: "Use it", body: "Steps" }
      },
      skillResource: async () => null,
    }
    const source = installedSkillSource(async () => hub, "b1")
    expect((await listed(source)).map((s) => s.name)).toEqual(["one"])
    await listed(source)
    expect(asked).toEqual(["b1", "b1"])
    expect(loads).toBe(1)
  })
})

describe("resourceKind", () => {
  it("goes by the folder", () => {
    expect(resourceKind("scripts/run.js")).toBe("script")
    expect(resourceKind("references/a.md")).toBe("reference")
    expect(resourceKind("assets/a.txt")).toBe("asset")
    expect(resourceKind("notes.md")).toBe("file")
  })
})
