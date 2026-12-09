import type { GameUpdate, GuildSnapshot } from "../../client/basin-sql-client";
import type { GameInterval } from "./types";

import { orderBySeq } from "../../utils/order-by-seq";

/**
 * 各 user が遊んでいたゲームの変化を、ゲームが現れた時刻と消えた時刻で切った区間につなぐ。
 */
export class GameIntervalService {
  /**
   * [from, to) の変化とつなぎ直したときの全員の状態を、from で閉じた各 user・ゲームの区間から順につなぎ、
   * 書く区間を返す。from で閉じた区間が続くなら、同じ開始時刻で終了時刻を延ばした区間として返す。
   * 1. From で閉じた区間は、event が無ければそのゲームを遊び続けているとみなして開いておく
   * 2. 変化と全員の状態を時刻の順にたどり、消えたゲームの区間を閉じ、現れたゲームの区間を開く
   * 3. 開いている区間を to で閉じる
   */
  public connect(args: {
    from: Date;
    to: Date;
    closedAtFrom: GameInterval[];
    updates: GameUpdate[];
    snapshots: GuildSnapshot<GameUpdate>[];
  }) {
    const closed: GameInterval[] = [];

    // Step 1: From で閉じた区間は、event が無ければそのゲームを遊び続けているとみなして開いておく
    const open = Map.groupBy(args.closedAtFrom, (interval) => interval.userId);

    // Step 2: 変化と全員の状態を時刻の順にたどり、消えたゲームの区間を閉じ、現れたゲームの区間を開く
    const events = orderBySeq(
      [...args.updates, ...args.snapshots].toSorted(
        (a, b) => a.receivedAt.getTime() - b.receivedAt.getTime(),
      ),
    );
    for (const event of events) {
      const updates =
        "updates" in event ? this.snapshotUpdates({ open, snapshot: event }) : [event];
      for (const update of updates) {
        open.set(
          update.userId,
          this.apply({ open: open.get(update.userId) ?? [], closed, update }),
        );
      }
    }

    // Step 3: 開いている区間を to で閉じる
    for (const interval of [...open.values()].flat()) {
      closed.push({ ...interval, endedAt: args.to });
    }
    return closed;
  }

  /**
   * つなぎ直したときの全員の状態を、一覧に無い user のゲームをすべて閉じる変化と、一覧の各 user の変化の並びにする。
   */
  // 止まっていた間の変化は届かないので、区間はつなぎ直した時刻でそろえる。
  private snapshotUpdates(args: {
    open: Map<string, GameInterval[]>;
    snapshot: GuildSnapshot<GameUpdate>;
  }) {
    const listed = new Set(args.snapshot.updates.map((update) => update.userId));
    return [
      ...[...args.open.keys()]
        .filter((userId) => !listed.has(userId))
        .map((userId): GameUpdate => ({
          userId,
          receivedAt: args.snapshot.receivedAt,
          sessionId: args.snapshot.sessionId,
          seq: args.snapshot.seq,
          games: [],
        })),
      ...args.snapshot.updates,
    ];
  }

  /**
   * 1 つの変化を、その user の開いている区間に当て、当てた後に開いている区間を返す。
   * 1. 変化に無いゲームの区間を、変化の時刻で閉じる
   * 2. 開いていないゲームの区間を、変化の時刻から開く
   */
  private apply(args: { open: GameInterval[]; closed: GameInterval[]; update: GameUpdate }) {
    const playing = new Set(args.update.games.map((game) => game.key));
    const opened = new Set(args.open.map((interval) => interval.gameKey));

    // Step 1: 変化に無いゲームの区間を、変化の時刻で閉じる
    // 同じ時刻に現れて消えた長さ 0 の区間は残さない。
    for (const interval of args.open) {
      if (!playing.has(interval.gameKey) && interval.startedAt < args.update.receivedAt) {
        args.closed.push({ ...interval, endedAt: args.update.receivedAt });
      }
    }

    // Step 2: 開いていないゲームの区間を、変化の時刻から開く
    // 続いているゲームは、名前が変わっても区間を切らず、開いたときの値を残す。
    return [
      ...args.open.filter((interval) => playing.has(interval.gameKey)),
      ...args.update.games
        .filter((game) => !opened.has(game.key))
        .map((game) => ({
          userId: args.update.userId,
          gameKey: game.key,
          applicationId: game.applicationId,
          officialGameId: game.officialGameId,
          name: game.name,
          startedAt: args.update.receivedAt,
          endedAt: args.update.receivedAt,
        })),
    ];
  }
}
