import { Result } from "better-result";
import {
  APIVersion,
  GatewayCloseCodes,
  GatewayDispatchEvents,
  GatewayOpcodes,
  type GatewayDispatchPayload,
  type GatewayReceivePayload,
  type GatewaySendPayload,
} from "discord-api-types/v10";

import type { Connection, GatewayState } from "./types";

import {
  initialRetryDelay,
  maxRetryDelay,
  newSessionCloseCodes,
  resumableCloseCode,
  stopCloseCodes,
} from "./constants";
import { GatewayPayloadParseError } from "./errors";

/**
 * Discord Gateway の接続を進める状態機械。socket・timer・永続化は持たず、Durable Object が入力
 * method を呼び、返った出力を順に実行する。
 * 1 つの入力が送信と heartbeat の予約のように複数の出力を生むことがあるので、入力 method はすべて
 * 出力の配列を返す（出力が無ければ空配列）。
 * IDENTIFY は bot token と intents で新しい session を始めるログインで、取りこぼした event は戻らない。
 * RESUME は切れた session を session ID と sequence で再開し、切れている間の event を受け直す。
 */
export class GatewayClient {
  private readonly token: string;
  private readonly intents: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private persistent: GatewayState;
  private receivedSequence: number | null;
  private trackedThrough: number | null;
  // 成功した行はすぐ除く。失敗した行が残っても、その後の成功をメモリに溜め続けない。
  private readonly unconfirmed = new Set<number>();
  // "connecting" は reconnect を出してから connected() までの間。open できなかった socket の close も
  // 受け取るために区別する。null は socket を待っていない状態で、遅れて届いた入力は捨てる。
  private connection: Connection | "connecting" | null = null;
  // 永続状態に入れないので、Durable Object が作り直されると 1 秒に戻る。作り直しは deploy か
  // eviction のときだけで、失敗が続く間に再接続を詰めることにはならない。
  private retryDelay = initialRetryDelay;

  /**
   * Bot token・intents・永続状態を受け取り、まだ socket の無い状態で作る。
   */
  public constructor(args: {
    token: string;
    intents: number;
    state: GatewayState;
    now?: () => number;
    random?: () => number;
  }) {
    this.token = args.token;
    this.intents = args.intents;
    this.persistent = { ...args.state };
    this.receivedSequence = args.state.sequence;
    this.trackedThrough = args.state.sequence;
    this.now = args.now ?? Date.now;
    this.random = args.random ?? Math.random;
  }

  /**
   * Durable Object が保存する不変の状態を返す。未変更なら同じ参照を返す。
   */
  public get state() {
    return this.persistent;
  }

  /**
   * Dispatch の送信成功を RESUME の位置に反映する。
   * 1. 今の session の未確認行でなければ無視する
   * 2. 最初の未確認行の手前まで、またはすべて確認済みなら追跡した末尾まで進める
   */
  public acknowledgeDispatch(args: { sessionId: string | null; sequence: number }) {
    // Step 1: 今の session の未確認行でなければ無視する
    if (args.sessionId !== this.persistent.sessionId || !this.unconfirmed.delete(args.sequence)) {
      return;
    }

    // Step 2: 最初の未確認行の手前まで、またはすべて確認済みなら追跡した末尾まで進める
    const first = this.unconfirmed.values().next();
    let confirmed = this.trackedThrough;

    if (!first.done) {
      confirmed = first.value - 1;
    }

    if (confirmed !== this.persistent.sequence) {
      this.persistent = { ...this.persistent, sequence: confirmed };
    }
  }

  /**
   * Durable Object の起動後、最初の接続を開く。
   * 1. すぐに再接続する: session を保存していれば resume URL へ RESUME、無ければ gateway URL へ
   *    IDENTIFY（新しい session を始める）
   */
  public start() {
    // Step 1: すぐに再接続する: session を保存していれば resume URL へ RESUME、無ければ gateway URL へ
    // IDENTIFY（新しい session を始める）
    return [this.reconnect({ at: this.now(), resume: true })];
  }

  /**
   * 開いた socket を追跡し始める。
   * 1. HELLO が間隔を渡すまで heartbeat なしで追跡する
   */
  public connected() {
    // Step 1: HELLO が間隔を渡すまで heartbeat なしで追跡する
    this.connection = { heartbeatInterval: null, acked: true };
    return [];
  }

