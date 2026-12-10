import { afterEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_RULES } from "@/lib/types"
import { runOperation } from "./access"
import {
  MAX_BOT_FILES,
  MAX_BOT_HOPS,
  createBot,
  delegateTask,
  delegateTaskFromClient,
  deleteBot,
  messageBot,
  messageBotFromClient,
  pauseBot,
  readBot,
  resumeBot,
  taskStatus,
  updateBot,
} from "./bots"
import type {
  BotPort,
  Caller,
  ClientTask,
  HubPort,
  OperationContext,
} from "./operation"

function botCaller(patch: Partial<Extract<Caller, { kind: "bot" }>> = {}) {
  return {
    kind: "bot",
    botId: "b1",
    level: "act",
    rules: { ...DEFAULT_RULES },
    hops: 1,
    background: false,
    ...patch,
  } satisfies Caller
}

const manager = (patch: Partial<Extract<Caller, { kind: "bot" }>> = {}) =>
  botCaller({ level: "manage", ...patch })

const client = (clientId = "cl1", level: "read" | "act" | "manage" = "act") =>
  ({ kind: "client", clientId, label: "Agent", level }) as const

const delivered = { delivered: true as const, to: "Ada", botId: "b9" }

function fakeHub(patch: Partial<HubPort> = {}): HubPort {
  return {
    hasBot: vi.fn(async () => true),
    installedFrom: vi.fn(async () => []),
    listBots: vi.fn(async () => []),
    readBot: vi.fn(async () => ({ name: "Ada", messages: [] })),
    addBot: vi.fn(async () => ({
      id: "n1",
      name: "New bot",
      avatar: "coral-circle" as const,
      status: "idle" as const,
      preview: "",
      updatedAt: 0,
      unread: false,
    })),
    setPaused: vi.fn(async () => true),
    messageFromClient: vi.fn(async () => delivered),
    delegateFromClient: vi.fn(async () => delivered),
    clientTask: vi.fn(async () => null),
    removeBot: vi.fn(async () => {}),
    configureBot: vi.fn(async () => true),
    relayMessage: vi.fn(async () => delivered),
    delegateTask: vi.fn(async () => delivered),
    ...patch,
  }
}

function fakeSelf(patch: Partial<BotPort> = {}): BotPort {
  return {
    readAttachments: vi.fn(async () => ({ files: [] })),
    openDelegation: vi.fn(),
    confirmDelegation: vi.fn(),
    dropDelegation: vi.fn(),
    ...patch,
  }
}

function ctx(patch: Partial<OperationContext> = {}): OperationContext {
  return {
    caller: botCaller(),
    requestId: "call_1",
    approved: false,
    hub: fakeHub(),
    self: fakeSelf(),
    ...patch,
  }
}

const file = { name: "a.txt", mediaType: "text/plain", data: "aGk=" } as never

afterEach(() => {
  vi.useRealTimers()
})

