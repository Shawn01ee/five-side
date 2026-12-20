/**
 * Stride length (one full gait cycle: left + right step) at a running speed. Shared by
 * the simulation (dribble touch rhythm) and the animation (leg cycle), so the foot that
 * touches the ball is the foot that is swinging forward at that moment.
 */
export const strideLength = (speed: number): number => 1.15 + 1.6 * Math.min(1, Math.max(0, speed / 7.2));
