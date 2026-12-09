import type { CompetingUpdate, GuildSnapshot } from "../../client/basin-sql-client";
import type { CompetingInterval } from "./types";

import { orderBySeq } from "../../utils/order-by-seq";

/**
 * 各 user が参加していた大会の変化を、大会が現れた時刻と消えた時刻で切った区間につなぐ。
 */
export class CompetingIntervalService {
  /**
   * [from, to) の変化とつなぎ直したときの全員の状態を、from で閉じた各 user・大会の区間から順につなぎ、
   * 書く区間を返す。from で閉じた区間が続くなら、同じ開始時刻で終了時刻を延ばした区間として返す。
   * 1. From で閉じた区間は、event が無ければその大会に参加し続けているとみなして開いておく
   * 2. 変化と全員の状態を時刻の順にたどり、消えた大会の区間を閉じ、現れた大会の区間を開く
   * 3. 開いている区間を to で閉じる
   */
  public connect(args: {
    from: Date;
    to: Date;
    closedAtFrom: CompetingInterval[];
    updates: CompetingUpdate[];
    snapshots: GuildSnapshot<CompetingUpdate>[];
  }) {
    const closed: CompetingInterval[] = [];

    // Step 1: From で閉じた区間は、event が無ければその大会に参加し続けているとみなして開いておく
    const open = Map.groupBy(args.closedAtFrom, (interval) => interval.userId);

    // Step 2: 変化と全員の状態を時刻の順にたどり、消えた大会の区間を閉じ、現れた大会の区間を開く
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
   * つなぎ直したときの全員の状態を、一覧に無い user の大会をすべて閉じる変化と、一覧の各 user の変化の並びにする。
   */
  // 止まっていた間の変化は届かないので、区間はつなぎ直した時刻でそろえる。
  private snapshotUpdates(args: {
    open: Map<string, CompetingInterval[]>;
    snapshot: GuildSnapshot<CompetingUpdate>;
  }) {
    const listed = new Set(args.snapshot.updates.map((update) => update.userId));
    return [
      ...[...args.open.keys()]
        .filter((userId) => !listed.has(userId))
        .map((userId): CompetingUpdate => ({
          userId,
          receivedAt: args.snapshot.receivedAt,
          sessionId: args.snapshot.sessionId,
          seq: args.snapshot.seq,
          competings: [],
        })),
      ...args.snapshot.updates,
    ];
  }

  /**
   * 1 つの変化を、その user の開いている区間に当て、当てた後に開いている区間を返す。
   * 1. 変化に無い大会の区間を、変化の時刻で閉じる
   * 2. 開いていない大会の区間を、変化の時刻から開く
   */
  private apply(args: {
    open: CompetingInterval[];
    closed: CompetingInterval[];
    update: CompetingUpdate;
  }) {
    const competing = new Set(args.update.competings.map((competition) => competition.key));
    const opened = new Set(args.open.map((interval) => interval.competingKey));

    // Step 1: 変化に無い大会の区間を、変化の時刻で閉じる
    // 同じ時刻に現れて消えた長さ 0 の区間は残さない。
    for (const interval of args.open) {
      if (!competing.has(interval.competingKey) && interval.startedAt < args.update.receivedAt) {
        args.closed.push({ ...interval, endedAt: args.update.receivedAt });
      }
    }

    // Step 2: 開いていない大会の区間を、変化の時刻から開く
    // 続いている大会は、名前が変わっても区間を切らず、開いたときの値を残す。
    return [
      ...args.open.filter((interval) => competing.has(interval.competingKey)),
      ...args.update.competings
        .filter((competition) => !opened.has(competition.key))
        .map((competition) => ({
          userId: args.update.userId,
          competingKey: competition.key,
          applicationId: competition.applicationId,
          name: competition.name,
          startedAt: args.update.receivedAt,
          endedAt: args.update.receivedAt,
        })),
    ];
  }
}
