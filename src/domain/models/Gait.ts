/**
 * Stride length (one full gait cycle: left + right step) with the ball at his feet. Shared by
 * the simulation (dribble touch rhythm) and the animation (leg cycle), so the foot that
 * touches the ball is the foot that is swinging forward at that moment.
 */
export const strideLength = (speed: number): number => 1.15 + 1.6 * Math.min(1, Math.max(0, speed / 7.2));

/**
 * Stride length as he runs: short steps at a walk, long ones at a sprint. With the ball he keeps
 * to the rhythm of his touches. The legs and the sound of the boots both go by this.
 */
export const runStride = (speed: number, hasBall: boolean): number => (hasBall ? strideLength(speed) : 0.55 + 0.4 * Math.min(8, Math.max(0, speed)));
