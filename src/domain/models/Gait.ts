/**
 * Stride length (one full gait cycle: left + right step) with the ball at his feet. Shared by
 * the simulation (dribble touch rhythm) and the animation (leg cycle), so the foot that
 * touches the ball is the foot that is swinging forward at that moment.
 */
export const strideLength = (speed: number): number => 1.15 + 1.6 * Math.min(1, Math.max(0, speed / 7.2));

/**
 * Stride length as he runs: that same rhythm, with shorter steps when he only strolls, and with his
 * own long or short ones (`own`) once he really runs. The legs and the sound of the boots both go by this.
 */
export const runStride = (speed: number, hasBall: boolean, own = 1): number =>
  strideLength(speed) * (hasBall ? 1 : (0.6 + 0.4 * Math.min(1, Math.max(0, speed / 1.6))) * (1 + (own - 1) * Math.min(1, Math.max(0, (speed - 2.4) / 2))));
