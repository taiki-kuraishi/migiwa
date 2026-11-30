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
        // Vitest は実行のたびに node_modules/.vite の下の結果 cache を書き換える。その file を
        // 追跡すると、Vite Task が実行を cache しなくなる。
        cache: { input: [{ auto: true }, "!**/node_modules/.vite/**"] },
      },
    },
  },
});
