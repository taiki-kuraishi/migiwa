import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, assert, describe, expect, test, vi } from "vitest";

import type { BotObject } from "../src/bot-object";

import { slowSendThreshold } from "../src/bot-object/constants";
import { EventStreamClient } from "../src/client/event-stream-client";
import { GatewayStateRepository } from "../src/repository/gateway-state-repository";
import { gatewayHost, mockDiscord, resumeHost } from "./mock-discord";
import { network } from "./network";

// Gateway の往復は workerd の中の実時間で進み、再接続は backoff（最大 1 秒）や op 9 の待ち（最大 5 秒）を挟む。
const poll = { timeout: 10_000, interval: 20 };

let currentBot: DurableObjectStub<BotObject> | null = null;
let stopDiscord = () => {};

async function waitForState(args: { bot: DurableObjectStub<BotObject>; state: string }) {
  await vi.waitFor(async () => {
    const status = await args.bot.status();
    expect(status.state).toBe(args.state);
  }, poll);
}

// テストごとに別の Durable Object を使い、前のテストの socket や alarm と混ざらないようにする。
// mock の socket はその DO の I/O なので、テストから送る・閉じるときは runInDurableObject の中で行う。
function createBot() {
  currentBot = env.BOT.get(env.BOT.idFromName(crypto.randomUUID()));
  return currentBot;
}

function useDiscord(args: Parameters<typeof mockDiscord>[0]) {
  const discord = mockDiscord(args);
  stopDiscord = discord.stop;
  network.use(...discord.handlers);
  return discord;
}

async function connect(args: Parameters<typeof mockDiscord>[0]) {
  const discord = useDiscord(args);
  const connected = createBot();
  await connected.ensureConnected();
  await waitForState({ bot: connected, state: "connected" });
  return { discord, bot: connected };
}

async function storeSession(stub: DurableObjectStub<BotObject>) {
  await runInDurableObject(stub, (_instance, state) => {
    new GatewayStateRepository({ storage: state.storage.kv }).save({
      sessionId: "stored-session",
      sequence: 42,
      resumeUrl: `wss://${resumeHost}`,
      gatewayUrl: `wss://${gatewayHost}`,
    });
  });
}

// 前のテストの bot が再接続で本物の Discord へ出ていかないよう、止まったのを見届けてから handler を外す。
afterEach(async () => {
  if (currentBot !== null) {
    await runInDurableObject(currentBot, () => {
      stopDiscord();
    });
    await waitForState({ bot: currentBot, state: "stopped" });
    currentBot = null;
  }
  stopDiscord = () => {};
  vi.restoreAllMocks();
  network.resetHandlers();
});

describe("bot の起動", () => {
  test("bot token を読めなければ、log に出して何もしない", async () => {
    // Arrange
    const errors = vi.spyOn(console, "error");
    vi.spyOn(env.DISCORD_BOT_TOKEN, "get").mockRejectedValue(new Error("Secret not found"));
    // 接続しないので、片付けで止まるのを待つ createBot() を使わない。
    const bot = env.BOT.get(env.BOT.idFromName(crypto.randomUUID()));

    // Act
    await bot.ensureConnected();

    // Assert
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Failed to read the bot token",
        error: expect.objectContaining({ _tag: "BotTokenReadError" }),
      }),
    );
    const status = await bot.status();
    expect(status.state).toBe("idle");
  });
});

