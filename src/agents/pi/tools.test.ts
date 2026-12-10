import { tool, jsonSchema } from "ai"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { adaptTool, adaptTools, approvalOf, finalResult } from "./tools"

const options = { replaySafe: () => false }

function fakeApi(callId = "call_1") {
  return {
    callId,
    details: vi.fn(async () => {}),
  } as never as Parameters<
    NonNullable<ReturnType<typeof adaptTool>>["execute"]
  >[1] & { details: ReturnType<typeof vi.fn> }
}

const context = { abortSignal: new AbortController().signal } as never

function adapt(def: unknown, opts = options) {
  const reg = adaptTool("t", def as never, opts)
  if (!reg) throw new Error("not adapted")
  return reg
}

async function exec(def: unknown, args: unknown, api = fakeApi()) {
  return adapt(def).execute(args as never, api, context)
}

describe("adaptTool", () => {
  it("skips tools without execute (client-side tools)", () => {
    expect(
      adaptTool(
        "t",
        tool({ description: "x", inputSchema: z.object({}) }) as never,
        options
      )
    ).toBeNull()
  })

  it("gives Pi an object JSON Schema without $schema", () => {
    const reg = adapt(
      tool({
        description: "Add",
        inputSchema: z.object({ a: z.number(), b: z.string().optional() }),
        execute: async () => 1,
      })
    )
    expect(reg.name).toBe("t")
    expect(reg.description).toBe("Add")
    const params = reg.parameters as Record<string, unknown>
    expect(params).not.toHaveProperty("$schema")
    expect(params.type).toBe("object")
    expect(params.properties).toMatchObject({
      a: { type: "number" },
      b: { type: "string" },
    })
    expect(params.required).toEqual(["a"])
    // Built once.
    expect(reg.parameters).toBe(params)
  })

  it("wraps a schema that is not an object type", () => {
    const reg = adapt(
      tool({
        inputSchema: jsonSchema({ properties: { q: { type: "string" } } }),
        execute: async () => 1,
      })
    )
    expect(reg.parameters).toMatchObject({
      type: "object",
      properties: { q: { type: "string" } },
    })
  })

  it("uses an empty description when there is none", () => {
    expect(
      adapt(tool({ inputSchema: z.object({}), execute: async () => 1 }))
        .description
    ).toBe("")
  })

  it("marks replay-safe and sequential tools", () => {
    const def = tool({ inputSchema: z.object({}), execute: async () => 1 })
    const safe = adaptTool("read", def, {
      replaySafe: (n) => n === "read",
      sequential: (n) => n === "read",
    })!
    expect(safe.replay).toBe("safe")
    expect(safe.executionMode).toBe("sequential")
    const unsafe = adaptTool("write", def, {
      replaySafe: () => false,
      sequential: () => false,
    })!
    expect(unsafe.replay).toBe("unsafe")
    expect(unsafe).not.toHaveProperty("executionMode")
  })

  it("validates with the tool's own schema, including refinements", async () => {
    const execute = vi.fn(async () => "ran")
    const def = tool({
      inputSchema: z.object({
        n: z.number().refine((n) => n % 2 === 0, "must be even"),
      }),
      execute,
    })
    const bad = await exec(def, { n: 3 })
    expect(bad.isError).toBe(true)
    expect(bad.output).toEqual([
      { type: "text", text: expect.stringMatching(/^Invalid arguments: .*must be even/s) },
    ])
    expect(execute).not.toHaveBeenCalled()

    const good = await exec(def, { n: 4 })
    expect(good.isError).toBeFalsy()
    expect(execute).toHaveBeenCalledWith({ n: 4 }, expect.anything())
  })

  it("passes the parsed value on (defaults applied, unknown keys stripped)", async () => {
    const execute = vi.fn(async (input: unknown) => input)
    await exec(
      tool({
        inputSchema: z.object({ limit: z.number().default(10) }),
        execute,
      }),
      { extra: true }
    )
    expect(execute).toHaveBeenCalledWith({ limit: 10 }, expect.anything())
  })

  it("hands the call id and abort signal to the tool", async () => {
    const execute = vi.fn(async () => "ok")
    await exec(
      tool({ inputSchema: z.object({}), execute }),
      {},
      fakeApi("call_42")
    )
    expect(execute).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        toolCallId: "call_42",
        abortSignal: (context as { abortSignal: AbortSignal }).abortSignal,
      })
    )
  })

  it("returns a string result as text, and keeps it as details", async () => {
    const result = await exec(
      tool({ inputSchema: z.object({}), execute: async () => "hello" }),
      {}
    )
    expect(result).toEqual({
      output: [{ type: "text", text: "hello" }],
      details: "hello",
    })
  })

  it("returns an object result as JSON text, with the raw value as details", async () => {
    const value = { a: 1, at: new Date("2026-01-01T00:00:00Z"), skip: undefined }
    const result = await exec(
      tool({ inputSchema: z.object({}), execute: async () => value }),
      {}
    )
    expect(result.output).toEqual([
      { type: "text", text: JSON.stringify(value) },
    ])
    // JSON-safe: dates as strings, undefined dropped.
    expect(result.details).toEqual({ a: 1, at: "2026-01-01T00:00:00.000Z" })
  })

  it("turns an undefined result into null", async () => {
    const result = await exec(
      tool({ inputSchema: z.object({}), execute: async () => undefined }),
      {}
    )
    expect(result).toEqual({
      output: [{ type: "text", text: "null" }],
      details: null,
    })
  })

  it("keeps details JSON even for values JSON cannot hold", async () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const def = tool({
      inputSchema: z.object({}),
      execute: async () => cyclic,
      toModelOutput: () => ({ type: "text", value: "ok" }),
    })
    const result = await exec(def, {})
    expect(result.output).toEqual([{ type: "text", text: "ok" }])
    expect(typeof result.details).toBe("string")
  })

  it("reports a thrown error to the model as an error result", async () => {
    const result = await exec(
      tool({
        inputSchema: z.object({}),
        execute: async (): Promise<string> => {
          throw new Error("disk full")
        },
      }),
      {}
    )
    expect(result).toEqual({
      output: [{ type: "text", text: "disk full" }],
      isError: true,
      details: { error: "disk full" },
    })
  })

  it("reports a thrown non-Error too", async () => {
    const result = await exec(
      tool({
        inputSchema: z.object({}),
        execute: async (): Promise<string> => {
          throw "nope"
        },
      }),
      {}
    )
    expect(result).toMatchObject({ isError: true, details: { error: "nope" } })
  })

  it("streams preliminary results as details and keeps the last", async () => {
    const api = fakeApi()
    const result = await exec(
      tool({
        inputSchema: z.object({}),
        async *execute() {
          yield { step: 1 }
          yield { step: 2 }
        },
      }),
      {},
      api
    )
    expect(api.details).toHaveBeenCalledTimes(2)
    expect(api.details).toHaveBeenNthCalledWith(1, { step: 1 }, context)
    expect(api.details).toHaveBeenNthCalledWith(2, { step: 2 }, context)
    expect(result.details).toEqual({ step: 2 })
    expect(result.output).toEqual([{ type: "text", text: '{"step":2}' }])
  })

  it("catches an error thrown mid-stream", async () => {
    const result = await exec(
      tool({
        inputSchema: z.object({}),
        async *execute() {
          yield 1
          throw new Error("lost connection")
        },
      }),
      {}
    )
    expect(result).toMatchObject({
      isError: true,
      output: [{ type: "text", text: "lost connection" }],
    })
  })
})

