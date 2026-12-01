/**
 * Worker の env のうち、この app が読む binding。package は Workers の型を持たないので、生成型でなく
 * 使う面だけを書く（Durable Object の binding は `getByName` と stub の `status()` だけを使う）。
 *
 * `wrangler.jsonc` と食い違っていないかは、mount する Worker の `test/env.types.ts` が生成型と突き合わせて検査する。
 */
export interface BotAppEnv {
  BOT: {
    getByName: (name: string) => { status: () => Promise<BotStatus> };
  };
}

interface BotStatus {
  state: "idle" | "connecting" | "connected" | "stopped";
  hasSession: boolean;
  lastReceivedAt: number | null;
}
