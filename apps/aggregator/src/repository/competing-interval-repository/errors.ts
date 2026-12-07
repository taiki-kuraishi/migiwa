import { TaggedError } from "better-result";

export class CompetingIntervalQueryError extends TaggedError("CompetingIntervalQueryError")<{
  cause: unknown;
  message: string;
}> {}
