import type { Player } from '../../domain/entities/Player';
import { clamp, smoothstep } from '../../domain/math/Vec';

/** Seconds a caught ball takes to travel from where it was caught to the keeper's hands. */
export const KEEPER_CATCH_EASE = 0.16;

/** Where a caught ball was when the keeper took it, and when. */
export interface CatchPoint {
  x: number;
  y: number;
  z: number;
  at: number;
}

export const emptyCatchPoint = (): CatchPoint => ({ x: 0, y: 1, z: 0, at: -1 });

/**
 * Where a held ball is, given the keeper and the time. Standing: cradled in front of the chest.
 * Diving: held close to the ground in front of him while he is in the air and on the floor,
 * rising to the chest as he gets up. A ball just caught eases there from where it was caught
 * instead of jumping.
 */
export const keeperHoldPoint = (gk: Player, caught: CatchPoint, time: number, out: { x: number; y: number; z: number }): void => {
  const fx = Math.cos(gk.facing);
  const fz = Math.sin(gk.facing);
  let x = gk.position.x + fx * 0.3;
  let y = 1.0;
  let z = gk.position.z + fz * 0.3;
  const a = gk.action;
  if (a.kind === 'dive') {
    const stand = a.phase === 'recover' ? smoothstep(0.45, 1, a.progress) : 0;
    const fly = a.phase === 'active' ? Math.max(0.3, a.height * 0.75) * Math.sin(Math.min(1, a.progress * 1.4) * Math.PI) : 0;
    const handsX = gk.position.x + a.dirX * 0.5;
    const handsZ = gk.position.z + a.dirZ * 0.5;
    const handsY = 0.35 + fly;
    x = handsX + (x - handsX) * stand;
    z = handsZ + (z - handsZ) * stand;
    y = handsY + (y - handsY) * stand;
  }
  const k = caught.at < 0 ? 1 : smoothstep(0, 1, clamp((time - caught.at) / KEEPER_CATCH_EASE, 0, 1));
  out.x = caught.x + (x - caught.x) * k;
  out.y = caught.y + (y - caught.y) * k;
  out.z = caught.z + (z - caught.z) * k;
};
