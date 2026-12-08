export interface WatchingInterval {
  userId: string;
  watchingKey: string;
  applicationId: string | null;
  name: string;
  details: string | null;
  state: string | null;
  startedAt: Date;
  endedAt: Date;
}
