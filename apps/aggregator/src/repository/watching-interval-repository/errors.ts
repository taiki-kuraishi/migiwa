import { TaggedError } from "better-result";

export class WatchingIntervalQueryError extends TaggedError("WatchingIntervalQueryError")<{
  cause: unknown;
  message: string;
}> {}
