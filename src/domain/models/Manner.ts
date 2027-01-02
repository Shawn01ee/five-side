/**
 * How a man runs and how he strikes a ball: the way he is told from the others at a distance. It is
 * only ever seen and heard. Where he goes, how fast, and where the ball goes are not changed by it.
 */
export type RunFormId = 'plain' | 'quick' | 'tall' | 'glide' | 'power' | 'sprint';
export type ShotFormId = 'drive' | 'snap' | 'curl' | 'punch' | 'hammer';

export interface Manner {
  readonly run: RunFormId;
  readonly shot: ShotFormId;
}

export const PLAIN: Manner = { run: 'plain', shot: 'drive' };

/** × the length of a stride at a run without the ball (with it, the steps keep time with the touches). */
export const OwnStride: Readonly<Record<RunFormId, number>> = { plain: 1, quick: 0.84, tall: 1.06, glide: 1.15, power: 0.97, sprint: 0.93 };