  /**
   * 開いている socket から届いた text frame を処理する。
   * 1. socket が open していなければ frame を捨てる
   * 2. frame を payload として読めなければ close し、backoff の後に RESUME する
   * 3. opcode で分岐する
   */
  public received(text: string) {
    // Step 1: socket が open していなければ frame を捨てる
    if (this.connection === null || this.connection === "connecting") {
      return [];
    }

    // Step 2: frame を payload として読めなければ close し、backoff の後に RESUME する
    const payload = this.parse(text);

    if (payload.isErr()) {
      return this.closeAndReconnect({ at: this.backoff(), resume: true });
    }

    // Step 3: opcode で分岐する
    return this.handle({ connection: this.connection, payload: payload.value });
  }

  /**
   * Socket が閉じた、または open できなかった後の進め方を決める。
   * 1. socket を待っていなければ close を無視する
   * 2. 閉じた socket を忘れる
   * 3. Discord が再接続不可とする close code なら止まる
   * 4. それ以外は backoff の後に再接続する: 4007 invalid seq と 4009 session timed out は新しい
   *    session を IDENTIFY、ほかの code は RESUME
   */
  public disconnected(code: number) {
    // Step 1: socket を待っていなければ close を無視する
    if (this.connection === null) {
      return [];
    }

    // Step 2: 閉じた socket を忘れる
    this.connection = null;

    // Step 3: Discord が再接続不可とする close code なら止まる
    if (stopCloseCodes.has(code)) {
      return [{ type: "stop", reason: `${GatewayCloseCodes[code]} (${code})` } as const];
    }

    // Step 4: それ以外は backoff の後に再接続する: 4007 invalid seq と 4009 session timed out は新しい
    // session を IDENTIFY、ほかの code は RESUME
    return [this.reconnect({ at: this.backoff(), resume: !newSessionCloseCodes.has(code) })];
  }

  /**
   * 時刻になった heartbeat を送る。
   * 1. socket が open していない、または HELLO の前なら何もしない
   * 2. 直前の heartbeat に ACK が無ければ close し、backoff の後に RESUME する
   * 3. 最後の sequence を heartbeat で送り、1 間隔後に次の heartbeat を予約する
   */
  public heartbeatDue() {
    // Step 1: socket が open していない、または HELLO の前なら何もしない
    if (
      this.connection === null ||
      this.connection === "connecting" ||
      this.connection.heartbeatInterval === null
    ) {
      return [];
    }

    // Step 2: 直前の heartbeat に ACK が無ければ close し、backoff の後に RESUME する
    if (!this.connection.acked) {
      return this.closeAndReconnect({ at: this.backoff(), resume: true });
    }

    // Step 3: 最後の sequence を heartbeat で送り、1 間隔後に次の heartbeat を予約する
    this.connection.acked = false;
    return [
      this.send({ op: GatewayOpcodes.Heartbeat, d: this.receivedSequence }),
      { type: "scheduleHeartbeat", at: this.now() + this.connection.heartbeatInterval } as const,
    ];
  }

  /**
   * 受け取った payload を opcode で振り分ける。
   * 1. HELLO: IDENTIFY か RESUME を送り、jitter を掛けた間隔の後に最初の heartbeat を予約する
   * 2. heartbeat 要求: すぐに heartbeat を送る
   * 3. heartbeat ACK: 直前の heartbeat を ACK 済みにする
   * 4. op 7 reconnect: close してすぐに RESUME する
   * 5. op 9 invalid session: close し、1〜5 秒後に再接続する。RESUME するのは d が true のときだけ
   * 6. dispatch: 受信位置を覚え、event を渡す
   * 7. それ以外の opcode: 無視する
   */
  private handle(args: { connection: Connection; payload: GatewayReceivePayload }) {
    const { connection, payload } = args;
    switch (payload.op) {
      case GatewayOpcodes.Hello: {
        // Step 1: HELLO: IDENTIFY か RESUME を送り、jitter を掛けた間隔の後に最初の heartbeat を予約する
        return this.hello({ connection, heartbeatInterval: payload.d.heartbeat_interval });
      }

      case GatewayOpcodes.Heartbeat: {
        // Step 2: heartbeat 要求: すぐに heartbeat を送る
        return [this.send({ op: GatewayOpcodes.Heartbeat, d: this.receivedSequence })];
      }

      case GatewayOpcodes.HeartbeatAck: {
        // Step 3: heartbeat ACK: 直前の heartbeat を ACK 済みにする
        connection.acked = true;
        return [];
      }

      case GatewayOpcodes.Reconnect: {
        // Step 4: op 7 reconnect: close してすぐに RESUME する
        return this.closeAndReconnect({ at: this.now(), resume: true });
      }

      case GatewayOpcodes.InvalidSession: {
        // Step 5: op 9 invalid session: close し、1〜5 秒後に再接続する。RESUME するのは d が true の
        // ときだけ
        return this.closeAndReconnect({
          at: this.now() + 1000 + this.random() * 4000,
          resume: payload.d,
        });
      }

      case GatewayOpcodes.Dispatch: {
        // Step 6: dispatch: 受信位置を覚え、event を渡す
        return this.dispatch(payload);
      }

      default: {
        // Step 7: それ以外の opcode: 無視する
        return [];
      }
    }
  }