describe("toModelOutput", () => {
  const withOutput = (output: unknown, raw: unknown = { raw: true }) =>
    tool({
      inputSchema: z.object({ q: z.string() }),
      execute: async () => raw,
      toModelOutput: (() => output) as never,
    })

  it("is called with the call id, parsed input and raw result", async () => {
    const toModelOutput = vi.fn(() => ({ type: "text" as const, value: "x" }))
    await exec(
      tool({
        inputSchema: z.object({ q: z.string() }),
        execute: async () => ({ raw: 1 }),
        toModelOutput,
      }),
      { q: "hi" },
      fakeApi("c7")
    )
    expect(toModelOutput).toHaveBeenCalledWith({
      toolCallId: "c7",
      input: { q: "hi" },
      output: { raw: 1 },
    })
  })

  it("maps text and json outputs, keeping the raw result as details", async () => {
    expect(
      await exec(withOutput({ type: "text", value: "short" }), { q: "" })
    ).toEqual({
      output: [{ type: "text", text: "short" }],
      isError: false,
      details: { raw: true },
    })
    expect(
      (await exec(withOutput({ type: "json", value: { a: [1] } }), { q: "" }))
        .output
    ).toEqual([{ type: "text", text: '{"a":[1]}' }])
    expect(
      (await exec(withOutput({ type: "json" }), { q: "" })).output
    ).toEqual([{ type: "text", text: "null" }])
  })

  it("flags error outputs as errors", async () => {
    const text = await exec(
      withOutput({ type: "error-text", value: "bad" }),
      { q: "" }
    )
    expect(text).toMatchObject({
      isError: true,
      output: [{ type: "text", text: "bad" }],
    })
    const json = await exec(
      withOutput({ type: "error-json", value: { code: 1 } }),
      { q: "" }
    )
    expect(json).toMatchObject({
      isError: true,
      output: [{ type: "text", text: '{"code":1}' }],
    })
  })

  it("keeps text and images from content, and drops other media", async () => {
    const result = await exec(
      withOutput({
        type: "content",
        value: [
          { type: "text", text: "Here:" },
          { type: "media", data: "AAA", mediaType: "image/png" },
          { type: "image-data", data: "BBB", mediaType: "image/jpeg" },
          { type: "media", data: "CCC", mediaType: "application/pdf" },
          { type: "media", mediaType: "image/png" },
          { type: "file-url", url: "https://x" },
        ],
      }),
      { q: "" }
    )
    expect(result.output).toEqual([
      { type: "text", text: "Here:" },
      { type: "image", data: "AAA", mimeType: "image/png" },
      { type: "image", data: "BBB", mimeType: "image/jpeg" },
    ])
  })

  it("never returns empty content", async () => {
    expect(
      (await exec(withOutput({ type: "content", value: [] }), { q: "" })).output
    ).toEqual([{ type: "text", text: "" }])
    expect(
      (
        await exec(withOutput({ type: "content", value: "not a list" }), {
          q: "",
        })
      ).output
    ).toEqual([{ type: "text", text: "" }])
  })

  it("falls back to the value itself for unknown shapes", async () => {
    expect(
      (await exec(withOutput("plain"), { q: "" })).output
    ).toEqual([{ type: "text", text: "plain" }])
    expect(
      (await exec(withOutput({ other: 1 }), { q: "" })).output
    ).toEqual([{ type: "text", text: '{"other":1}' }])
  })
})

