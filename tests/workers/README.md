# Durable Object integration tests

The real `BotAgent` and `UserHub` run in workerd with SQLite storage, and
Pi's real loop runs on a scripted model. Run them from the repo root:

```sh
pnpm test:workers
```

The unit tests (`pnpm test`) run in Node. These run in the Workers runtime
with `@cloudflare/vitest-plugin`, on the root's vitest, with their own
`vitest.config.ts`. They are not a workspace package: `cf build` reads every
workspace package as a candidate app, and it cannot pick one from three.

## How it is wired

- **`entry.ts`** is the Worker these tests run. `src/server.ts` imports
  TanStack Start's SSR entry, which needs the Start Vite plugin, so the
  tests use this entry instead. It exports the same Durable Object and
  entrypoint classes and routes `/agents/*` with `routeAgentRequest`. It
  does no Access check, so tests run as any user id they choose.
- **Bindings** are set in `vitest.config.ts` and match `cloudflare.config.ts`
  with `COWORKERS_CONTAINER=off`. The remote-only bindings are handled as
  follows:
  - `AI` is the scripted model in `fake-ai.ts`. `entry.ts` passes it into
    the env of `BotAgent` and `UserHub` by subclassing them. Miniflare 5
    has no local AI binding and no wrapped bindings, and an RPC service
    binding cannot carry the `AbortSignal` Pi passes to `AI.run`.
    `agents/models/pi-ai` sends Workers AI models an OpenAI
    chat-completions body through `env.AI.run(...)`, so the fake answers
    with chat-completions JSON. No source change was needed.
  - `BROWSER` is a Fetcher that answers 503. BotAgent's constructor
    requires one.
  - The container, `SEND_EMAIL` and the secrets are left out.
- **The fake model** reads the newest user message:
  - `[[call <tool> <json>]]` makes one tool call.
  - `[[slow <ms>]]` waits before answering. Aborting the request cancels
    the wait.
  - Any other message gets `Echo: <text>`.
  - After a tool result, the model answers `Tool result: <result>`.
  - Every request is recorded in `calls`.
- **`test/helpers.ts`** has `ChatClient`, which works like the browser
  does. It opens a WebSocket through the Worker, applies `bot-thread`
  frames as `use-bot-thread.ts` does, and calls `@callable()` methods over
  the agents RPC protocol.

## Regressions

`test/startup.test.ts` covers two bugs this layer found, each of which
stopped every new bot from starting: the scripts' host module was named
`ws:apps` (`@cloudflare/computer` 0.11 accepts only `codemode:*`), and Pi
opened before `onStart` had created the thread's tables.