  /**
   * HELLO を受けて handshake を始める。
   * 1. HELLO の間隔を socket に記録し、ACK 済みから数え始める
   * 2. IDENTIFY か RESUME を送り、間隔に 0〜1 の jitter を掛けた後に最初の heartbeat を予約する
   */
  private hello(args: { connection: Connection; heartbeatInterval: number }) {
    // Step 1: HELLO の間隔を socket に記録し、ACK 済みから数え始める
    args.connection.heartbeatInterval = args.heartbeatInterval;
    args.connection.acked = true;

    // Step 2: IDENTIFY か RESUME を送り、間隔に 0〜1 の jitter を掛けた後に最初の heartbeat を予約する
    return [
      this.handshake(),
      {
        type: "scheduleHeartbeat",
        at: this.now() + args.heartbeatInterval * this.random(),
      } as const,
    ];
  }

  /**
   * HELLO の後に送る最初の payload を作る。
   * 1. session ID と確認済み位置があれば RESUME を送る
   * 2. 無ければ IDENTIFY を送り、新しい session を始める
   */
  private handshake() {
    const { sessionId, sequence } = this.persistent;

    // Step 1: session ID と確認済み位置があれば RESUME を送る
    if (sessionId !== null && sequence !== null) {
      return this.send({
        op: GatewayOpcodes.Resume,
        d: { token: this.token, session_id: sessionId, seq: sequence },
      });
    }

    // Step 2: 無ければ IDENTIFY を送り、新しい session を始める
    return this.send({
      op: GatewayOpcodes.Identify,
      d: {
        token: this.token,
        intents: this.intents,
        properties: { os: "linux", browser: "migiwa", device: "migiwa" },
      },
    });
  }

  /**
   * Dispatch を記録して event を渡す。
   * 1. 新しい READY なら session ID・resume URL と確認の起点を保存する
   * 2. 受信位置を更新し、次の連番を未確認として追跡する
   * 3. READY か RESUMED なら接続できたので、再接続の間隔を 1 秒に戻す
   * 4. event を渡す
   */
  private dispatch(payload: GatewayDispatchPayload) {
    // Step 1: 新しい READY なら session ID・resume URL と確認の起点を保存する
    if (
      payload.t === GatewayDispatchEvents.Ready &&
      payload.d.session_id !== this.persistent.sessionId &&
      Number.isSafeInteger(payload.s)
    ) {
      // READY 自体が未確認のまま止まった場合も replay の対象にする。
      this.trackedThrough = payload.s - 1;
      this.persistent = {
        ...this.persistent,
        sessionId: payload.d.session_id,
        resumeUrl: payload.d.resume_gateway_url,
        sequence: this.trackedThrough,
      };
      this.unconfirmed.clear();
    }

    // Step 2: 受信位置を更新し、次の連番を未確認として追跡する
    this.receivedSequence = payload.s;

    if (this.trackedThrough !== null && payload.s === this.trackedThrough + 1) {
      this.unconfirmed.add(payload.s);
      this.trackedThrough = payload.s;
    }

    // Step 3: READY か RESUMED なら接続できたので、再接続の間隔を 1 秒に戻す
    if (payload.t === GatewayDispatchEvents.Ready || payload.t === GatewayDispatchEvents.Resumed) {
      this.retryDelay = initialRetryDelay;
    }

    // Step 4: event を渡す
    return [
      {
        type: "dispatch",
        event: {
          type: payload.t,
          sequence: payload.s,
          sessionId: this.persistent.sessionId,
          data: payload.d,
        },
      } as const,
    ];
  }

