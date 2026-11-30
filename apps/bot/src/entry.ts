import { type BotAppEnv, createApp } from "@migiwa/bot-app";

import { botStub } from "./utils/bot-stub";

export { BotObject } from "./bot-object";

const app = createApp();

export default {
  fetch: async (request, env, ctx) => await app.fetch(request, env satisfies BotAppEnv, ctx),
  scheduled: async (_controller, env) => {
    await botStub(env).ensureConnected();
  },
} satisfies ExportedHandler<Cloudflare.Env>;