describe("message_bot (bot to bot)", () => {
  it("still delivers at exactly the hop limit, and stops one past it", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(
        messageBot,
        ctx({ hub, caller: botCaller({ hops: MAX_BOT_HOPS }) }),
        { to: "Ada", message: "hi" }
      )
    ).toMatchObject({ delivered: true })
    const hub2 = fakeHub()
    expect(
      await runOperation(
        messageBot,
        ctx({ hub: hub2, caller: botCaller({ hops: MAX_BOT_HOPS + 1 }) }),
        { to: "Ada", message: "hi" }
      )
    ).toMatchObject({ ok: false, code: "hop_limit" })
    expect(hub2.relayMessage).not.toHaveBeenCalled()
  })

  it("refuses more than the file cap before reading any", async () => {
    const self = fakeSelf()
    const files = Array.from({ length: MAX_BOT_FILES + 1 }, (_, i) => `f${i}`)
    expect(
      await runOperation(messageBot, ctx({ self }), {
        to: "Ada",
        message: "hi",
        files,
      })
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(self.readAttachments).not.toHaveBeenCalled()
  })

  it("sends nothing when a file cannot be read", async () => {
    const hub = fakeHub()
    const self = fakeSelf({
      readAttachments: vi.fn(async () => ({ error: "No such file: x" })),
    })
    expect(
      await runOperation(messageBot, ctx({ hub, self }), {
        to: "Ada",
        message: "hi",
        files: ["x"],
      })
    ).toEqual({ ok: false, code: "invalid", error: "No such file: x" })
    expect(hub.relayMessage).not.toHaveBeenCalled()
  })

  it("attaches files it read, and passes the hop count on", async () => {
    const hub = fakeHub()
    const self = fakeSelf({
      readAttachments: vi.fn(async () => ({ files: [file] })),
    })
    await runOperation(
      messageBot,
      ctx({ hub, self, caller: botCaller({ hops: 3 }) }),
      { to: "Ada", message: "hi", files: ["/workspace/a.txt"] }
    )
    expect(self.readAttachments).toHaveBeenCalledWith(["/workspace/a.txt"])
    expect(hub.relayMessage).toHaveBeenCalledWith("b1", "Ada", "hi", {
      key: "bot:b1:call_1",
      hops: 3,
      files: [file],
    })
  })

  it("sends no dedupe key when the call has no request id", async () => {
    const hub = fakeHub()
    await runOperation(messageBot, ctx({ hub, requestId: null }), {
      to: "Ada",
      message: "hi",
    })
    expect(hub.relayMessage).toHaveBeenCalledWith("b1", "Ada", "hi", {
      hops: 1,
    })
  })

  it("answers with a link, not the raw bot id", async () => {
    const result = await runOperation(messageBot, ctx(), {
      to: "Ada",
      message: "hi",
    })
    expect(result).toEqual({
      delivered: true,
      to: "Ada",
      link: "coworkers://bot/b9",
    })
  })

  it("is not offered to outside agents, who have their own", async () => {
    expect(
      await runOperation(messageBot, ctx({ caller: client() }), {
        to: "Ada",
        message: "hi",
      })
    ).toMatchObject({ ok: false, code: "unavailable" })
  })

  it("needs act access", async () => {
    expect(
      await runOperation(
        messageBot,
        ctx({ caller: botCaller({ level: "read" }) }),
        { to: "Ada", message: "hi" }
      )
    ).toMatchObject({ ok: false, code: "denied" })
  })

  it("refuses a bot caller without its own port", async () => {
    expect(
      await runOperation(messageBot, ctx({ self: undefined }), {
        to: "Ada",
        message: "hi",
      })
    ).toMatchObject({ ok: false, code: "unavailable" })
  })
})

