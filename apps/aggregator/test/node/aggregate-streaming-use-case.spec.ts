import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test } from "vitest";

import type { Db } from "../../src/libs/db";

import { BasinSqlClient } from "../../src/client/basin-sql-client";
import { AggregationRunRepository } from "../../src/repository/aggregation-run-repository";
import { StreamingIntervalRepository } from "../../src/repository/streaming-interval-repository";
import { StreamingIntervalService } from "../../src/service/streaming-interval-service";
import { AggregateStreamingUseCase } from "../../src/use-case/aggregate-streaming-use-case";
import { guildCreatesHandler } from "./basin";
import { createTestDb } from "./db";

const endpoint =
  "https://api.sql.cloudflarestorage.com/api/v1/accounts/account/basin-sql/query/bucket";

const basin = setupServer();

beforeAll(() => {
  basin.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  basin.resetHandlers();
});

afterAll(() => {
  basin.close();
});

function createUseCase(db: Db) {
  return new AggregateStreamingUseCase({
    db,
    basin: new BasinSqlClient({ accountId: "account", bucket: "bucket", token: "token" }),
    runs: new AggregationRunRepository({ db }),
    intervals: new StreamingIntervalRepository({ db }),
    streamings: new StreamingIntervalService(),
  });
}

// 各行は同じ session の dispatch で、順に seq を振る。payload は Basin が json の列を返す形の文字列にする。
function rows(updates: { received_at: string; activities: unknown[] }[]) {
  return HttpResponse.json({
    success: true,
    errors: [],
    result: {
      rows: updates.map((update, index) => ({
        user_id: "alice",
        received_at: update.received_at,
        session_id: "session",
        seq: index,
        payload: JSON.stringify({ status: "online", activities: update.activities }),
      })),
    },
  });
}

// 実データの Twitch の activity の形（必要な field だけ）。
const twitch = {
  type: 1,
  name: "Twitch",
  url: "https://www.twitch.tv/alice",
  details: "ランク回す",
};
const spotify = { type: 2, name: "Spotify", sync_id: "track" };
// URL の無い type 1。schema の通り name を key にする。
const urlless = { type: 1, name: "Twitch" };

describe("AggregateStreamingUseCase", () => {
  test("activities の type 1 を配信ごとの区間にして書き、次の回で続きを延ばす", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([
          { received_at: "2026-10-19T00:10:00.000Z", activities: [twitch, spotify] },
          {
            received_at: "2026-10-19T00:50:00.000Z",
            activities: [{ ...twitch, details: "雑談" }, urlless],
          },
        ]),
      ),
    );
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () => rows([])),
    );

    // Act
    const result = await createUseCase(db).execute({
      now: new Date("2026-10-19T02:30:00Z"),
      delayMinutes: 15,
    });

    // Assert
    expect(result.unwrap()).toStrictEqual({
      from: new Date("2026-10-19T01:00:00Z"),
      to: new Date("2026-10-19T02:00:00Z"),
    });
    const intervals = await db.query.streamingIntervals.findMany({
      orderBy: (t, { asc }) => [asc(t.startedAt)],
    });
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
      {
        userId: "alice",
        streamingKey: "Twitch",
        url: null,
        name: "Twitch",
        details: null,
        startedAt: new Date("2026-10-19T00:50:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
    ]);
    expect(
      await db.query.aggregationRuns.findFirst({
        where: (t, { eq }) => eq(t.name, "streaming_intervals"),
      }),
    ).toMatchObject({ processedUntil: new Date("2026-10-19T02:00:00Z") });
  });

  test("同じ url の配信でも、ゲーム（state）が替わると区間を切る", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([
          {
            received_at: "2026-10-19T00:10:00.000Z",
            activities: [{ ...twitch, state: "Apex Legends" }],
          },
          {
            received_at: "2026-10-19T00:40:00.000Z",
            activities: [{ ...twitch, state: "VALORANT" }],
          },
        ]),
      ),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(
      await db.query.streamingIntervals.findMany({ orderBy: (t, { asc }) => [asc(t.startedAt)] }),
    ).toStrictEqual([
      {
        userId: "alice",
        streamingKey: '["https://www.twitch.tv/alice","Apex Legends"]',
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:40:00Z"),
      },
      {
        userId: "alice",
        streamingKey: '["https://www.twitch.tv/alice","VALORANT"]',
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:40:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
  });

  test("state の無い配信は url だけを key にして、次の回で同じ url が来れば前の区間を続ける", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [twitch] }]),
      ),
    );
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([
          { received_at: "2026-10-19T01:10:00.000Z", activities: [{ ...twitch, details: "雑談" }] },
        ]),
      ),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T02:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(await db.query.streamingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
    ]);
  });

  test("Basin の行が LIMIT の上限に達したら、続きのページも読んで区間をつなぐ", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const firstPage = Array.from({ length: 10_000 }, (_, index) => ({
      received_at: new Date(Date.parse("2026-10-19T00:00:00Z") + index).toISOString(),
      activities: [twitch],
    }));
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, async ({ request }) => {
        const body = await request.text();
        return body.includes("received_at > '2026-10-19T00:00:09.999Z'")
          ? rows([{ received_at: "2026-10-19T00:59:00.000Z", activities: [] }])
          : rows(firstPage);
      }),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(await db.query.streamingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:00:00Z"),
        endedAt: new Date("2026-10-19T00:59:00Z"),
      },
    ]);
  });

  test("集計の途中でほかの実行が同じ時間を書いたら、何も書かずに AggregationRunConflictError を返す", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const now = new Date("2026-10-19T01:30:00Z");
    let overlapped = false;
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, async () => {
        if (overlapped) {
          return rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [twitch] }]);
        }

        // 最初の実行が処理済みの上限時刻を読んだ後、書く前に、重なった cron が同じ時間を集計し終える。
        overlapped = true;
        await createUseCase(db).execute({ now, delayMinutes: 15 });
        // 最初の実行が書いたら区間が残るよう、重なった cron と違う activity を返す。
        return rows([{ received_at: "2026-10-19T00:20:00.000Z", activities: [urlless] }]);
      }),
    );

    // Act
    const result = await createUseCase(db).execute({ now, delayMinutes: 15 });

    // Assert
    expect(result).toMatchObject({ error: { _tag: "AggregationRunConflictError" } });
    expect(await db.query.streamingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
  });

  test("つなぎ直したときの GUILD_CREATE に載っている user の区間は切らずに続け、載っていない user の区間は閉じる", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([
        {
          receivedAt: "2026-10-19T00:20:00.000Z",
          presences: [{ user: { id: "alice" }, status: "online", activities: [twitch] }],
        },
        {
          receivedAt: "2026-10-19T00:40:00.000Z",
          presences: [{ user: { id: "bob" }, status: "online", activities: [] }],
        },
      ]),
      http.post(endpoint, () =>
        rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [twitch] }]),
      ),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(await db.query.streamingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:40:00Z"),
      },
    ]);
  });
});
