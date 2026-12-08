import { describe, expect, test } from "vitest";

import { WatchingIntervalService } from "../../src/service/watching-interval-service";

const from = new Date("2026-10-19T00:00:00Z");
const to = new Date("2026-10-19T01:00:00Z");

const episode1 = {
  key: '["880218394199220334","Episode 1"]',
  applicationId: "880218394199220334",
  name: "YouTube",
  details: "Episode 1",
  state: "Channel",
};
const episode2 = { ...episode1, key: '["880218394199220334","Episode 2"]', details: "Episode 2" };
const party = {
  key: "Watch Party",
  applicationId: null,
  name: "Watch Party",
  details: null,
  state: null,
};

function update(receivedAt: string, watchings: (typeof episode1 | typeof party)[], seq = 0) {
  return {
    userId: "alice",
    receivedAt: new Date(receivedAt),
    sessionId: "session",
    seq,
    watchings,
  };
}

describe("WatchingIntervalService の connect", () => {
  test("from で閉じた区間は、同じ作品が続けば同じ開始時刻のまま、消えた時刻で閉じる", () => {
    // Arrange
    const service = new WatchingIntervalService();
    const startedAt = new Date("2026-10-18T23:10:00Z");

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [
        {
          userId: "alice",
          watchingKey: episode1.key,
          applicationId: episode1.applicationId,
          name: episode1.name,
          details: episode1.details,
          state: episode1.state,
          startedAt,
          endedAt: from,
        },
      ],
      updates: [update("2026-10-19T00:10:00Z", [episode1]), update("2026-10-19T00:20:00Z", [], 1)],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        watchingKey: episode1.key,
        applicationId: episode1.applicationId,
        name: episode1.name,
        details: episode1.details,
        state: episode1.state,
        startedAt,
        endedAt: new Date("2026-10-19T00:20:00Z"),
      },
    ]);
  });

  test("作品が変わったら区間を切り、state が変わっただけなら開いたときの値で続ける", () => {
    // Arrange
    const service = new WatchingIntervalService();

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [],
      updates: [
        update("2026-10-19T00:10:00Z", [episode1, party]),
        update("2026-10-19T00:20:00Z", [{ ...episode1, state: "Live" }, party], 1),
        update("2026-10-19T00:30:00Z", [episode2, party], 2),
      ],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([
      {
        userId: "alice",
        watchingKey: episode1.key,
        applicationId: episode1.applicationId,
        name: episode1.name,
        details: "Episode 1",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: new Date("2026-10-19T00:30:00Z"),
      },
      {
        userId: "alice",
        watchingKey: party.key,
        applicationId: null,
        name: party.name,
        details: null,
        state: null,
        startedAt: new Date("2026-10-19T00:10:00Z"),
        endedAt: to,
      },
      {
        userId: "alice",
        watchingKey: episode2.key,
        applicationId: episode2.applicationId,
        name: episode2.name,
        details: "Episode 2",
        state: "Channel",
        startedAt: new Date("2026-10-19T00:30:00Z"),
        endedAt: to,
      },
    ]);
  });

  test("同じ ms に現れて消えた作品は区間を残さず、同じ ms の変化は seq の順に当てる", () => {
    // Arrange
    const service = new WatchingIntervalService();

    // Act
    const intervals = service.connect({
      from,
      to,
      closedAtFrom: [],
      updates: [
        update("2026-10-19T00:10:00Z", [], 2),
        update("2026-10-19T00:10:00Z", [episode1], 1),
      ],
      snapshots: [],
    });

    // Assert
    expect(intervals).toStrictEqual([]);
  });
});