describe("dispatch の記録", () => {
  test.each([
    {
      t: "MESSAGE_CREATE",
      d: { id: "message", guild_id: "guild", channel_id: "channel", author: { id: "author" } },
      ids: { guild_id: "guild", channel_id: "channel", user_id: "author" },
    },
    {
      t: "GUILD_CREATE",
      d: { id: "guild", members: [{ user: { id: "member" } }] },
      ids: { guild_id: "guild", channel_id: null, user_id: null },
    },
    {
      t: "GUILD_SCHEDULED_EVENT_CREATE",
      d: { id: "scheduled-event", guild_id: "guild", channel_id: "channel" },
      ids: { guild_id: "guild", channel_id: "channel", user_id: null },
    },
    {
      t: "CHANNEL_CREATE",
      d: { id: "channel", guild_id: "guild" },
      ids: { guild_id: "guild", channel_id: "channel", user_id: null },
    },
    {
      t: "THREAD_MEMBERS_UPDATE",
      d: { id: "thread", guild_id: "guild", added_members: [{ user_id: "member" }] },
      ids: { guild_id: "guild", channel_id: "thread", user_id: null },
    },
    {
      t: "MESSAGE_REACTION_ADD",
      d: { user_id: "reactor", member: { user: { id: "member" } }, message_id: "message" },
      ids: { guild_id: null, channel_id: null, user_id: "reactor" },
    },
    {
      t: "INTERACTION_CREATE",
      d: { id: "interaction", member: { user: { id: "member" } } },
      ids: { guild_id: null, channel_id: null, user_id: "member" },
    },
    {
      t: "PRESENCE_UPDATE",
      d: { user: { id: "user" }, guild_id: "guild" },
      ids: { guild_id: "guild", channel_id: null, user_id: "user" },
    },
  ])("$t を、配列の外の ID を持つ record として stream に送る", async ({ t, d, ids }) => {
    // Arrange
    const sent = vi.spyOn(env.EVENTS, "send").mockResolvedValue(undefined);
    const connected = await connect({ sessionId: "session-record" });

    // Act
    await runInDurableObject(connected.bot, () => {
      connected.discord.send({ op: 0, t, s: 2, d });
    });

    // Assert
    await vi.waitFor(() => {
      expect(sent.mock.calls.at(-1)?.[0]).toEqual([
        {
          received_at: expect.any(Number),
          type: t,
          session_id: "session-record",
          seq: 2,
          ...ids,
          payload: d,
        },
      ]);
    }, poll);
  });

  test("stream が拒んだ行を log に出し、後続行を送っても拒まれた行の手前から RESUME する", async () => {
    // Arrange
    const errors = vi.spyOn(console, "error");
    const sent = vi.spyOn(env.EVENTS, "send").mockResolvedValue(undefined);
    const connected = await connect({ sessionId: "session-send-failure" });
    sent.mockRejectedValueOnce(new Error("stream unavailable"));

    // Act
    await runInDurableObject(connected.bot, () => {
      connected.discord.send({ op: 0, t: "TYPING_START", s: 2, d: { user_id: "user-1" } });
      connected.discord.send({ op: 0, t: "TYPING_START", s: 3, d: { user_id: "user-2" } });
    });
    await vi.waitFor(() => {
      expect(sent.mock.calls.at(-1)?.[0]).toMatchObject([{ seq: 3, user_id: "user-2" }]);
    }, poll);
    await runInDurableObject(connected.bot, () => {
      connected.discord.send({ op: 7, d: null });
    });

    // Assert
    await waitForState({ bot: connected.bot, state: "connected" });
    expect(connected.discord.connections[1]?.frames[0]).toMatchObject({
      op: 6,
      d: { session_id: "session-send-failure", seq: 1 },
    });
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Failed to record a dispatch",
        sequence: 2,
        error: expect.objectContaining({ _tag: "EventSendError" }),
      }),
    );
  });

  test("10 秒を過ぎてから stream が受け付けた dispatch は、遅いことを warn に出す", async () => {
    // Arrange
    const logged: unknown[] = [];
    vi.spyOn(console, "warn").mockImplementation((entry) => logged.push(entry));
    const sent = vi.spyOn(env.EVENTS, "send").mockResolvedValue(undefined);
    const connected = await connect({ sessionId: "session-slow-send" });
    let accepted = false;
    sent.mockImplementationOnce(async () => {
      await scheduler.wait(slowSendThreshold + 500);
      accepted = true;
    });

    // Act
    await runInDurableObject(connected.bot, () => {
      connected.discord.send({ op: 0, t: "TYPING_START", s: 2, d: { user_id: "user-1" } });
    });

    // Assert
    await vi.waitFor(
      () => {
        expect(accepted).toBe(true);
      },
      { ...poll, timeout: 15_000 },
    );
    // Send の結果を受けた後の log を待つため、DO を 1 往復させる。
    await connected.bot.status();
    expect(logged).toEqual([
      {
        message: "Recording a dispatch is slow",
        type: "TYPING_START",
        sequence: 2,
        waitedMs: slowSendThreshold,
      },
    ]);
  });

  test("type の無い dispatch は送らずに log に出す", async () => {
    // Arrange
    const errors = vi.spyOn(console, "error");
    const connected = await connect({ sessionId: "session-invalid" });

    // Act
    await runInDurableObject(connected.bot, () => {
      connected.discord.send({ op: 0, s: 2, d: { channel_id: "channel-1" } });
    });

    // Assert
    await vi.waitFor(() => {
      expect(errors).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Failed to record a dispatch",
          sequence: 2,
          error: expect.objectContaining({ _tag: "EventRecordInvalidError", columns: ["type"] }),
        }),
      );
    }, poll);
  });
});

