/**
 * Goal replay. A rolling recording of the last few seconds is kept in memory only (never
 * stored, never uploaded); after a goal the clip is shown once and thrown away.
 */
export const ReplayConfig = {
  /** Frames recorded per second of match time (the renderer interpolates between them). */
  sampleHz: 60,
  /** Longest run-up shown before the ball crosses the line, in seconds. */
  leadMax: 5.5,
  /** Shortest run-up shown (when the scoring side only just won the ball). */
  leadMin: 3,
  /** Extra seconds shown before the scoring side's move began, so it has a beginning. */
  context: 0.8,
  /** Seconds shown after the ball crosses the line (net, keeper, the first celebration steps). */
  tail: 1.6,
  /** The final strike plays slower: from this long before the goal, to this long after it. */
  slowBefore: 1.0,
  slowAfter: 0.5,
  slowSpeed: 0.5,
  /** Seconds to ease into and out of the slow part. */
  slowRamp: 0.3,
  /** A clip shorter than this is not worth showing. */
  minClip: 1.2,
} as const;
