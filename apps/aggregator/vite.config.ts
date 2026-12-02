import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      test: {
        // @cloudflare/vitest-plugin は vitest を peer として catalog の版で読む。vite-plus が同梱する vitest（vp test）
        // で走らせると 2 つの vitest が混ざり "Vitest failed to find the runner" で落ちるので、catalog の vitest で走らせる。
        // @cloudflare/vitest-plugin が fs で読む wrangler.jsonc と、test/node/db.ts が fs で読む migration は Vitest の記録に
        // 入らないので、TEST_AFFECTED_ARGS を受けず全件流す。
        command: "vitest run",
      },
    },
  },
});