  /**
   * 今の socket を session を残したまま閉じ、再接続を出す。
   */
  private closeAndReconnect(args: { at: number; resume: boolean }) {
    return [{ type: "disconnect", code: resumableCloseCode } as const, this.reconnect(args)];
  }

  /**
   * 失敗の後に再接続する時刻を返し、次の間隔を倍にする（上限は maxRetryDelay）。
   */
  private backoff() {
    // 間隔の 1/2〜1 に散らす。上に散らすと上限を超え、下限が無いと再接続が詰まる。
    const at = this.now() + this.retryDelay * (0.5 + this.random() / 2);
    this.retryDelay = Math.min(this.retryDelay * 2, maxRetryDelay);
    return at;
  }

  /**
   * 再接続の出力を作り、新しい socket を待つ状態にする。
   * 1. 新しい socket を待つ状態にする
   * 2. RESUME を求められ、session と resume URL があれば resume URL へ RESUME で再接続する
   * 3. それ以外は session を捨て、gateway URL へ IDENTIFY で再接続する
   */
  private reconnect(args: { at: number; resume: boolean }) {
    const { sessionId, sequence, resumeUrl, gatewayUrl } = this.persistent;

    // Step 1: 新しい socket を待つ状態にする
    this.connection = "connecting";

    // Step 2: RESUME を求められ、session と resume URL があれば resume URL へ RESUME で再接続する
    if (args.resume && sessionId !== null && sequence !== null && resumeUrl !== null) {
      return {
        type: "reconnect",
        at: args.at,
        url: this.connectUrl(resumeUrl),
        resume: true,
      } as const;
    }

    // Step 3: それ以外は session を捨て、gateway URL へ IDENTIFY で再接続する
    this.persistent = { sessionId: null, sequence: null, resumeUrl: null, gatewayUrl };
    this.receivedSequence = null;
    this.trackedThrough = null;
    this.unconfirmed.clear();
    return {
      type: "reconnect",
      at: args.at,
      url: this.connectUrl(gatewayUrl),
      resume: false,
    } as const;
  }

  /**
   * 接続先の URL に API version と encoding の query を付ける。
   */
  private connectUrl(base: string) {
    const url = new URL(base);
    url.searchParams.set("v", APIVersion);
    url.searchParams.set("encoding", "json");
    return url.toString();
  }

  /**
   * Text frame を payload として読む。
   */
  private parse(text: string) {
    return Result.gen(() => this.parseSteps(text));
  }

  /**
   * Text frame を検証し、payload を返す。
   * 1. JSON として読めなければ GatewayPayloadParseError を返す
   * 2. 数値の op を持つ object でなければ GatewayPayloadParseError を返す
   * 3. payload を返す
   */
  private *parseSteps(text: string) {
    // Step 1: JSON として読めなければ GatewayPayloadParseError を返す
    const value = yield* Result.try({
      try: (): unknown => JSON.parse(text),
      catch: (cause) =>
        new GatewayPayloadParseError({ cause, message: "Gateway frame is not valid JSON" }),
    });

    // Step 2: 数値の op を持つ object でなければ GatewayPayloadParseError を返す
    if (!this.isPayload(value)) {
      return Result.err(
        new GatewayPayloadParseError({
          cause: value,
          message: "Gateway frame has no numeric op",
        }),
      );
    }

    // Step 3: payload を返す
    return Result.ok(value);
  }

  /**
   * JSON の値が数値の op を持つ object かを確かめる。op ごとの d の形は Discord の仕様を信頼して
   * 確かめない。
   */
  private isPayload(value: unknown): value is GatewayReceivePayload {
    return (
      typeof value === "object" && value !== null && "op" in value && typeof value.op === "number"
    );
  }

  /**
   * 送信する payload を出力の形にする。
   */
  private send(payload: GatewaySendPayload) {
    return { type: "send", payload } as const;
  }
}