describe("delegate_task (bot to bot)", () => {
  it("stops a chain past the hop limit without opening a delegation", async () => {
    const self = fakeSelf()
    expect(
      await runOperation(
        delegateTask,
        ctx({ self, caller: botCaller({ hops: MAX_BOT_HOPS + 1 }) }),
        { to: "Ada", task: "x" }
      )
    ).toMatchObject({ ok: false, code: "hop_limit" })
    expect(self.openDelegation).not.toHaveBeenCalled()
  })

  it("makes a safe task id from any request id", async () => {
    const result = (await runOperation(
      delegateTask,
      ctx({ requestId: "toolu_01/ab:cd-ef.gh" }),
      { to: "Ada", task: "x" }
    )) as { taskId: string }
    expect(result.taskId).toBe("ttoolu01abcdefgh")
    const long = (await runOperation(
      delegateTask,
      ctx({ requestId: "x".repeat(10) + "y".repeat(24) }),
      { to: "Ada", task: "x" }
    )) as { taskId: string }
    expect(long.taskId).toBe(`t${"y".repeat(24)}`)
  })

  it("makes a fresh task id when there is no request id", async () => {
    const a = (await runOperation(delegateTask, ctx({ requestId: null }), {
      to: "Ada",
      task: "x",
    })) as { taskId: string }
    const b = (await runOperation(delegateTask, ctx({ requestId: null }), {
      to: "Ada",
      task: "x",
    })) as { taskId: string }
    expect(a.taskId).toMatch(/^t[a-zA-Z0-9]{1,24}$/)
    expect(a.taskId).not.toBe(b.taskId)
  })

  it("carries the background flag, so nobody waits on an approval", async () => {
    const hub = fakeHub()
    const self = fakeSelf()
    await runOperation(
      delegateTask,
      ctx({ hub, self, caller: botCaller({ background: true, hops: 2 }) }),
      { to: "Ada", task: "x" }
    )
    expect(self.openDelegation).toHaveBeenCalledWith(
      expect.objectContaining({ background: true, hops: 2 })
    )
    expect(hub.delegateTask).toHaveBeenCalledWith(
      "b1",
      "Ada",
      "x",
      expect.objectContaining({ background: true, hops: 2 })
    )
  })

  it("reads files before recording the delegation, and records nothing on failure", async () => {
    const self = fakeSelf({
      readAttachments: vi.fn(async () => ({ error: "too big" })),
    })
    expect(
      await runOperation(delegateTask, ctx({ self }), {
        to: "Ada",
        task: "x",
        files: ["big.bin"],
      })
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(self.openDelegation).not.toHaveBeenCalled()
  })
})

describe("message_bot (outside agents)", () => {
  it("prefers the client's retry id, then the request id", async () => {
    const hub = fakeHub()
    await runOperation(
      messageBotFromClient,
      ctx({ hub, caller: client(), requestId: "req_7" }),
      { to: "Ada", message: "hi" }
    )
    expect(hub.messageFromClient).toHaveBeenLastCalledWith(
      expect.anything(),
      "Ada",
      "hi",
      "client:cl1:req_7"
    )
  })

  it("makes a one-off key with neither", async () => {
    const hub = fakeHub()
    await runOperation(
      messageBotFromClient,
      ctx({ hub, caller: client(), requestId: null }),
      { to: "Ada", message: "hi" }
    )
    const key = vi.mocked(hub.messageFromClient).mock.calls[0][3]
    expect(key).toMatch(/^client:cl1:[0-9a-f-]{36}$/)
  })

  it("refuses an overlong retry id", async () => {
    expect(
      await runOperation(messageBotFromClient, ctx({ caller: client() }), {
        to: "Ada",
        message: "hi",
        clientRequestId: "x".repeat(101),
      })
    ).toMatchObject({ ok: false, code: "invalid" })
  })

  it("passes the hub's refusal on", async () => {
    const hub = fakeHub({
      messageFromClient: vi.fn(async () => ({
        delivered: false as const,
        code: "paused" as const,
        error: "Ada is paused.",
      })),
    })
    expect(
      await runOperation(messageBotFromClient, ctx({ hub, caller: client() }), {
        to: "Ada",
        message: "hi",
      })
    ).toEqual({ ok: false, code: "paused", error: "Ada is paused." })
  })

  it("is not offered to bots", async () => {
    expect(
      await runOperation(messageBotFromClient, ctx(), {
        to: "Ada",
        message: "hi",
      })
    ).toMatchObject({ ok: false, code: "unavailable" })
  })
})

describe("delegate_task (outside agents)", () => {
  it("gives two agents with the same retry id different tasks", async () => {
    const input = { to: "Ada", task: "x", clientRequestId: "same" }
    const a = (await runOperation(
      delegateTaskFromClient,
      ctx({ caller: client("one") }),
      input
    )) as { taskId: string }
    const b = (await runOperation(
      delegateTaskFromClient,
      ctx({ caller: client("two") }),
      input
    )) as { taskId: string }
    expect(a.taskId).toMatch(/^c[0-9a-f]{20}$/)
    expect(b.taskId).toMatch(/^c[0-9a-f]{20}$/)
    expect(a.taskId).not.toBe(b.taskId)
  })

  it("passes the hub's refusal on", async () => {
    const hub = fakeHub({
      delegateFromClient: vi.fn(async () => ({
        delivered: false as const,
        code: "not_found" as const,
        error: "No bot Ada.",
      })),
    })
    expect(
      await runOperation(delegateTaskFromClient, ctx({ hub, caller: client() }), {
        to: "Ada",
        task: "x",
      })
    ).toMatchObject({ ok: false, code: "not_found" })
  })
})

describe("task_status", () => {
  const row = (patch: Partial<ClientTask> = {}): ClientTask => ({
    id: "c1",
    botId: "b9",
    botName: "Ada",
    status: "open",
    result: null,
    error: null,
    createdAt: 0,
    finishedAt: null,
    ...patch,
  })

  it("reports an open task as working, without result fields", async () => {
    const hub = fakeHub({ clientTask: vi.fn(async () => row()) })
    expect(
      await runOperation(taskStatus, ctx({ hub, caller: client() }), {
        taskId: "c1",
      })
    ).toEqual({
      taskId: "c1",
      status: "working",
      bot: { name: "Ada", link: "coworkers://bot/b9" },
    })
    expect(hub.clientTask).toHaveBeenCalledTimes(1)
  })

  it("reports a failed task's error", async () => {
    const hub = fakeHub({
      clientTask: vi.fn(async () => row({ status: "failed", error: "boom" })),
    })
    expect(
      await runOperation(taskStatus, ctx({ hub, caller: client() }), {
        taskId: "c1",
      })
    ).toMatchObject({ status: "failed", error: "boom" })
  })

  it("only looks up the caller's own tasks", async () => {
    const hub = fakeHub()
    await runOperation(taskStatus, ctx({ hub, caller: client("me") }), {
      taskId: "c1",
    })
    expect(hub.clientTask).toHaveBeenCalledWith("me", "c1")
  })

  it("holds until the task finishes when asked to wait", async () => {
    vi.useFakeTimers()
    let calls = 0
    const hub = fakeHub({
      clientTask: vi.fn(async () =>
        ++calls < 3 ? row() : row({ status: "done", result: "ok" })
      ),
    })
    const pending = runOperation(taskStatus, ctx({ hub, caller: client() }), {
      taskId: "c1",
      wait: 30,
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await pending).toMatchObject({ status: "done", result: "ok" })
    expect(hub.clientTask).toHaveBeenCalledTimes(3)
  })

  it("gives up waiting at the deadline and says it is still working", async () => {
    vi.useFakeTimers()
    const hub = fakeHub({ clientTask: vi.fn(async () => row()) })
    const pending = runOperation(taskStatus, ctx({ hub, caller: client() }), {
      taskId: "c1",
      wait: 5,
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await pending).toMatchObject({ status: "working" })
    // 5 s at 2 s a poll: the first read and two more.
    expect(hub.clientTask).toHaveBeenCalledTimes(3)
  })

  it("refuses waits past the cap or that are not whole seconds", async () => {
    for (const wait of [51, -1, 1.5]) {
      expect(
        await runOperation(taskStatus, ctx({ caller: client() }), {
          taskId: "c1",
          wait,
        })
      ).toMatchObject({ ok: false, code: "invalid" })
    }
  })
})

describe("read_bot", () => {
  it("defaults to ten messages and accepts a link or a padded id", async () => {
    const hub = fakeHub()
    await runOperation(readBot, ctx({ hub }), { bot: "  b2  " })
    expect(hub.readBot).toHaveBeenLastCalledWith("b2", 10)
    await runOperation(readBot, ctx({ hub }), {
      bot: "coworkers://bot/b3/",
      limit: 20,
    })
    expect(hub.readBot).toHaveBeenLastCalledWith("b3", 20)
  })

  it("refuses limits outside 1 to 20", async () => {
    for (const limit of [0, 21]) {
      expect(
        await runOperation(readBot, ctx(), { bot: "b2", limit })
      ).toMatchObject({ ok: false, code: "invalid" })
    }
  })

  it("is open to read-only callers", async () => {
    expect(
      await runOperation(
        readBot,
        ctx({ caller: botCaller({ level: "read" }) }),
        { bot: "b2" }
      )
    ).toMatchObject({ name: "Ada", link: "coworkers://bot/b2" })
  })
})

describe("create_bot", () => {
  it("refuses a model that is not a model id, before creating anything", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(createBot, ctx({ hub, caller: manager() }), {
        name: "Ada",
        model: "gpt 5 please",
      })
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(hub.addBot).not.toHaveBeenCalled()
  })

  it("accepts a real model id and null for the account's model", async () => {
    for (const model of ["anthropic/claude-opus-5-5", "@cf/meta/llama-4", null]) {
      expect(
        await runOperation(createBot, ctx({ caller: manager() }), {
          name: "Ada",
          model,
        })
      ).toMatchObject({ created: true })
    }
  })

  it("keeps the hub's name when the given one is blank", async () => {
    expect(
      await runOperation(createBot, ctx({ caller: manager() }), { name: "   " })
    ).toMatchObject({ bot: { name: "New bot" } })
    expect(
      await runOperation(createBot, ctx({ caller: manager() }), {
        name: "  Ada  ",
      })
    ).toMatchObject({ bot: { name: "Ada" } })
  })

  it("lets a bot pass stricter rules on top of its capped defaults", async () => {
    const hub = fakeHub()
    await runOperation(
      createBot,
      ctx({
        hub,
        caller: manager({ rules: { ...DEFAULT_RULES, shell: "ask" } }),
      }),
      { rules: { shell: "block" } }
    )
    expect(hub.configureBot).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({
        rules: expect.objectContaining({ shell: "block", apps: "auto" }),
      })
    )
  })

  it("refuses rules looser than the creating bot's own", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(
        createBot,
        ctx({
          hub,
          caller: manager({ rules: { ...DEFAULT_RULES, shell: "ask" } }),
        }),
        { rules: { shell: "allow" } }
      )
    ).toMatchObject({ ok: false, code: "ceiling" })
    expect(hub.addBot).not.toHaveBeenCalled()
  })

  it("caps an outside agent's new bot at the defaults", async () => {
    const hub = fakeHub()
    await runOperation(
      createBot,
      ctx({ hub, caller: client("cl1", "manage") }),
      {}
    )
    expect(hub.configureBot).toHaveBeenCalledWith("n1", {
      rules: { ...DEFAULT_RULES },
    })
  })

  it("needs manage access", async () => {
    expect(
      await runOperation(createBot, ctx({ caller: botCaller() }), {})
    ).toMatchObject({ ok: false, code: "denied" })
  })

  it("drops rule classes that do not exist", async () => {
    const hub = fakeHub()
    await runAsUserLike(hub, { rules: { teleport: "allow", shell: "ask" } })
    expect(hub.configureBot).toHaveBeenCalledWith("n1", {
      rules: { shell: "ask" },
    })
  })
})

