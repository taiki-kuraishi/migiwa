import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

// 集計ごとに、どの時刻までの event を集計し終えたかを持つ。次の実行はこの時刻から再開する。
export const aggregationRuns = sqliteTable("aggregation_runs", {
  name: text("name").primaryKey(),
  processedUntil: integer("processed_until", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$onUpdate(() => new Date()),
});

// 各 user が各状態（online / idle / dnd / offline）でいた区間 [started_at, ended_at)。状態が変わった時刻で
// 切り、日や時間の境目では切らない。集計は処理済みの上限時刻で続いている区間を閉じ、次の回で同じ状態が続いて
// いれば ended_at を延ばす。遅れて届いた event で計算し直さない。
export const presenceIntervals = sqliteTable(
  "presence_intervals",
  {
    userId: text("user_id").notNull(),
    status: text("status", { enum: ["online", "idle", "dnd", "offline"] }).notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.startedAt] }),
    // 集計は毎回、前回の処理済みの上限時刻で閉じた区間を探す。
    index("presence_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が各ゲームを遊んでいた区間 [started_at, ended_at)。PRESENCE_UPDATE の activities に type 0 が現れた
// 時刻で開き、消えた時刻で閉じる。切り方と延ばし方は presence_intervals と同じ。
// game_key は application_id、無ければ name。application_id を主キーにしないのは、NULL だと SQLite の主キーが
// 一意にならないため。同じゲームが ID の違う 2 つの activity として届くことがあるが、まとめずに別の行にする。
// official_game_id は Discord が文書化していない値で、まとめる手がかりとして残すだけにする。
export const gameIntervals = sqliteTable(
  "game_intervals",
  {
    userId: text("user_id").notNull(),
    gameKey: text("game_key").notNull(),
    applicationId: text("application_id"),
    officialGameId: text("official_game_id"),
    // 同じ application_id でも client の言語で名前が変わるので、区間を開いたときの名前を残す。
    name: text("name").notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.gameKey, t.startedAt] }),
    index("game_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が各曲を聴いていた区間 [started_at, ended_at)。PRESENCE_UPDATE の activities に type 2 が現れた時刻で
// 開き、消えたか曲が変わった時刻で閉じる。時刻は bot が受けた received_at を使う。Spotify の timestamps
// （曲の開始・終了予定）は client の時計で、ほかの区間の時刻と比べられないので使わない。
// listening_key は sync_id（Spotify の track id）、無ければ activity の name。sync_id の無い activity
// （bot の m!help など）は NULL になり、SQLite の主キーでは NULL が一意にならないので、別の列にする。
export const listeningIntervals = sqliteTable(
  "listening_intervals",
  {
    userId: text("user_id").notNull(),
    listeningKey: text("listening_key").notNull(),
    syncId: text("sync_id"),
    // Activity の名前。Spotify なら曲によらず "Spotify"。
    name: text("name").notNull(),
    // Spotify の details は曲名、state はアーティスト。区間を開いたときの値を残す。
    details: text("details"),
    state: text("state"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.listeningKey, t.startedAt] }),
    index("listening_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が配信していた区間 [started_at, ended_at)。PRESENCE_UPDATE の activities に type 1 が現れた時刻で開き、
// 消えたか、配信中のゲーム（state）が変わった時刻で閉じる。
// streaming_key は url（配信チャンネル、無ければ activity の name）と state の組の JSON 配列、state が無ければ
// url（無ければ name）だけ。配信 1 回ごとの ID は Discord が送らないので、同じチャンネルで同じゲームを続けるあいだを
// 1 区間とし、タイトル（details）が変わっても区間を切らない。url を主キーにしないのは、url の無い activity で NULL に
// なり、SQLite の主キーでは NULL が一意にならないため。
// state は列に持たず、streaming_key にだけ入る。type 1 の activity 1,729 件中 510 件に state があり、配信 46 回中
// 6 回が途中で state を替えていた（2026-12-08 時点）。
export const streamingIntervals = sqliteTable(
  "streaming_intervals",
  {
    userId: text("user_id").notNull(),
    streamingKey: text("streaming_key").notNull(),
    url: text("url"),
    // 実データでは常に "Twitch" で、url の無い activity を区別する手がかりにならない。
    name: text("name").notNull(),
    // 配信タイトル。区間を開いたときの値を残す。
    details: text("details"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.streamingKey, t.startedAt] }),
    index("streaming_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が各カスタムステータスを出していた区間 [started_at, ended_at)。PRESENCE_UPDATE の activities に
// type 4 が現れた時刻で開き、文言（state）が変わったか消えた時刻で閉じる。
// 文言を主キーに含めるのは、文言の無いカスタムステータスが実データ 202 件中 0 件だったため（2026-10-29 時点）。
// name は常に "Custom Status" なので持たない。
export const customStatusIntervals = sqliteTable(
  "custom_status_intervals",
  {
    userId: text("user_id").notNull(),
    state: text("state").notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.state, t.startedAt] }),
    index("custom_status_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が各大会に参加していた区間 [started_at, ended_at)。
// competing_key は application_id、無ければ name。application_id を主キーにしないのは、NULL だと SQLite の主キーが
// 一意にならないため。
export const competingIntervals = sqliteTable(
  "competing_intervals",
  {
    userId: text("user_id").notNull(),
    competingKey: text("competing_key").notNull(),
    applicationId: text("application_id"),
    name: text("name").notNull(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.competingKey, t.startedAt] }),
    index("competing_intervals_ended_at_idx").on(t.endedAt),
  ],
);

// 各 user が各作品を見ていた区間 [started_at, ended_at)。PRESENCE_UPDATE の activities に type 3 が現れた時刻で
// 開き、消えたか作品（details）が変わった時刻で閉じる。
// watching_key は application_id（無ければ name）と details の組。details が無ければ application_id（無ければ name）
// だけにする。application_id を主キーにしないのは、NULL だと SQLite の主キーが一意にならないため。
export const watchingIntervals = sqliteTable(
  "watching_intervals",
  {
    userId: text("user_id").notNull(),
    watchingKey: text("watching_key").notNull(),
    applicationId: text("application_id"),
    name: text("name").notNull(),
    details: text("details"),
    // 区間を開いたときの値を残す。
    state: text("state"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
    endedAt: integer("ended_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.watchingKey, t.startedAt] }),
    index("watching_intervals_ended_at_idx").on(t.endedAt),
  ],
);
