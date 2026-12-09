import { describe, expect, onTestFinished, test } from "vitest";

import { transaction } from "../../src/libs/db";
import { StreamingIntervalRepository } from "../../src/repository/streaming-interval-repository";
import { createTestDb } from "./db";

describe("配信の区間の repository", () => {
  test("upsert は同じ user・配信・開始時刻の区間の終了時刻を延ばし、無い区間を作る", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const repository = new StreamingIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              streamingKey: "https://www.twitch.tv/alice",
              url: "https://www.twitch.tv/alice",
              name: "Twitch",
              details: "ランク回す",
              startedAt: new Date("2026-10-19T00:10:00Z"),
              endedAt: new Date("2026-10-19T01:00:00Z"),
            },
          ],
        }),
    });

    // Act
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              streamingKey: "https://www.twitch.tv/alice",
              url: "https://www.twitch.tv/alice",
              name: "Twitch",
              details: "ランク回す",
              startedAt: new Date("2026-10-19T00:10:00Z"),
              endedAt: new Date("2026-10-19T01:20:00Z"),
            },
            {
              userId: "alice",
              streamingKey: "YouTube",
              url: null,
              name: "YouTube",
              details: null,
              startedAt: new Date("2026-10-19T01:20:00Z"),
              endedAt: new Date("2026-10-19T02:00:00Z"),
            },
          ],
        }),
    });

    // Assert
    expect(
      await db.query.streamingIntervals.findMany({ orderBy: (t, { asc }) => [asc(t.startedAt)] }),
    ).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "https://www.twitch.tv/alice",
        url: "https://www.twitch.tv/alice",
        name: "Twitch",
        details: "ランク回す",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T01:20:00Z"),
      },
      {
        userId: "alice",
        streamingKey: "YouTube",
        url: null,
        name: "YouTube",
        details: null,
        startedAt: new Date("2026-10-19T01:20:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
    ]);
  });

  test("findEndingAt は、ちょうどその時刻で閉じた区間を返す", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const repository = new StreamingIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              streamingKey: "https://www.twitch.tv/alice",
              url: "https://www.twitch.tv/alice",
              name: "Twitch",
              details: "ランク回す",
              startedAt: new Date("2026-10-19T00:00:00Z"),
              endedAt: new Date("2026-10-19T00:30:00Z"),
            },
            {
              userId: "alice",
              streamingKey: "YouTube",
              url: null,
              name: "YouTube",
              details: null,
              startedAt: new Date("2026-10-19T00:30:00Z"),
              endedAt: new Date("2026-10-19T01:00:00Z"),
            },
          ],
        }),
    });

    // Act
    const found = await repository.findEndingAt({ endedAt: new Date("2026-10-19T01:00:00Z") });

    // Assert
    expect(found.unwrap()).toStrictEqual([
      {
        userId: "alice",
        streamingKey: "YouTube",
        url: null,
        name: "YouTube",
        details: null,
        startedAt: new Date("2026-10-19T00:30:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
  });
});
