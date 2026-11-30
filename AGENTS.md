# AGENTS.md

## Language

Code comments are in Japanese; code, README, commit messages, and PRs are in English.
Test names (`describe` / `test` titles) are in Japanese.
Design specs under `docs/specs/` and plans under `docs/plans/` are in Japanese;
`docs/plans/` is gitignored.

## Commits and PRs

Commit messages and PR titles follow `<gitmoji> <type>(<scope>): <summary>`
(scope optional), e.g. `✨ feat(bot): ...`; the type list is in
`.github/pull_request_template.md`.

## Package manager: Bun only

Always use Bun. Never npm, yarn, or pnpm.

## Running checks

Run lint, format, type-check, knip, and test through `vp run` so they go through
the Vite Task cache; a new root-only check goes in `vite.config.ts` `run.tasks`.
Each workspace defines the package.json script `type-check` (Workers also
`cf-typegen`) and defines `test` in its own `vite.config.ts` `run.tasks` as
`vp test`, not as a script: on Linux, fspy cannot see the reads of Bun, which
skips libc, so a Bun-run test would replay a stale cache (vite-task#777).
Workers on `@cloudflare/vitest-plugin` use `vitest run` there instead, since the
plugin targets the catalog's Vitest, not the one `vp test` bundles. The
root runs them across workspaces with `bunx vp run -r <task>`. Tests need
mise's Node on PATH (CI included): without it Vitest silently runs on Bun.
Pre-commit passes `TEST_AFFECTED_ARGS=--since-last-run` (every test runs when the
commit stages dependency or TS/tool config); CI passes `--changed origin/<base>`
on PRs and nothing on main pushes. A package opts in the way
`packages/gateway/vite.config.ts` does: `$TEST_AFFECTED_ARGS` in the `test`
command, listed in `cache.env`, not `untrackedEnv`, so a narrowed run never
replays as a full one; and the lockfile, tsconfig, and mise files in
`forceRerunTriggers`, since versions are not in the module graph. Vitest follows
only the module graph, so do not opt in a package whose test run reads files
outside it (a Worker's `wrangler.jsonc` read by `@cloudflare/vitest-plugin`, the
`@migiwa/db` migrations): it would pass without running the tests those files affect.
`bun install --frozen-lockfile --dry-run` and `bun dedupe --check` run
directly: a cache hit would skip the check itself.
Terraform checks for `infra/*` (fmt, `init -backend=false`, validate) run in
the `terraform` job of `.github/workflows/ci.yml`, not through `vp run`: that job needs only
terraform, not Bun or Node.

## TypeScript

TypeScript 7 is a native (Go) compiler. The terminal (`bunx vp run -r type-check`)
is the source of truth for types; editors need a TS 7 LSP or they show stale
semantics. The version is sourced from `workspaces.catalog`; every workspace
declares `"typescript": "catalog:"` in `peerDependencies`. Type-aware lint is
`oxlint-tsgolint`, whose version tracks TypeScript's (`7.0.2xxx` = TS 7.0.2) —
bump both together.

## Formatting & linting

Format with oxfmt and lint with oxlint; do not add Biome, Prettier, or dprint.

## Workspaces

`apps/*` are thin deploy units (one Worker each). `packages/*` are source-only
internal packages (`@migiwa/<name>`, `exports` points at `./src/*.ts`, consumed
as source, never bundled). Shared dependency versions live in `workspaces.catalog`
and are referenced as `"catalog:"`.

## Hono apps and Workers

- A Hono app lives in a package free of Cloudflare (`packages/<app>-app`, named
  `@migiwa/<app>-app`), and its Worker (`apps/<app>`) only mounts it. The
  Worker keeps `entry.ts` and the Workers-specific code outside Hono (Durable
  Objects, cron handlers). A Worker without Hono (e.g. a cron-only Worker) has
  no app package.
- The app package reads neither `Cloudflare.Env` nor the Workers global types.
  Its env type is hand-written in `src/env.ts`, covering only the bindings and
  methods the app uses. `entry.ts` passes the env as
  `app.fetch(request, env satisfies <AppEnv>, ctx)` from an
  `ExportedHandler<Cloudflare.Env>`.
- `src/app.ts` exports `createApp()`, which builds the app in a single method
  chain from `new Hono<HonoEnv>()` (do not break the chain — it preserves RPC
  type inference), and `AppType`. `HonoEnv` is defined there; routes and
  middlewares import it with `import type` (a value import creates a runtime
  cycle).
- Naming: routes end in `Route`, middlewares in `Middleware`.

## Deploy

Cloudflare Workers Builds deploys the Workers. GitHub Actions only runs checks;
do not add a deploy workflow.

## Testing

- `packages/*` (app packages included) and binding-free Workers: Vitest
  (`vp test`), imported from `vite-plus/test` so specs use the runner `vp test`
  bundles; do not add `vitest`. An app package calls its app with a fake env
  through `app.request()`. For an MCP server, drive it through the SDK's
  `InMemoryTransport` + a real client, not direct handler calls.
- Workers that touch Cloudflare bindings: `vitest` + `@cloudflare/vitest-plugin`,
  config in `vitest.config.ts` pointed at the same `wrangler.jsonc` used for
  deploy — there is no separate test config. Call the Worker through
  `exports.default.fetch()` from `cloudflare:workers`. A Worker that mounts an
  app package tests `GET /health` there and type-checks the app's env type
  against the generated `Cloudflare.Env` in `test/env.types.ts`.

## Generated code

Anything produced by a generator and committed must be registered in
`.gitattributes` with `linguist-generated=true` and never hand-edited; rerun
its generator instead. Each Worker's `worker-configuration.d.ts` comes from
`wrangler types` through its `cf-typegen` script, which runs Wrangler without
credentials (`CLOUDFLARE_API_TOKEN=` and a throwaway `XDG_CONFIG_HOME`): with
them, Wrangler fetches pipeline stream schemas and writes types that CI, which
has none, cannot reproduce. CI and lefthook regenerate it and fail on a diff.
Migrations under `packages/db/drizzle/` come from `drizzle-kit generate`
(`bunx vp run --filter @migiwa/db generate`) after a schema change; do not
write their SQL by hand. CI and lefthook regenerate them and fail on a diff or
an uncommitted file.

## Comments

Comments explain **why**, not **what**. Worth writing: external constraints (an
RFC, another system's quirk), rejected alternatives, and conditions that break
something elsewhere if changed. Do not hardcode values that rot (versions, file
lists) — point at the command that derives them, unless the value itself is the
justification (a measured latency), in which case keep it and mark the date.
