import { Hono } from "hono";

import type { BotAppEnv } from "./env";

import { healthRoute } from "./routes/health";

// メソッドチェーンを崩して文で並べると `AppType` の型が壊れるので繋いだままにする。
export const createApp = () => new Hono<HonoEnv>().route("/health", healthRoute);

export type AppType = ReturnType<typeof createApp>;

export interface HonoEnv {
  Bindings: BotAppEnv;
}
