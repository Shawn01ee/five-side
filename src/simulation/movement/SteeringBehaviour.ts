import { clamp } from '../../domain/math/Vec';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';

export interface ArriveOptions {
  /** Start slowing within this distance. */
  readonly slowRadius?: number;
  /** Considered arrived within this distance. */
  readonly stopRadius?: number;
  /** Allow sprinting when far away. */
  readonly urgent?: boolean;
  readonly sprintDistance?: number;
}

/**
 * Arrival steering: writes a move direction (magnitude 0–1) and speed tier into `cmd`.
 * Small adjustments are walked, longer runs jogged, urgent long runs sprinted.
 */
export const arrive = (fromX: number, fromZ: number, toX: number, toZ: number, cmd: PlayerCommand, options: ArriveOptions = {}): number => {
  const slowRadius = options.slowRadius ?? 2.2;
  const stopRadius = options.stopRadius ?? 0.3;
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist <= stopRadius) {
    cmd.move.set(0, 0);
    cmd.speedTier = 'walk';
    return dist;
  }
  const magnitude = clamp((dist - stopRadius) / slowRadius, 0.25, 1);
  cmd.move.set((dx / dist) * magnitude, (dz / dist) * magnitude);
  if (options.urgent && dist > (options.sprintDistance ?? 5)) cmd.speedTier = 'sprint';
  else if (dist > 1.6 || options.urgent) cmd.speedTier = 'jog';
  else cmd.speedTier = 'walk';
  return dist;
};

/** Point on the segment from `ax,az` toward `bx,bz`, `distance` metres from a. */
export const pointToward = (ax: number, az: number, bx: number, bz: number, distance: number): { x: number; z: number } => {
  const dx = bx - ax;
  const dz = bz - az;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return { x: ax, z: az };
  const t = Math.min(distance, d) / d;
  return { x: ax + dx * t, z: az + dz * t };
};
