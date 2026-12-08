import type { presenceStatuses } from "./constants";

export type PresenceStatus = (typeof presenceStatuses)[number];

export interface PresenceUpdate {
  userId: string;
  receivedAt: Date;
  status: PresenceStatus;
  // 同じ ms に届いた変化の順を、同じ session の中の seq で決める。
  sessionId: string;
  seq: number | null;
}

// つなぎ直したときの GUILD_CREATE が届けた、その時点の全員の状態。Discord は offline の user を presences に
// 載せないので、updates に無い user は offline で、activity も無い。bot は 1 つの guild にしか入っていない
// （GUILD_CREATE の id は 2026-12-08 時点で 1 種類）ので、guild を分けずにこの一覧を全員とみなす。
export interface GuildSnapshot<T> {
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // Presences の 1 人ずつを、同じ時刻・dispatch の変化として読んだもの。
  updates: T[];
}

// 1 つの PRESENCE_UPDATE の時点で遊んでいたゲーム（activities の type 0）。key は application_id、無ければ name。
export interface Game {
  key: string;
  applicationId: string | null;
  officialGameId: string | null;
  name: string;
}

export interface GameUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で遊んでいたゲームのすべて。空なら何も遊んでいない。
  games: Game[];
}

// 1 つの PRESENCE_UPDATE の時点で聴いていた曲（activities の type 2）。key は sync_id、無ければ name。
export interface Listening {
  key: string;
  syncId: string | null;
  name: string;
  details: string | null;
  state: string | null;
}

export interface ListeningUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で聴いていた曲のすべて。空なら何も聴いていない。
  listenings: Listening[];
}

// 1 つの PRESENCE_UPDATE の時点で続けていた配信（activities の type 1）。key は url（無ければ name）と state の組、
// state が無ければ url（無ければ name）。
export interface Streaming {
  key: string;
  url: string | null;
  name: string;
  details: string | null;
}

export interface StreamingUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で続けていた配信のすべて。空なら配信していない。
  streamings: Streaming[];
}

// 1 つの PRESENCE_UPDATE の時点で出していたカスタムステータス（activities の type 4）の文言。
export interface CustomStatus {
  state: string;
}

export interface CustomStatusUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で出していたカスタムステータスのすべて。空なら出していない。
  customStatuses: CustomStatus[];
}

// 1 つの PRESENCE_UPDATE の時点で参加していた大会（activities の type 5）。key は application_id、無ければ name。
export interface Competing {
  key: string;
  applicationId: string | null;
  name: string;
}

export interface CompetingUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で参加していた大会のすべて。空なら参加していない。
  competings: Competing[];
}

// 1 つの PRESENCE_UPDATE の時点で見ていた作品（activities の type 3）。
export interface Watching {
  key: string;
  applicationId: string | null;
  name: string;
  details: string | null;
  state: string | null;
}

export interface WatchingUpdate {
  userId: string;
  receivedAt: Date;
  sessionId: string;
  seq: number | null;
  // その時点で見ていた作品のすべて。空なら何も見ていない。
  watchings: Watching[];
}
