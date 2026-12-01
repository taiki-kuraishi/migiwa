import { Hono } from "hono";

import type { BotAppEnv } from "./env";

import { healthRoute } from "./routes/health";

/** Bot の HTTP routes を持つ Hono app を作る。 */
export const createApp = () => new Hono<HonoEnv>().route("/health", healthRoute);

export type AppType = ReturnType<typeof createApp>;

export interface HonoEnv {
  Bindings: BotAppEnv;
}