async function runAsUserLike(hub: HubPort, input: unknown) {
  return runOperation(createBot, ctx({ hub, caller: { kind: "user" } }), input)
}

describe("update_bot", () => {
  it("passes only the fields given, with the id from a link", async () => {
    const hub = fakeHub()
    await runOperation(updateBot, ctx({ hub, caller: manager() }), {
      bot: "coworkers://bot/b2",
      role: "Writes",
    })
    expect(hub.configureBot).toHaveBeenCalledWith("b2", { role: "Writes" })
  })

  it("lets the model go back to the account's with null", async () => {
    const hub = fakeHub()
    await runOperation(updateBot, ctx({ hub, caller: manager() }), {
      bot: "b2",
      model: null,
    })
    expect(hub.configureBot).toHaveBeenCalledWith("b2", { model: null })
  })

  it("refuses a bad model without touching the bot", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(updateBot, ctx({ hub, caller: manager() }), {
        bot: "b2",
        model: "not a model",
      })
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(hub.configureBot).not.toHaveBeenCalled()
  })

  it("reports a bot that is not there", async () => {
    const hub = fakeHub({ configureBot: vi.fn(async () => false) })
    expect(
      await runOperation(updateBot, ctx({ hub, caller: manager() }), {
        bot: "gone",
        name: "x",
      })
    ).toMatchObject({ ok: false, code: "not_found" })
  })

  it("accepts known access levels only", async () => {
    expect(
      await runOperation(updateBot, ctx({ caller: manager() }), {
        bot: "b2",
        access: "read",
      })
    ).toMatchObject({ updated: true })
    expect(
      await runOperation(updateBot, ctx({ caller: manager() }), {
        bot: "b2",
        access: "owner",
      })
    ).toMatchObject({ ok: false, code: "invalid" })
  })
})