describe("stream が止まったとき", () => {
  test("record の送信が止まっている間も、alarm から heartbeat を送り続ける", async () => {
    // Arrange
    vi.spyOn(env.EVENTS, "send").mockImplementation(
      async () => Promise.withResolvers<undefined>().promise,
    );
    const discord = useDiscord({ sessionId: "session-stalled", heartbeatInterval: 100 });
    const bot = createBot();
    await bot.ensureConnected();
    await waitForState({ bot, state: "connected" });

    // Act
    await runInDurableObject(bot, () => {
      discord.send({ op: 0, t: "TYPING_START", s: 2, d: { user_id: "user-1" } });
    });

    // Assert
    await vi.waitFor(() => {
      const heartbeats = discord.connections[0]?.frames.filter((frame) => frame.d === 2);
      expect(heartbeats?.slice(0, 2)).toEqual([
        { op: 1, d: 2 },
        { op: 1, d: 2 },
      ]);
    }, poll);
  });
});

describe("heartbeat の送信", () => {
  test("HELLO の間隔ごとに、alarm から最後の sequence を送る", async () => {
    // Arrange
    const discord = useDiscord({ sessionId: "session-heartbeat", heartbeatInterval: 100 });

    // Act
    await createBot().ensureConnected();

    // Assert
    await vi.waitFor(() => {
      const heartbeats = discord.connections[0]?.frames.filter((frame) => frame.op === 1);
      expect(heartbeats?.slice(0, 3)).toEqual([
        { op: 1, d: 1 },
        { op: 1, d: 1 },
        { op: 1, d: 1 },
      ]);
    }, poll);
  });

  test("heartbeat に ACK が無ければ、4000 で閉じて resume URL で RESUME する", async () => {
    // Arrange
    const discord = useDiscord({
      sessionId: "session-zombie",
      heartbeatInterval: 100,
      ackHeartbeats: false,
    });

    // Act
    await createBot().ensureConnected();

    // Assert
    await vi.waitFor(() => {
      expect(discord.connections[1]?.frames[0]).toEqual({
        op: 6,
        d: { token: "test-token", session_id: "session-zombie", seq: 1 },
      });
    }, poll);
    expect(discord.connections.map((connection) => connection.host)).toEqual([
      gatewayHost,
      resumeHost,
    ]);
    expect(discord.connections[0]?.closeCodes).toEqual([4000]);
  });

  test("期限の端数を切り捨てた時刻に alarm が入っても、heartbeat を送って次の alarm を掛ける", async () => {
    // Arrange
    // 最初の heartbeat の期限は HELLO を受けた時刻 + 45001 × 0.5 で、0.5 ms の端数が付く。22 秒先なので、
    // テストの間に workerd の alarm は入らない。
    const random = vi.spyOn(Math, "random").mockReturnValue(0.5);
    const { discord, bot } = await connect({
      sessionId: "session-fraction",
      heartbeatInterval: 45_001,
    });
    random.mockRestore();
    const firesAt = await runInDurableObject(bot, async (_instance, state) =>
      state.storage.getAlarm(),
    );
    assert(firesAt !== null);

    // Act
    // workerd は alarm の時刻を整数 ms で持ち、その時刻に入った handler の Date.now() はその値を返す。
    const clock = vi.spyOn(Date, "now").mockReturnValue(firesAt);
    await runDurableObjectAlarm(bot);
    clock.mockRestore();

    // Assert
    await vi.waitFor(() => {
      expect(discord.connections[0]?.frames).toContainEqual({ op: 1, d: 1 });
    }, poll);
    const next = await runInDurableObject(bot, async (_instance, state) =>
      state.storage.getAlarm(),
    );
    expect(next).toBeGreaterThan(firesAt);
  });
});

describe("再接続", () => {
  test("Discord が socket を閉じたら、backoff の後に resume URL で RESUME する", async () => {
    // Arrange
    const connected = await connect({ sessionId: "session-closed" });
    const closedAt = Date.now();

    // Act
    await runInDurableObject(connected.bot, () => {
      connected.discord.close(4000);
    });

    // Assert
    await vi.waitFor(() => {
      expect(connected.discord.connections[1]?.frames[0]).toEqual({
        op: 6,
        d: { token: "test-token", session_id: "session-closed", seq: 1 },
      });
    }, poll);
    // 最初の backoff は 1 秒の 1/2〜1。
    expect(Date.now() - closedAt).toBeGreaterThanOrEqual(500);
    expect(connected.discord.connections[1]?.host).toBe(resumeHost);
  });
});

