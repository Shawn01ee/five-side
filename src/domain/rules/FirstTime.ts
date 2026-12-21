import { GameplayConfig } from '../../config/GameplayConfig';

/**
 * How much looser a ball is placed when it is struck first time, without a controlling
 * touch: the faster it comes in, and the poorer the player's first touch, the more.
 * 1 for a ball at rest.
 */
export const firstTimeErrorFactor = (incomingSpeed: number, firstTouch01: number, cfg = GameplayConfig.oneTouch): number =>
  1 + cfg.errorPerSpeed * Math.max(0, incomingSpeed) * Math.max(0, 1.2 - firstTouch01);
