import { Hono } from "hono";

import type { HonoEnv } from "../app";

// Bot は 1 つなので、Gateway に繋ぐ Durable Object も 1 つだけ使う。
export const healthRoute = new Hono<HonoEnv>().get("/", async (c) =>
  c.json(await c.env.BOT.getByName("default").status()),
);
