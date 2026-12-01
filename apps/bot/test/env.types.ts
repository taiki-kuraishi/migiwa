import type { BotAppEnv } from "@migiwa/bot-app";

// 手書きの `BotAppEnv` が `wrangler.jsonc` から生成した `Cloudflare.Env` と食い違っていないことを `tsc` で検査する
// （実行はしない）。`BotAppEnv` は app が読む binding だけを使う面だけで書くので、名前は手書き側が生成型に
// 含まれること、型は生成型から手書きへの代入可能性を見る。逆向きは、app が読まない EVENTS・DISCORD_BOT_TOKEN と
// 使う面だけの BOT のために成り立たない。
export const botAppEnvKeysInGeneratedEnv: keyof BotAppEnv extends keyof Cloudflare.Env
  ? true
  : false = true;
export const generatedEnvCoversBotAppEnv: Cloudflare.Env extends BotAppEnv ? true : false = true;