describe("HELLO の待ち受け", () => {
  test("HELLO が時間内に届かなければ、4000 で閉じて接続し直す", async () => {
    // Arrange
    const discord = useDiscord({ sessionId: "session-hello", helloOnFirstConnection: false });

    // Act
    await createBot().ensureConnected();

    // Assert
    // HELLO の待ちは 5 秒、その後の backoff は最大 1 秒。
    await vi.waitFor(
      () => {
        expect(discord.connections[1]?.frames[0]).toMatchObject({ op: 2 });
      },
      { ...poll, timeout: 15_000 },
    );
    expect(discord.connections[0]?.closeCodes).toEqual([4000]);
  });
});

describe("handshake の log", () => {
  test("送る IDENTIFY を、token を除いて毎回 log に出す", async () => {
    // Arrange
    const logs = vi.spyOn(console, "log");

    // Act
    await connect({ sessionId: "session-identify-log" });

    // Assert
    expect(logs).toHaveBeenCalledWith({ message: "Gateway IDENTIFY sent" });
  });
});

describe("object の再起動", () => {
  test("未確認の送信を残して object が作り直されたら、確認済み位置から再送を受け取る", async () => {
    // Arrange
    const replay = { op: 0, t: "TYPING_START", s: 2, d: { user_id: "user-1" } };
    let attempts = 0;
    const sent = vi.fn<Cloudflare.Env["EVENTS"]["send"]>(async (records) => {
      if (records[0]?.seq !== 2) {
        return undefined;
      }
      attempts += 1;

      if (attempts === 1) {
        return Promise.withResolvers<undefined>().promise;
      }
      return undefined;
    });
    // RPC binding の spy を付け直すと同じ spec 内で呼び出しを拾えないため、client に送信先を差し替える。
    const events = new EventStreamClient({ stream: { send: sent } });
    const send = events.send.bind(events);
    vi.spyOn(EventStreamClient.prototype, "send").mockImplementation(send);
    const connected = await connect({ sessionId: "session-evicted", replay: [replay] });
    await runInDurableObject(connected.bot, () => {
      connected.discord.send(replay);
    });
    await vi.waitFor(() => {
      expect(sent).toHaveBeenCalledWith([expect.objectContaining({ seq: 2, user_id: "user-1" })]);
    }, poll);

    // Act
    // Eviction helper は in-flight の処理を待つため、強制リセットで送信結果が戻らない状況を作る。
    await expect(
      runInDurableObject(connected.bot, (_instance, state) => {
        state.abort("Reset before Pipelines acknowledges the dispatch", { retryAlarm: false });
      }),
    ).rejects.toThrow();
    const restarted = env.BOT.get(connected.bot.id);
    currentBot = restarted;
    await restarted.ensureConnected();

    // Assert
    await waitForState({ bot: restarted, state: "connected" });
    expect(connected.discord.connections[1]?.frames[0]).toMatchObject({
      op: 6,
      d: { session_id: "session-evicted", seq: 1 },
    });
    expect(attempts).toBe(2);
    expect(sent).toHaveBeenLastCalledWith([expect.objectContaining({ type: "RESUMED", seq: 3 })]);
  });

  test("object の再起動前に保存した session を RESUME する", async () => {
    // Arrange
    const discord = useDiscord({ sessionId: "unused" });
    const bot = createBot();
    await storeSession(bot);

    // Act
    await bot.ensureConnected();

    // Assert
    await waitForState({ bot, state: "connected" });
    expect(discord.connections[0]?.host).toBe(resumeHost);
    expect(discord.connections[0]?.frames[0]).toEqual({
      op: 6,
      d: { token: "test-token", session_id: "stored-session", seq: 42 },
    });
  });

  test("保存した session を Discord が拒んだら、gateway URL で IDENTIFY する", async () => {
    // Arrange
    const discord = useDiscord({ sessionId: "session-new", resumable: false });
    const bot = createBot();
    await storeSession(bot);

    // Act
    await bot.ensureConnected();

    // Assert
    await waitForState({ bot, state: "connected" });
    expect(discord.connections.map((connection) => connection.host)).toEqual([
      resumeHost,
      gatewayHost,
    ]);
    expect(discord.connections[1]?.frames[0]).toMatchObject({ op: 2, d: { token: "test-token" } });
  });
});
