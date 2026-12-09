import { createClient } from "@libsql/client";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test } from "vitest";

import type { Db } from "../../src/libs/db";

import { BasinSqlClient } from "../../src/client/basin-sql-client";
import { AggregationRunRepository } from "../../src/repository/aggregation-run-repository";
import { WatchingIntervalRepository } from "../../src/repository/watching-interval-repository";
import { WatchingIntervalService } from "../../src/service/watching-interval-service";
import { AggregateWatchingUseCase } from "../../src/use-case/aggregate-watching-use-case";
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
  return new AggregateWatchingUseCase({
    db,
    basin: new BasinSqlClient({ accountId: "account", bucket: "bucket", token: "token" }),
    runs: new AggregationRunRepository({ db }),
    intervals: new WatchingIntervalRepository({ db }),
    watchings: new WatchingIntervalService(),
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

const episode1 = {
  type: 3,
  name: "YouTube",
  application_id: "880218394199220334",
  details: "Episode 1",
  state: "Channel",
};
const episode2 = { ...episode1, details: "Episode 2" };
const party = { type: 3, name: "Watch Party" };
const valorant = { type: 0, name: "VALORANT", application_id: "700136079562375258" };

describe("AggregateWatchingUseCase", () => {
  test("activities の type 3 を作品ごとの区間にして書き、次の回で続きを延ばす", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([
          { received_at: "2026-10-19T00:10:00.000Z", activities: [episode1, valorant] },
          { received_at: "2026-10-19T00:40:00.000Z", activities: [episode2, party] },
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
    const intervals = await db.query.watchingIntervals.findMany({
      orderBy: (t, { asc }) => [asc(t.startedAt), asc(t.watchingKey)],
    });
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        watchingKey: '["880218394199220334","Episode 1"]',
        applicationId: "880218394199220334",
        name: "YouTube",
        details: "Episode 1",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:40:00Z"),
      },
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:40:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
      {
        userId: "alice",
        watchingKey: '["880218394199220334","Episode 2"]',
        applicationId: "880218394199220334",
        name: "YouTube",
        details: "Episode 2",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:40:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
    ]);
    expect(
      await db.query.aggregationRuns.findFirst({
        where: (t, { eq }) => eq(t.name, "watching_intervals"),
      }),
    ).toMatchObject({ processedUntil: new Date("2026-10-19T02:00:00Z") });
  });

  test("同じ session_id・seq の dispatch が 2 回届いたら、最初の 1 回だけで区間を作る", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    // Basin SQL の重複を除く SQL をそのまま流すため、discord.events_v1 を SQLite に作る。
    const events = createClient({ url: "file::memory:" });
    onTestFinished(() => events.close());
    await events.executeMultiple(`
      ATTACH DATABASE ':memory:' AS discord;
      CREATE TABLE discord.events_v1 (
        user_id TEXT, received_at TEXT, session_id TEXT, seq INTEGER, payload TEXT,
        type TEXT DEFAULT 'PRESENCE_UPDATE', __ingest_ts TEXT DEFAULT '2026-10-19T00:00:00.000Z'
      );
      INSERT INTO discord.events_v1 (user_id, received_at, session_id, seq, payload) VALUES
        ('alice', '2026-10-19T00:10:00.000Z', 'session', 1, '{"activities":[${JSON.stringify(party)}]}'),
        ('alice', '2026-10-19T00:20:00.000Z', 'session', 2, '{"activities":[]}'),
        ('alice', '2026-10-19T00:30:00.000Z', 'session', 1, '{"activities":[${JSON.stringify(party)}]}');
    `);
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, async ({ request }) => {
        const body = await request.json();

        if (typeof body !== "object" || body === null || !("query" in body)) {
          throw new Error("The Basin request has no query");
        }
        const result = await events.execute(String(body.query));
        return HttpResponse.json({ success: true, result: { rows: result.rows } });
      }),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(await db.query.watchingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:20:00Z"),
      },
    ]);
  });

  test("Basin SQL が失敗したら、区間も処理済みの上限時刻も前の回のまま BasinSqlResponseError を返す", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [party] }]),
      ),
    );
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });
    basin.use(
      guildCreatesHandler([]),
      http.post(endpoint, () =>
        HttpResponse.json(
          { success: false, errors: [{ code: 1, message: "down" }] },
          { status: 500 },
        ),
      ),
    );

    // Act
    const result = await createUseCase(db).execute({
      now: new Date("2026-10-19T02:30:00Z"),
      delayMinutes: 15,
    });

    // Assert
    expect(result).toMatchObject({ error: { _tag: "BasinSqlResponseError" } });
    expect(await db.query.watchingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
    expect(await db.query.aggregationRuns.findMany()).toMatchObject([
      { name: "watching_intervals", processedUntil: new Date("2026-10-19T01:00:00Z") },
    ]);
  });

  test("Basin の行が LIMIT の上限に達したら、続きのページも読んで区間をつなぐ", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const firstPage = Array.from({ length: 10_000 }, (_, index) => ({
      received_at: new Date(Date.parse("2026-10-19T00:00:00Z") + index).toISOString(),
      activities: [party],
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
    expect(await db.query.watchingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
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
          return rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [party] }]);
        }

        // 最初の実行が処理済みの上限時刻を読んだ後、書く前に、重なった cron が同じ時間を集計し終える。
        overlapped = true;
        await createUseCase(db).execute({ now, delayMinutes: 15 });
        // 最初の実行が書いたら区間が残るよう、重なった cron と違う activity を返す。
        return rows([{ received_at: "2026-10-19T00:20:00.000Z", activities: [episode1] }]);
      }),
    );

    // Act
    const result = await createUseCase(db).execute({ now, delayMinutes: 15 });

    // Assert
    expect(result).toMatchObject({ error: { _tag: "AggregationRunConflictError" } });
    expect(await db.query.watchingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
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
          presences: [{ user: { id: "alice" }, status: "online", activities: [episode1] }],
        },
        {
          receivedAt: "2026-10-19T00:40:00.000Z",
          presences: [{ user: { id: "bob" }, status: "online", activities: [] }],
        },
      ]),
      http.post(endpoint, () =>
        rows([{ received_at: "2026-10-19T00:10:00.000Z", activities: [episode1] }]),
      ),
    );

    // Act
    await createUseCase(db).execute({ now: new Date("2026-10-19T01:30:00Z"), delayMinutes: 15 });

    // Assert
    expect(await db.query.watchingIntervals.findMany()).toStrictEqual([
      {
        userId: "alice",
        watchingKey: '["880218394199220334","Episode 1"]',
        applicationId: "880218394199220334",
        name: "YouTube",
        details: "Episode 1",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:40:00Z"),
      },
    ]);
  });
});
