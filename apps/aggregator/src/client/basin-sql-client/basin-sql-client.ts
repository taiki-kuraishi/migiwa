import { Result } from "better-result";

import type {
  Competing,
  CompetingUpdate,
  CustomStatus,
  CustomStatusUpdate,
  Game,
  GameUpdate,
  GuildSnapshot,
  Listening,
  ListeningUpdate,
  PresenceUpdate,
  Streaming,
  StreamingUpdate,
  Watching,
  WatchingUpdate,
} from "./types";

import {
  competingActivityType,
  customStatusActivityType,
  gameActivityType,
  listeningActivityType,
  streamingActivityType,
  watchingActivityType,
  pageSize,
  presenceStatuses,
  requestTimeout,
} from "./constants";
import { BasinSqlRequestError, BasinSqlResponseError } from "./errors";

/**
 * Basin SQL の REST API で、raw event の table（infra/cloudflare の discord.events_v1）を読む。Basin SQL には
 * Worker の binding が無い。
 */
export class BasinSqlClient {
  private readonly endpoint: string;
  private readonly token: string;

  /**
   * Basin Catalog の account・bucket と、読み取り専用の token を受け取る。
   */
  public constructor(args: { accountId: string; bucket: string; token: string }) {
    this.endpoint = `https://api.sql.cloudflarestorage.com/api/v1/accounts/${args.accountId}/basin-sql/query/${args.bucket}`;
    this.token = args.token;
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を (受けた時刻, user, status) の順に
   * すべて返す。1 回の query は LIMIT の上限（pageSize 件）までしか返さないので、ページをたどって読む。
   */
  public async findPresenceUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: PresenceUpdate | undefined) =>
        this.presenceUpdatesQuery({ ...args, after }),
      read: (row) => this.presenceUpdate(row),
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user の
   * その時点の presence とともに受けた時刻の順にすべて返す。ページは findPresenceUpdates と同じくたどって読む。
   */
  public async findPresenceSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({ ...args, read: (row) => this.presenceUpdate(row) });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で遊んでいた
   * ゲーム（activities の type 0）とともに (受けた時刻, user) の順にすべて返す。ページは findPresenceUpdates と
   * 同じくたどって読む。
   */
  public async findGameUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: GameUpdate | undefined) => this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, games: this.games(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 遊んでいたゲーム（activities の type 0）とともに受けた時刻の順にすべて返す。
   */
  public async findGameSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, games: this.games(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で聴いていた曲
   * （activities の type 2）とともに (受けた時刻, user) の順にすべて返す。ページは findPresenceUpdates と同じく
   * たどって読む。
   */
  public async findListeningUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: ListeningUpdate | undefined) =>
        this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, listenings: this.listenings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 聴いていた曲（activities の type 2）とともに受けた時刻の順にすべて返す。
   */
  public async findListeningSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, listenings: this.listenings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で続けていた配信
   * （activities の type 1）とともに (受けた時刻, user) の順にすべて返す。ページは findPresenceUpdates と同じく
   * たどって読む。
   */
  public async findStreamingUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: StreamingUpdate | undefined) =>
        this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, streamings: this.streamings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 続けていた配信（activities の type 1）とともに受けた時刻の順にすべて返す。
   */
  public async findStreamingSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, streamings: this.streamings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で出していた
   * カスタムステータス（activities の type 4）とともに (受けた時刻, user) の順にすべて返す。ページは
   * findPresenceUpdates と同じくたどって読む。
   */
  public async findCustomStatusUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: CustomStatusUpdate | undefined) =>
        this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, customStatuses: this.customStatuses(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 出していたカスタムステータス（activities の type 4）とともに受けた時刻の順にすべて返す。
   */
  public async findCustomStatusSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, customStatuses: this.customStatuses(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で参加していた大会
   * （activities の type 5）とともに (受けた時刻, user) の順にすべて返す。ページは findPresenceUpdates と同じく
   * たどって読む。
   */
  public async findCompetingUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: CompetingUpdate | undefined) =>
        this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, competings: this.competings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 参加していた大会（activities の type 5）とともに受けた時刻の順にすべて返す。
   */
  public async findCompetingSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, competings: this.competings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた PRESENCE_UPDATE を、それぞれの時点で見ていた作品
   * （activities の type 3）とともに (受けた時刻, user) の順にすべて返す。ページは findPresenceUpdates と同じく
   * たどって読む。
   */
  public async findWatchingUpdates(args: { from: Date; to: Date }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: WatchingUpdate | undefined) =>
        this.activityUpdatesQuery({ ...args, after }),
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, watchings: this.watchings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences に載っている各 user がその時点で
   * 見ていた作品（activities の type 3）とともに受けた時刻の順にすべて返す。
   */
  public async findWatchingSnapshots(args: { from: Date; to: Date }) {
    return this.findSnapshots({
      ...args,
      read: (row) => {
        const { activities, ...update } = this.activityUpdate(row);
        return { ...update, watchings: this.watchings(activities) };
      },
    });
  }

  /**
   * POST /basin-sql/query/{bucket} で、[from, to) に受けた GUILD_CREATE を、presences の 1 人ずつを read で読んだ
   * 一覧とともに受けた時刻の順にすべて返す。ページは findPresenceUpdates と同じくたどって読む。
   */
  private async findSnapshots<T>(args: { from: Date; to: Date; read: (row: unknown) => T }) {
    return this.findAllAfter({
      after: undefined,
      queryAfter: (after: GuildSnapshot<T> | undefined) =>
        this.guildSnapshotsQuery({ from: args.from, to: args.to, after }),
      read: (row) => this.guildSnapshot({ row, read: args.read }),
    });
  }

  /**
   * After より後ろの行を、最後のページまでたどって返す。
   */
  // 自分を呼ぶので、戻り値の型を推論できない。
  private async findAllAfter<T>(args: {
    after: T | undefined;
    queryAfter: (after: T | undefined) => string;
    read: (row: unknown) => T;
  }): Promise<Result<T[], BasinSqlRequestError | BasinSqlResponseError>> {
    return Result.gen(() => this.findAllAfterSteps(args));
  }

  /**
   * ページをたどって行を読む。
   * 1. After より後ろの 1 ページを読む
   * 2. pageSize 件に満たなければ最後のページなので、そのまま返す
   * 3. ページの最後の行より後ろを読み、つなげて返す
   */
  private async *findAllAfterSteps<T>(args: {
    after: T | undefined;
    queryAfter: (after: T | undefined) => string;
    read: (row: unknown) => T;
  }) {
    // Step 1: After より後ろの 1 ページを読む
    const page = yield* await this.query({ query: args.queryAfter(args.after), read: args.read });

    // Step 2: pageSize 件に満たなければ最後のページなので、そのまま返す
    if (page.length < pageSize) {
      return Result.ok(page);
    }

    // Step 3: ページの最後の行より後ろを読み、つなげて返す
    const rest = yield* await this.findAllAfter({ ...args, after: page.at(-1) });
    return Result.ok([...page, ...rest]);
  }

  /**
   * Query を 1 回送り、各行を read で読んだ配列を返す。
   */
  private async query<T>(args: { query: string; read: (row: unknown) => T }) {
    return Result.gen(() => this.querySteps(args));
  }

  /**
   * Basin SQL query を送り応答を読む。
   * 1. Query を送る。届かなければ BasinSqlRequestError を返す
   * 2. 成功の応答でなければ BasinSqlResponseError を返す
   * 3. 行を read で読み、読めない行があれば BasinSqlResponseError を返す
   */
  private async *querySteps<T>(args: { query: string; read: (row: unknown) => T }) {
    // Step 1: Query を送る。届かなければ BasinSqlRequestError を返す
    const response = yield* await Result.tryPromise({
      try: async () =>
        fetch(this.endpoint, {
          method: "POST",
          headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
          body: JSON.stringify({ query: args.query }),
          signal: AbortSignal.timeout(requestTimeout),
        }),
      catch: (cause) =>
        new BasinSqlRequestError({ cause, message: "Failed to send the Basin SQL query" }),
    });

    // Step 2: 成功の応答でなければ BasinSqlResponseError を返す
    // 失敗の応答も JSON（{ success: false, errors }）で返るので、本文をそのまま message に残す。
    const text = yield* await Result.tryPromise({
      try: async () => response.text(),
      catch: (cause) =>
        new BasinSqlRequestError({ cause, message: "Failed to read the Basin SQL response" }),
    });

    if (!response.ok) {
      return Result.err(
        new BasinSqlResponseError({
          status: response.status,
          message: `Basin SQL query failed: ${text}`,
        }),
      );
    }

    // Step 3: 行を read で読み、読めない行があれば BasinSqlResponseError を返す
    return Result.try({
      try: () => this.rows(JSON.parse(text)).map((row) => args.read(row)),
      catch: (cause) =>
        new BasinSqlResponseError({
          status: response.status,
          message: `Basin SQL returned an unreadable response: ${String(cause)}`,
        }),
    });
  }

  /**
   * [from, to) の PRESENCE_UPDATE を、重複を除いて読む SQL を作る。
   */
  private presenceUpdatesQuery(args: { from: Date; to: Date; after: PresenceUpdate | undefined }) {
    const status = "json_get_str(payload, 'status')";
    return `${this.rankedUpdatesQuery({ ...args, type: "PRESENCE_UPDATE" })}
SELECT DISTINCT user_id, received_at, ${status} AS status, session_id, seq
FROM ranked_updates
WHERE (seq IS NULL OR dispatch_copy = 1)
  AND user_id IS NOT NULL
  AND ${status} IN (${presenceStatuses.map((known) => this.literal(known)).join(", ")})
  ${this.afterCondition(
    args.after && [
      ["received_at", this.literal(args.after.receivedAt.toISOString())],
      ["user_id", this.literal(args.after.userId)],
      [status, this.literal(args.after.status)],
      ["session_id", this.literal(args.after.sessionId)],
      ["COALESCE(seq, -1)", String(args.after.seq ?? -1)],
    ],
  )}
ORDER BY received_at, user_id, status, session_id, COALESCE(seq, -1)
LIMIT ${pageSize}`;
  }

  /**
   * [from, to) の PRESENCE_UPDATE を、payload とともに重複を除いて読む SQL を作る。
   */
  // Basin SQL には入れ子の JSON を開く関数が無く、activities を SQL で行に展開できないので、payload を丸ごと
  // 読んで Worker で開く。
  private activityUpdatesQuery(args: {
    from: Date;
    to: Date;
    after: { receivedAt: Date; userId: string; sessionId: string; seq: number | null } | undefined;
  }) {
    return `${this.rankedUpdatesQuery({ ...args, type: "PRESENCE_UPDATE" })}
SELECT user_id, received_at, session_id, seq, payload
FROM ranked_updates
WHERE (seq IS NULL OR dispatch_copy = 1)
  AND user_id IS NOT NULL
  ${this.afterCondition(
    args.after && [
      ["received_at", this.literal(args.after.receivedAt.toISOString())],
      ["user_id", this.literal(args.after.userId)],
      ["session_id", this.literal(args.after.sessionId)],
      ["COALESCE(seq, -1)", String(args.after.seq ?? -1)],
    ],
  )}
ORDER BY received_at, user_id, session_id, COALESCE(seq, -1)
LIMIT ${pageSize}`;
  }

  /**
   * [from, to) の GUILD_CREATE のうち全員の状態の一覧として読めるものを、presences とともに重複を除いて読む SQL を
   * 作る。
   */
  // Large の guild では Discord が presences を一部の user に絞りうるので、載っていない user を offline とみなせない。
  // Presences の無い GUILD_CREATE（unavailable の guild）には一覧が無い。どちらも読まず、区間をそろえない。
  private guildSnapshotsQuery(args: {
    from: Date;
    to: Date;
    after: { receivedAt: Date; sessionId: string; seq: number | null } | undefined;
  }) {
    return `${this.rankedUpdatesQuery({ ...args, type: "GUILD_CREATE" })}
SELECT received_at, session_id, seq, json_get_json(payload, 'presences') AS presences
FROM ranked_updates
WHERE (seq IS NULL OR dispatch_copy = 1)
  AND json_get_bool(payload, 'large') = false
  AND json_get_array(payload, 'presences') IS NOT NULL
  ${this.afterCondition(
    args.after && [
      ["received_at", this.literal(args.after.receivedAt.toISOString())],
      ["session_id", this.literal(args.after.sessionId)],
      ["COALESCE(seq, -1)", String(args.after.seq ?? -1)],
    ],
  )}
ORDER BY received_at, session_id, COALESCE(seq, -1)
LIMIT ${pageSize}`;
  }

  /**
   * 集計の時間窓に入る dispatch を、同じ session_id・seq で受信時刻の早い順に並べる SQL を作る。
   */
  private rankedUpdatesQuery(args: {
    from: Date;
    to: Date;
    type: "PRESENCE_UPDATE" | "GUILD_CREATE";
  }) {
    const from = this.literal(args.from.toISOString());
    // __ingest_ts の日 partition を絞る。過去の再送元は別の partition にあり得るので、候補側だけを絞る。
    const ingestFrom = this.literal(new Date(args.from.getTime() - 3_600_000).toISOString());
    // 時間窓より前の初回受信を除き、残りはページ条件より先に並べる。後ろで除くと再送が次の集計やページに出る。
    return `WITH ranked_updates AS (
  SELECT user_id, received_at, session_id, seq, payload,
    ROW_NUMBER() OVER (PARTITION BY session_id, seq ORDER BY received_at) AS dispatch_copy
  FROM discord.events_v1 AS candidate
  WHERE type = ${this.literal(args.type)}
    AND __ingest_ts >= ${ingestFrom}
    AND received_at >= ${from}
    AND received_at < ${this.literal(args.to.toISOString())}
    AND NOT EXISTS (
      SELECT 1
      FROM discord.events_v1 AS earlier
      WHERE earlier.type = ${this.literal(args.type)}
        AND earlier.received_at < ${from}
        AND earlier.session_id = candidate.session_id
        AND earlier.seq = candidate.seq
    )
)`;
  }

  /**
   * 前のページの最後の行より、ORDER BY の並び（列と、その行の値の literal）で後ろにある行だけを残す条件を作る。
   * 最初のページは条件を付けない。
   */
  private afterCondition(keys: [string, string][] | undefined) {
    if (keys === undefined) {
      return "";
    }
    // (a, b, …) > (x, y, …) を、a > x OR (a = x AND b > y) OR … に開く。
    const later = keys.map(([key], index) =>
      [
        ...keys.slice(0, index).map(([equalKey, value]) => `${equalKey} = ${value}`),
        `${key} > ${keys[index]?.[1]}`,
      ].join(" AND "),
    );
    return `AND ((${later.join(") OR (")}))`;
  }

  /**
   * 文字列を SQL の文字列 literal にする。Basin SQL の REST API は bind 変数を受け付けない。
   */
  private literal(value: string) {
    return `'${value.replaceAll("'", "''")}'`;
  }

  /**
   * 成功の応答の本文から行の配列を取り出す。形が違えば throw する。
   */
  private rows(body: unknown): unknown[] {
    const rows = this.field({ value: this.field({ value: body, key: "result" }), key: "rows" });

    if (this.field({ value: body, key: "success" }) !== true || !Array.isArray(rows)) {
      throw new Error("The body is not a successful query result");
    }
    return rows;
  }

  /**
   * 1 行を PresenceUpdate に読む。列が欠けているか型が違えば throw する。
   */
  private presenceUpdate(row: unknown): PresenceUpdate {
    const userId = this.field({ value: row, key: "user_id" });
    const receivedAt = Date.parse(String(this.field({ value: row, key: "received_at" })));
    const status = presenceStatuses.find(
      (known) => known === this.field({ value: row, key: "status" }),
    );
    const sessionId = this.field({ value: row, key: "session_id" });
    const seq = this.field({ value: row, key: "seq" }) ?? null;

    if (
      typeof userId !== "string" ||
      Number.isNaN(receivedAt) ||
      status === undefined ||
      typeof sessionId !== "string" ||
      (seq !== null && typeof seq !== "number")
    ) {
      throw new Error(`The row ${JSON.stringify(row)} cannot be read as a presence update`);
    }
    return { userId, receivedAt: new Date(receivedAt), status, sessionId, seq };
  }

  /**
   * GUILD_CREATE の 1 行を、presences の 1 人ずつを PRESENCE_UPDATE の 1 行と同じ列にして read で読んだ一覧に
   * 読む。列が欠けているか型が違えば throw する。
   */
  private guildSnapshot<T>(args: { row: unknown; read: (row: unknown) => T }) {
    const receivedAt = this.field({ value: args.row, key: "received_at" });
    const sessionId = this.field({ value: args.row, key: "session_id" });
    const seq = this.field({ value: args.row, key: "seq" }) ?? null;
    const json = this.field({ value: args.row, key: "presences" });
    // Basin SQL は json_get_json の値を JSON の文字列で返す。
    const presences: unknown = typeof json === "string" ? JSON.parse(json) : json;

    if (
      Number.isNaN(Date.parse(String(receivedAt))) ||
      typeof sessionId !== "string" ||
      (seq !== null && typeof seq !== "number") ||
      !Array.isArray(presences)
    ) {
      throw new Error(`The row ${JSON.stringify(args.row)} cannot be read as a guild snapshot`);
    }
    return {
      receivedAt: new Date(Date.parse(String(receivedAt))),
      sessionId,
      seq,
      updates: presences.map((presence: unknown) =>
        args.read({
          user_id: this.field({ value: this.field({ value: presence, key: "user" }), key: "id" }),
          received_at: receivedAt,
          status: this.field({ value: presence, key: "status" }),
          session_id: sessionId,
          seq,
          payload: presence,
        }),
      ),
    };
  }

  /**
   * 1 行を、受けた時刻・user・dispatch と payload の activities に読む。列が欠けているか型が違えば throw する。
   */
  private activityUpdate(row: unknown) {
    const userId = this.field({ value: row, key: "user_id" });
    const receivedAt = Date.parse(String(this.field({ value: row, key: "received_at" })));
    const sessionId = this.field({ value: row, key: "session_id" });
    const seq = this.field({ value: row, key: "seq" }) ?? null;
    const payload: unknown = this.field({ value: row, key: "payload" });
    // Payload の json の列が文字列で返るか object で返るかは Basin SQL が決めるので、どちらも受ける。
    const activities = this.field({
      value: typeof payload === "string" ? JSON.parse(payload) : payload,
      key: "activities",
    });

    if (
      typeof userId !== "string" ||
      Number.isNaN(receivedAt) ||
      typeof sessionId !== "string" ||
      (seq !== null && typeof seq !== "number") ||
      !Array.isArray(activities)
    ) {
      throw new Error(`The row ${JSON.stringify(row)} cannot be read as an activity update`);
    }
    return {
      userId,
      receivedAt: new Date(receivedAt),
      sessionId,
      seq,
      activities,
    };
  }

  /**
   * Activities のうち type 0 のものを、game_key ごとに 1 つにして返す。name の無い activity は読まない。
   */
  // 同じ application_id の activity が同じ更新に 2 つ並ぶことがあり（言語違いの名前など）、区間を 1 つにする。
  private games(activities: unknown[]) {
    const games = activities.flatMap((activity): Game[] => {
      const name = this.field({ value: activity, key: "name" });
      const applicationId = this.field({ value: activity, key: "application_id" });
      const officialGameId = this.field({ value: activity, key: "official_game_id" });

      if (
        this.field({ value: activity, key: "type" }) !== gameActivityType ||
        typeof name !== "string"
      ) {
        return [];
      }
      return [
        {
          key: typeof applicationId === "string" ? applicationId : name,
          applicationId: typeof applicationId === "string" ? applicationId : null,
          officialGameId: typeof officialGameId === "string" ? officialGameId : null,
          name,
        },
      ];
    });
    return [...Map.groupBy(games, (game) => game.key).values()].flatMap((same) => same.slice(0, 1));
  }

  /**
   * Activities のうち type 2 のものを、listening_key ごとに 1 つにして返す。name の無い activity は読まない。
   */
  private listenings(activities: unknown[]) {
    const listenings = activities.flatMap((activity): Listening[] => {
      const name = this.field({ value: activity, key: "name" });
      const syncId = this.field({ value: activity, key: "sync_id" });
      const details = this.field({ value: activity, key: "details" });
      const state = this.field({ value: activity, key: "state" });

      if (
        this.field({ value: activity, key: "type" }) !== listeningActivityType ||
        typeof name !== "string"
      ) {
        return [];
      }
      return [
        {
          key: typeof syncId === "string" ? syncId : name,
          syncId: typeof syncId === "string" ? syncId : null,
          name,
          details: typeof details === "string" ? details : null,
          state: typeof state === "string" ? state : null,
        },
      ];
    });
    return [...Map.groupBy(listenings, (listening) => listening.key).values()].flatMap((same) =>
      same.slice(0, 1),
    );
  }

  /**
   * Activities のうち type 1 のものを、streaming_key ごとに 1 つにして返す。
   * 1. type 1 でない activity と、name の無い activity は読まない
   * 2. url（無ければ name）とゲーム（state）の組を streaming_key にする。state が無ければ url（無ければ name）だけに
   *    する
   * 3. 同じ streaming_key の activity は最初の 1 つにまとめる
   */
  private streamings(activities: unknown[]) {
    const streamings = activities.flatMap((activity): Streaming[] => {
      const name = this.field({ value: activity, key: "name" });
      const url = this.field({ value: activity, key: "url" });
      const details = this.field({ value: activity, key: "details" });
      const state = this.field({ value: activity, key: "state" });

      // Step 1: type 1 でない activity と、name の無い activity は読まない
      if (
        this.field({ value: activity, key: "type" }) !== streamingActivityType ||
        typeof name !== "string"
      ) {
        return [];
      }

      // Step 2: url（無ければ name）とゲーム（state）の組を streaming_key にする。state が無ければ url（無ければ name）
      // だけにする
      // 区切り文字ではなく JSON の配列にするのは、url や state にどんな文字が入っても組が一意になるため。
      const channel = typeof url === "string" ? url : name;
      return [
        {
          key: typeof state === "string" ? JSON.stringify([channel, state]) : channel,
          url: typeof url === "string" ? url : null,
          name,
          details: typeof details === "string" ? details : null,
        },
      ];
    });

    // Step 3: 同じ streaming_key の activity は最初の 1 つにまとめる
    // 同じ key の activity が 1 つの更新に 2 つあると、同じ主キーの区間を 2 つ開いてしまう。
    return [...Map.groupBy(streamings, (streaming) => streaming.key).values()].flatMap((same) =>
      same.slice(0, 1),
    );
  }

  /**
   * Activities のうち type 4 のものを、文言（state）ごとに 1 つにして返す。
   */
  // 絵文字だけのカスタムステータスは state が無く、custom_status_intervals の state は NOT NULL なので読まない。
  private customStatuses(activities: unknown[]) {
    const states = activities.flatMap((activity) => {
      const state = this.field({ value: activity, key: "state" });

      if (
        this.field({ value: activity, key: "type" }) !== customStatusActivityType ||
        typeof state !== "string"
      ) {
        return [];
      }
      return [state];
    });
    return [...new Set(states)].map((state): CustomStatus => ({ state }));
  }

  /**
   * Activities のうち type 5 のものを、competing_key ごとに 1 つにして返す。
   * 1. type 5 でない activity と、name の無い activity は読まない
   * 2. application_id、無ければ name を competing_key にする
   * 3. 同じ competing_key の activity は最初の 1 つにまとめる
   */
  private competings(activities: unknown[]) {
    const competings = activities.flatMap((activity): Competing[] => {
      const name = this.field({ value: activity, key: "name" });
      const applicationId = this.field({ value: activity, key: "application_id" });

      // Step 1: type 5 でない activity と、name の無い activity は読まない
      if (
        this.field({ value: activity, key: "type" }) !== competingActivityType ||
        typeof name !== "string"
      ) {
        return [];
      }

      // Step 2: application_id、無ければ name を competing_key にする
      return [
        {
          key: typeof applicationId === "string" ? applicationId : name,
          applicationId: typeof applicationId === "string" ? applicationId : null,
          name,
        },
      ];
    });

    // Step 3: 同じ competing_key の activity は最初の 1 つにまとめる
    // 同じ key の activity が 1 つの更新に 2 つあると、同じ主キーの区間を 2 つ開いてしまう。
    return [...Map.groupBy(competings, (competing) => competing.key).values()].flatMap((same) =>
      same.slice(0, 1),
    );
  }

  /**
   * Activities のうち type 3 のものを、watching_key ごとに 1 つにして返す。
   * 1. type 3 でない activity と、name の無い activity は読まない
   * 2. application_id（無ければ name）と details の組を watching_key にする。details が無ければ application_id
   *    （無ければ name）だけにする
   * 3. 同じ watching_key の activity は最初の 1 つにまとめる
   */
  private watchings(activities: unknown[]) {
    const watchings = activities.flatMap((activity): Watching[] => {
      const name = this.field({ value: activity, key: "name" });
      const applicationId = this.field({ value: activity, key: "application_id" });
      const details = this.field({ value: activity, key: "details" });
      const state = this.field({ value: activity, key: "state" });

      // Step 1: type 3 でない activity と、name の無い activity は読まない
      if (
        this.field({ value: activity, key: "type" }) !== watchingActivityType ||
        typeof name !== "string"
      ) {
        return [];
      }

      // Step 2: application_id（無ければ name）と details の組を watching_key にする。details が無ければ
      // application_id（無ければ name）だけにする
      // 区切り文字ではなく JSON の配列にするのは、name や details にどんな文字が入っても組が一意になるため。
      const app = typeof applicationId === "string" ? applicationId : name;
      return [
        {
          key: typeof details === "string" ? JSON.stringify([app, details]) : app,
          applicationId: typeof applicationId === "string" ? applicationId : null,
          name,
          details: typeof details === "string" ? details : null,
          state: typeof state === "string" ? state : null,
        },
      ];
    });

    // Step 3: 同じ watching_key の activity は最初の 1 つにまとめる
    // 同じ key の activity が 1 つの更新に 2 つあると、同じ主キーの区間を 2 つ開いてしまう。
    return [...Map.groupBy(watchings, (watching) => watching.key).values()].flatMap((same) =>
      same.slice(0, 1),
    );
  }

  /**
   * Object の key の値を返す。object でなければ undefined を返す。
   */
  private field(args: { value: unknown; key: string }): unknown {
    if (typeof args.value !== "object" || args.value === null) {
      return undefined;
    }
    return Reflect.get(args.value, args.key);
  }
}
