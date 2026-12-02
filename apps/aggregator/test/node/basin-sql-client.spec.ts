import { createClient } from "@libsql/client";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vitest";

import { BasinSqlClient } from "../../src/client/basin-sql-client";
import { pageSize } from "../../src/client/basin-sql-client/constants";

const basin = setupServer();

beforeAll(() => {
  basin.listen({ onUnhandledFrame: "error" });
});

afterAll(() => {
  basin.close();
});

test("前の時間窓やページで読んだ dispatch の再送は捨て、別 session の同じ seq は返す", async () => {
  // Arrange
  const db = createClient({ url: "file::memory:" });
  onTestFinished(() => db.close());
  await db.executeMultiple(`
    ATTACH DATABASE ':memory:' AS discord;
    CREATE TABLE discord.events_v1 (
      user_id TEXT, received_at TEXT, session_id TEXT, seq INTEGER, payload TEXT,
      type TEXT DEFAULT 'PRESENCE_UPDATE', __ingest_ts TEXT DEFAULT '2026-10-19T00:00:00.000Z'
    );
    CREATE INDEX discord.dispatch_idx ON events_v1 (session_id, seq, received_at);
    WITH RECURSIVE seqs(seq) AS (SELECT 2 UNION ALL SELECT seq + 1 FROM seqs WHERE seq <= ${pageSize})
    INSERT INTO discord.events_v1 (user_id, received_at, session_id, seq, payload)
    SELECT 'alice', '2026-10-19T00:00:00.000Z', 'session', seq, '{"activities":[]}' FROM seqs;
    INSERT INTO discord.events_v1 (user_id, received_at, session_id, seq, payload) VALUES
      ('alice', '2026-10-18T23:59:59.000Z', 'session', 1, '{"activities":[]}'),
      ('alice', '2026-10-19T00:00:01.000Z', 'session', 1, '{"activities":[]}'),
      ('alice', '2026-10-19T00:00:02.000Z', 'session', 2, '{"activities":[]}'),
      ('alice', '2026-10-19T00:00:03.000Z', 'other', 2, '{"activities":[]}');
  `);
  basin.use(
    http.post(
      "https://api.sql.cloudflarestorage.com/api/v1/accounts/account/basin-sql/query/bucket",
      async ({ request }) => {
        const body = await request.json();

        if (typeof body !== "object" || body === null || !("query" in body)) {
          throw new Error("The Basin request has no query");
        }
        const result = await db.execute(String(body.query));
        return HttpResponse.json({ success: true, result: { rows: result.rows } });
      },
    ),
  );
  const client = new BasinSqlClient({ accountId: "account", bucket: "bucket", token: "token" });
  const from = new Date("2026-10-19T00:00:00.000Z");

  // Act
  const result = await client.findGameUpdates({ from, to: new Date("2026-10-19T01:00:00Z") });

  // Assert
  const updates = result.unwrap();
  expect(updates.map((update) => [update.sessionId, update.seq])).toEqual([
    ...Array.from({ length: pageSize }, (_, index) => ["session", index + 2]),
    ["other", 2],
  ]);
});
