import { expect, test, vi } from "vite-plus/test";

import { type BotAppEnv, createApp } from "../src";

test("GET /health は、default の Durable Object の status() を返す", async () => {
  // Arrange
  const status = {
    state: "connected",
    hasSession: true,
    lastReceivedAt: 1_700_000_000_000,
  } as const;
  const getByName = vi.fn((_name: string) => ({ status: async () => status }));
  const env: BotAppEnv = { BOT: { getByName } };

  // Act
  const response = await createApp().request("/health", {}, env);

  // Assert
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(status);
  expect(getByName).toHaveBeenCalledWith("default");
});
