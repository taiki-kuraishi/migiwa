import { describe, expect, onTestFinished, test } from "vitest";

import { transaction } from "../../src/libs/db";
import { ListeningIntervalRepository } from "../../src/repository/listening-interval-repository";
import { createTestDb } from "./db";

describe("曲の区間の repository", () => {
  test("upsert は同じ user・曲・開始時刻の区間の終了時刻を延ばし、無い区間を作る", async () => {
    // Arrange
    const db = await createTestDb({ onTestFinished });
    const repository = new ListeningIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              listeningKey: "5uBLK8BWV6PN3KZPUhuSzu",
              syncId: "5uBLK8BWV6PN3KZPUhuSzu",
              name: "Spotify",
              details: "MONTAGEM ROYAL",
              state: "NUEKI",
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
              listeningKey: "5uBLK8BWV6PN3KZPUhuSzu",
              syncId: "5uBLK8BWV6PN3KZPUhuSzu",
              name: "Spotify",
              details: "MONTAGEM ROYAL",
              state: "NUEKI",
              startedAt: new Date("2026-10-19T00:10:00Z"),
              endedAt: new Date("2026-10-19T01:20:00Z"),
            },
            {
              userId: "alice",
              listeningKey: "m!help",
              syncId: null,
              name: "m!help",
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
      await db.query.listeningIntervals.findMany({ orderBy: (t, { asc }) => [asc(t.startedAt)] }),
    ).toStrictEqual([
      {
        userId: "alice",
        listeningKey: "5uBLK8BWV6PN3KZPUhuSzu",
        syncId: "5uBLK8BWV6PN3KZPUhuSzu",
        name: "Spotify",
        details: "MONTAGEM ROYAL",
        state: "NUEKI",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T01:20:00Z"),
      },
      {
        userId: "alice",
        listeningKey: "m!help",
        syncId: null,
        name: "m!help",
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
    const repository = new ListeningIntervalRepository({ db });
    await transaction({
      db,
      run: async (tx) =>
        repository.upsert({
          tx,
          intervals: [
            {
              userId: "alice",
              listeningKey: "5uBLK8BWV6PN3KZPUhuSzu",
              syncId: "5uBLK8BWV6PN3KZPUhuSzu",
              name: "Spotify",
              details: "MONTAGEM ROYAL",
              state: "NUEKI",
              startedAt: new Date("2026-10-19T00:00:00Z"),
              endedAt: new Date("2026-10-19T00:30:00Z"),
            },
            {
              userId: "alice",
              listeningKey: "m!help",
              syncId: null,
              name: "m!help",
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
        listeningKey: "m!help",
        syncId: null,
        name: "m!help",
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:30:00Z"),
        endedAt: new Date("2026-10-19T01:00:00Z"),
      },
    ]);
  });
});
