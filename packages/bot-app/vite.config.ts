import { defineConfig } from "vite-plus";
import { configDefaults } from "vite-plus/test/config";

export default defineConfig({
  test: {
    // CI の --changed は module graph をたどって絞るが、依存と TS・tool の版はそこに入らないので、変わったら全件流す。
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/bun.lock",
      "**/bunfig.toml",
      "**/tsconfig*.json",
      "**/mise.toml",
      "**/mise.lock",
    ],
  },
  run: {
    tasks: {
      test: {
        // TEST_AFFECTED_ARGS を cache.env に書くことが、この package を絞る印になる（vp は cache.env に無い env を task に
        // 渡さない）。テストが fs で読むファイルは Vitest の記録に入らないので、fs を読む package には付けない。
        command: "vp test $TEST_AFFECTED_ARGS",
        // Vitest は実行のたびに node_modules/.vite の下の結果 cache を書き換える。その file を
        // 追跡すると、Vite Task が実行を cache しなくなる。
        cache: {
          env: ["TEST_AFFECTED_ARGS"],
          input: [{ auto: true }, "!**/node_modules/.vite/**"],
        },
      },
    },
  },
});
