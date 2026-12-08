export interface CompetingInterval {
  userId: string;
  competingKey: string;
  applicationId: string | null;
  name: string;
  startedAt: Date;
  endedAt: Date;
}