describe("pause_bot and resume_bot", () => {
  it("will not let a bot pause itself by link either", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(pauseBot, ctx({ hub, caller: manager() }), {
        bot: "coworkers://bot/b1",
      })
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(hub.setPaused).not.toHaveBeenCalled()
  })

  it("resumes a bot", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(resumeBot, ctx({ hub, caller: manager() }), {
        bot: "b2",
      })
    ).toEqual({ paused: false, link: "coworkers://bot/b2" })
    expect(hub.setPaused).toHaveBeenCalledWith("b2", false)
  })

  it("reports a missing bot on both", async () => {
    const hub = fakeHub({ setPaused: vi.fn(async () => false) })
    for (const op of [pauseBot, resumeBot]) {
      expect(
        await runOperation(op, ctx({ hub, caller: manager() }), { bot: "x" })
      ).toMatchObject({ ok: false, code: "not_found" })
    }
  })

  it("lets the user pause any bot", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(pauseBot, ctx({ hub, caller: { kind: "user" } }), {
        bot: "b1",
      })
    ).toMatchObject({ paused: true })
  })
})

describe("delete_bot", () => {
  it("will not let a bot delete itself, even approved", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(
        deleteBot,
        ctx({ hub, caller: manager(), approved: true }),
        { bot: "b1" }
      )
    ).toMatchObject({ ok: false, code: "invalid" })
    expect(hub.removeBot).not.toHaveBeenCalled()
  })

  it("never runs for an outside agent", async () => {
    const hub = fakeHub()
    expect(
      await runOperation(
        deleteBot,
        ctx({ hub, caller: client("cl1", "manage") }),
        { bot: "b2" }
      )
    ).toMatchObject({ ok: false, code: "needs_approval" })
    expect(hub.removeBot).not.toHaveBeenCalled()
  })
})
