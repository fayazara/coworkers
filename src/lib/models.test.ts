import { describe, expect, it } from "vitest"
import {
  DEFAULT_MODEL_SETTINGS,
  MODELS,
  currentModel,
  PROVIDERS,
  formatContext,
  formatPrice,
  isModelId,
  modelInfo,
  modelName,
  providerOf,
} from "./models"

describe("catalog", () => {
  it("has unique model and provider ids", () => {
    expect(new Set(MODELS.map((m) => m.id)).size).toBe(MODELS.length)
    expect(new Set(PROVIDERS.map((p) => p.id)).size).toBe(PROVIDERS.length)
  })

  it("lists at least one model for every provider", () => {
    for (const p of PROVIDERS) {
      expect(MODELS.some((m) => m.provider === p.id), p.id).toBe(true)
    }
  })

  it.each(MODELS.map((m) => [m.id, m] as const))(
    "%s is a valid id of its own provider with sane numbers",
    (id, m) => {
      expect(isModelId(id)).toBe(true)
      expect(providerOf(id)).toBe(m.provider)
      expect(m.context).toBeGreaterThan(0)
      if (m.price) {
        expect(m.price[0]).toBeGreaterThanOrEqual(0)
        expect(m.price[1]).toBeGreaterThanOrEqual(0)
      }
    }
  )

  it("uses the gateway's dotted spelling for versions", () => {
    // `claude-sonnet-5-5` is not an id the gateway knows.
    for (const m of MODELS.filter((m) => m.provider === "anthropic")) {
      expect(m.id).toMatch(/\d\.\d/)
    }
  })

  it("defaults to the deployment's models with fallback on", () => {
    expect(DEFAULT_MODEL_SETTINGS).toEqual({
      chat: null,
      background: null,
      fallback: true,
    })
  })
})

describe("providerOf", () => {
  it.each([
    ["@cf/meta/llama-4", "workers-ai"],
    ["@cf/anything", "workers-ai"],
    ["anthropic/claude-new", "anthropic"],
    ["openai/gpt-9", "openai"],
    ["google/gemini-x", "google"],
    ["xai/grok-9", "xai"],
    ["dynamic/my-route", null],
    ["mistral/large", null],
    ["Anthropic/claude", null],
    ["", null],
    ["workers-ai/x", "workers-ai"],
  ] as const)("%j → %j", (id, want) => {
    expect(providerOf(id)).toBe(want)
  })
})

describe("modelInfo and modelName", () => {
  it("finds catalog models by exact id", () => {
    expect(modelInfo("anthropic/claude-sonnet-5.5")?.name).toBe("Claude Sonnet 5.5")
    expect(modelInfo("anthropic/claude-sonnet-5-5")).toBeUndefined()
    expect(modelInfo("")).toBeUndefined()
  })

  it.each([
    ["anthropic/claude-opus-5.5", "Claude Opus 5.5"],
    ["@cf/zai-org/glm-5.3", "GLM 5.3"],
    ["@cf/meta/llama-9", "meta/llama-9"],
    ["openai/gpt-unknown", "openai/gpt-unknown"],
    ["dynamic/route", "dynamic/route"],
  ])("%j is shown as %j", (id, want) => {
    expect(modelName(id)).toBe(want)
  })
})

describe("isModelId", () => {
  it.each([
    "@cf/meta/llama-3.1-8b-instruct",
    "@cf/openai/gpt-oss-120b",
    "anthropic/claude-sonnet-5.5",
    "openai/gpt-6.1-sol",
    "dynamic/support",
    "google/gemini-3.8-flash:thinking",
    "a/b/c",
    "Provider/Model",
    "workers-ai/@cf/meta/llama",
  ])("accepts %j", (id) => {
    expect(isModelId(id)).toBe(true)
  })

  it.each([
    "",
    "gpt-4",
    "@cf/",
    "@cf/llama",
    "/model",
    "anthropic/",
    "anthropic//claude",
    "anthropic/claude sonnet",
    " anthropic/claude",
    "anthropic/claude\n",
    "-x/model",
    "https://evil.example/model",
    "../etc/passwd",
  ])("rejects %j", (id) => {
    expect(isModelId(id)).toBe(false)
  })
})

describe("formatContext", () => {
  it.each([
    [1_000, "1K"],
    [8_192, "8K"],
    [128_000, "128K"],
    [262_144, "262K"],
    [1_000_000, "1M"],
    [1_048_576, "1M"],
    [1_050_000, "1.1M"],
    [2_000_000, "2M"],
    [10_485_760, "10.5M"],
  ])("%d tokens → %s", (tokens, want) => {
    expect(formatContext(tokens)).toBe(want)
  })
})

describe("formatPrice", () => {
  it.each([
    [[2, 10], "$2 in · $10 out per 1M"],
    [[0.3, 1.2], "$0.30 in · $1.20 out per 1M"],
    [[1.32, 3.96], "$1.32 in · $3.96 out per 1M"],
    [[0, 0], "$0 in · $0 out per 1M"],
    [[0.1, 0.5], "$0.10 in · $0.50 out per 1M"],
  ] as [[number, number], string][])("%j → %s", (price, want) => {
    expect(formatPrice(price)).toBe(want)
  })
})

describe("currentModel", () => {
  it("swaps a retired Workers AI model for its replacement", () => {
    expect(currentModel("@cf/zai-org/glm-5.3-flash")).toBe(
      "@cf/google/gemma-4-26b-a4b-it"
    )
    expect(currentModel("@cf/deepseek-ai/deepseek-v4-pro-0813")).toBe(
      "@cf/zai-org/glm-5.3"
    )
  })

  it("leaves every other id alone", () => {
    for (const id of ["@cf/zai-org/glm-5.3", "anthropic/claude-opus-5.5", "dynamic/x"])
      expect(currentModel(id)).toBe(id)
  })

  it("offers no retired model in the catalog", () => {
    for (const m of MODELS) expect(currentModel(m.id)).toBe(m.id)
  })
})