describe("approvalOf", () => {
  it("keeps the tool's needsApproval for the gate", () => {
    const rule = vi.fn(() => true)
    const always = adapt(
      tool({ inputSchema: z.object({}), execute: async () => 1, needsApproval: true })
    )
    const sometimes = adapt(
      tool({ inputSchema: z.object({}), execute: async () => 1, needsApproval: rule })
    )
    const never = adapt(
      tool({ inputSchema: z.object({}), execute: async () => 1 })
    )
    expect(approvalOf(always)).toBe(true)
    expect(approvalOf(sometimes)).toBe(rule)
    expect(approvalOf(never)).toBeUndefined()
  })

  it("does not put needsApproval on the Pi registration itself", () => {
    const reg = adapt(
      tool({ inputSchema: z.object({}), execute: async () => 1, needsApproval: true })
    )
    expect(reg).not.toHaveProperty("needsApproval")
  })

  it("knows nothing about registrations it did not make", () => {
    expect(approvalOf({ name: "x" } as never)).toBeUndefined()
  })
})

describe("adaptTools", () => {
  it("keeps order and drops tools that cannot run here", () => {
    const run = tool({ inputSchema: z.object({}), execute: async () => 1 })
    const clientOnly = tool({ inputSchema: z.object({}) })
    const regs = adaptTools(
      { b: run, a: clientOnly, c: run } as never,
      options
    )
    expect(regs.map((r) => r.name)).toEqual(["b", "c"])
  })
})

describe("finalResult", () => {
  async function* steps() {
    yield { status: "running" }
    yield { status: "done", stdout: "hello\n" }
  }

  it("reads a streaming tool to its last value", async () => {
    expect(await finalResult(steps())).toEqual({ status: "done", stdout: "hello\n" })
  })

  it("passes plain values and promises through", async () => {
    expect(await finalResult({ ok: true })).toEqual({ ok: true })
    expect(await finalResult(Promise.resolve("text"))).toBe("text")
    expect(await finalResult(null)).toBeNull()
  })

  // Regression, fixed (was: the bot's exec wrapper awaited computer's
  // streaming exec, so the command never ran and the model read `{}`).
  it("lets a wrapper around a streaming tool return its result", async () => {
    const exec = tool({
      inputSchema: z.object({ command: z.string() }),
      execute: async function* () {
        yield { status: "running" }
        yield { status: "done", stdout: "hello\n" }
      },
    })
    // As the bot wraps it: same tool, its own execute.
    const run = exec.execute!.bind(exec)
    const wrapped = {
      ...exec,
      execute: async (input: { command: string }, options: never) =>
        finalResult(run(input, options)),
    }
    const registration = adaptTool("exec", wrapped as never, { replaySafe: () => false })!
    const result = await registration.execute(
      { command: "echo hello" },
      { callId: "c1", details: async () => {} } as never,
      { abortSignal: new AbortController().signal } as never
    )
    expect(result.details).toEqual({ status: "done", stdout: "hello\n" })
    expect(JSON.stringify(result.output)).toContain("hello")
  })
})
