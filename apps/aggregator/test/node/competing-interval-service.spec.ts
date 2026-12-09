import { describe, expect, test } from "vitest";

import { CompetingIntervalService } from "../../src/service/competing-interval-service";

const from = new Date("2026-10-19T00:00:00Z");
const to = new Date("2026-10-19T01:00:00Z");

const arena = { key: "1234567890", applicationId: "1234567890", name: "Arena World Champions" };
const ladder = { key: "Ranked Ladder", applicationId: null, name: "Ranked Ladder" };

function update(receivedAt: string, competings: (typeof arena | typeof ladder)[], seq = 0) {
  return {
    userId: "alice",
    receivedAt: new Date(receivedAt),
    sessionId: "session",
    seq,
    competings,
  };
}

describe("CompetingIntervalService の connect", () => {
  test("from で閉じた区間は、同じ大会が続けば同じ開始時刻のまま、消えた時刻で閉じる", () => {
    // Arrange
    const service = new CompetingIntervalService();
    const startedAt = new Date("2026-10-18T23:10:00Z");

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [
        {
          userId: "alice",
          competingKey: arena.key,
          applicationId: arena.applicationId,
          name: arena.name,
          startedAt,
          endedAt: from,
        },
      ],
      updates: [update("2026-10-19T00:10:00Z", [arena]), update("2026-10-19T00:20:00Z", [], 1)],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        competingKey: arena.key,
        applicationId: arena.applicationId,
        name: arena.name,
        startedAt,
        endedAt: new Date("2026-10-19T00:20:00Z"),
      },
    ]);
  });

  test("同時に参加している大会はそれぞれ区間にし、名前が変わっても開いたときの名前で続ける", () => {
    // Arrange
    const service = new CompetingIntervalService();

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [],
      updates: [
        update("2026-10-19T00:10:00Z", [arena]),
        update("2026-10-19T00:20:00Z", [{ ...arena, name: "Arena Finals" }, ladder], 1),
        update("2026-10-19T00:30:00Z", [ladder], 2),
      ],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        competingKey: arena.key,
        applicationId: arena.applicationId,
        name: "Arena World Champions",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:30:00Z"),
      },
      {
        userId: "alice",
        competingKey: ladder.key,
        applicationId: null,
        name: ladder.name,
        startedAt: new Date("2026-10-19T00:20:00Z"),
        endedAt: to,
      },
    ]);
  });

  test("同じ ms に現れて消えた大会は区間を残さず、同じ ms の変化は seq の順に当てる", () => {
    // Arrange
    const service = new CompetingIntervalService();

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [],
      updates: [update("2026-10-19T00:10:00Z", [], 2), update("2026-10-19T00:10:00Z", [arena], 1)],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([]);
  });
});
