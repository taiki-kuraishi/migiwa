# @migiwa/bot-app

The bot Worker's Hono app, free of Cloudflare types. `apps/bot` mounts it.

## Responsibilities

- Implements: the HTTP routes, now only `GET /health`, which returns the bot Durable Object's
  `status()` (the response is described in `apps/bot/README.md`).
- Does not implement: the Durable Object, the cron, or the Gateway connection (`apps/bot`).

## Usage

`createApp()` returns the app; `AppType` is its type for `hc`. Call `app.fetch(request, env, ctx)`
with an env that satisfies `BotAppEnv` (`src/env.ts`): the bindings the app reads, written by hand
with only the methods it calls. `apps/bot/test/env.types.ts` checks it against `wrangler.jsonc`.

## Testing

```sh
bunx vp run -r test
```

The app runs on Node with a fake `BOT` binding.
