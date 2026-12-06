/**
 * Port through which GET /me/passport shows versioned challenge progress (BE-017) without the passport feature
 * depending on the challenges feature. The challenges module (global) provides the implementation; when it is
 * absent the passport shows no progress rather than fabricated progress.
 */
export const CHALLENGE_PROGRESS_READER = Symbol('CHALLENGE_PROGRESS_READER');

export interface ChallengeProgressEntry {
  challengeId: string;
  count: number;
  target: number;
  completed: boolean;
}

export interface ChallengeProgressReader {
  /** Progress of `userId` in the challenges of `programId`, evaluated against the version they participate in. */
  progressFor(userId: string, programId: string): Promise<ChallengeProgressEntry[]>;
}
