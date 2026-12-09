import { describe, expect, onTestFinished, test } from "vitest";

import { transaction } from "../../src/libs/db";
import { WatchingIntervalRepository } from "../../src/repository/watching-interval-repository";
import { createTestDb } from "./db";

describe("作品の区間の repository", () => {
  test("upsert は同じ user・作品・開始時刻の区間の終了時刻を延ばし、無い区間を作る", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const repository = new WatchingIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              watchingKey: '["880218394199220334","Episode 1"]',
              applicationId: "880218394199220334",
              name: "YouTube",
              details: "Episode 1",
              state: "Channel",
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
              watchingKey: '["880218394199220334","Episode 1"]',
              applicationId: "880218394199220334",
              name: "YouTube",
              details: "Episode 1",
              state: "Channel",
              startedAt: new Date("2026-10-19T00:10:00Z"),
              endedAt: new Date("2026-10-19T01:20:00Z"),
            },
            {
              userId: "alice",
              watchingKey: "Watch Party",
              applicationId: null,
              name: "Watch Party",
              details: null,
              state: null,
              startedAt: new Date("2026-10-19T01:20:00Z"),
              endedAt: new Date("2026-10-19T02:00:00Z"),
            },
          ],
        }),
    });

    // Assert
    expect(
      await db.query.watchingIntervals.findMany({ orderBy: (t, { asc }) => [asc(t.startedAt)] }),
    ).toStrictEqual([
      {
        userId: "alice",
        watchingKey: '["880218394199220334","Episode 1"]',
        applicationId: "880218394199220334",
        name: "YouTube",
        details: "Episode 1",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T01:20:00Z"),
      },
      {
        userId: "alice",
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T01:20:00Z"),
        endedAt: new Date("2026-10-19T02:00:00Z"),
      },
    ]);
  });

  test("findEndingAt は、ちょうどその時刻で閉じた区間を返す", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const repository = new WatchingIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              watchingKey: '["880218394199220334","Episode 1"]',
              applicationId: "880218394199220334",
              name: "YouTube",
              details: "Episode 1",
              state: "Channel",
              startedAt: new Date("2026-10-19T00:00:00Z"),
              endedAt: new Date("2026-10-19T00:30:00Z"),
            },
            {
              userId: "alice",
              watchingKey: "Watch Party",
              applicationId: null,
              name: "Watch Party",
              details: null,
              state: null,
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
        watchingKey: "Watch Party",
        applicationId: null,
        name: "Watch Party",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:30:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
  });
});
