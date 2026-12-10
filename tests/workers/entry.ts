// Test-only Worker entry. src/server.ts imports TanStack Start's SSR entry,
// which needs the Start Vite plugin; the Durable Objects do not. This entry
// exports the same Durable Object and entrypoint classes and routes
// /agents/* like the real one, without auth (tests are the "demo" user).
//
// BotAgent and UserHub are the real classes with two bindings swapped:
// `env.AI` is the scripted fake from fake-ai.ts, and `env.BROWSER` (Browser
// Run, remote-only; BotAgent's constructor needs a Fetcher) answers 503. Miniflare 5 has no local AI binding
// and no wrapped bindings, and an RPC service binding cannot carry the
// AbortSignal Pi passes to `AI.run`, so the fake is swapped in here, in
// the Durable Object's own isolate.
import { routeAgentRequest } from "agents"
import { BotAgent as RealBotAgent } from "../../src/agents/bot-agent"
import { UserHub as RealUserHub } from "../../src/agents/user-hub"
import { createFakeAI } from "./fake-ai"

export { WorkspaceServiceProxy } from "../../src/agents/bot-agent"
export { WorkspaceProxy } from "@cloudflare/computer"
export { AppBinding, AppLive } from "../../src/agents/apps-runtime"
export { OAuthStore } from "../../src/mcp/oauth-store"
export { EmailDirectory } from "../../src/agents/email-directory"
export { CodemodeRuntime } from "agents/browser"

const offlineBrowser = {
  fetch: async () =>
    new Response("Browser Run is not available in tests", { status: 503 }),
  connect() {
    throw new Error("Browser Run is not available in tests")
  },
}

function withTestBindings(env: Env): Env {
  return {
    ...env,
    AI: createFakeAI() as unknown as Env["AI"],
    BROWSER: offlineBrowser as unknown as Env["BROWSER"],
  }
}

/** The bot under test: the real class with the test bindings. */
export class BotAgent extends RealBotAgent {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, withTestBindings(env))
  }
}

export class UserHub extends RealUserHub {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, withTestBindings(env))
  }
}

export default {
  async fetch(request: Request, env: Env) {
    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    )
  },
} satisfies ExportedHandler<Env>
