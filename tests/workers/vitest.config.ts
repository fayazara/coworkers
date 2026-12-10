import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"
import { cloudflareTest } from "@cloudflare/vitest-plugin"
import agents from "agents/vite"

const src = fileURLToPath(new URL("../../src", import.meta.url))
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

const sqlite = (className: string) => ({ className, useSQLite: true })

/**
 * Durable Object integration tests: the real BotAgent and UserHub in
 * workerd with SQLite storage. Bindings mirror cloudflare.config.ts with
 * COWORKERS_CONTAINER=off; the remote-only ones are stubbed (AI) or left
 * out (BROWSER, the container, Email Routing's API). AI is a scripted fake
 * that entry.ts puts in the Durable Objects' env (see fake-ai.ts).
 */
export default defineConfig({
  resolve: {
    alias: [{ find: /^@\//, replacement: `${src}/` }],
  },
  plugins: [
    // TC39 decorators for @callable(), as in vite.config.ts.
    agents(),
    cloudflareTest({
      main: here("./entry.ts"),
      miniflare: {
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        durableObjects: {
          UserHub: sqlite("UserHub"),
          BotAgent: sqlite("BotAgent"),
          AppLive: sqlite("AppLive"),
          OAuthStore: sqlite("OAuthStore"),
          EmailDirectory: sqlite("EmailDirectory"),
        },
        bindings: {
          QUICK_ACTION_ENGINE: "kitesurf",
          BROWSER_RUN_ACCOUNT_ID: "",
          ACCOUNT_ID: "",
          MODEL: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
          FALLBACK_MODEL: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
          BACKGROUND_MODEL: "",
          AI_GATEWAY_ID: "",
          ACCESS_TEAM_DOMAIN: "",
          ACCESS_AUD: "",
          EMAIL_DOMAIN: "",
          EMAIL_ZONE_ID: "",
          WORKER_NAME: "coworkers",
          VAPID_SUBJECT: "mailto:bots@example.com",
        },
        workerLoaders: { LOADER: {} },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
