import type { Vec2 } from '../math/Vec';

export type ControlAction =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'sprint'
  | 'precise'
  | 'shortPass'
  | 'throughPass'
  | 'loftedPass'
  | 'shoot'
  | 'teammate'
  | 'modifier'
  | 'skill'
  /** X: the trick key (elastico, roulette, flicks, body feint, rabona). */
  | 'trick';

/**
 * Logical input for one simulation step. Edges (pressed/released) are delivered to
 * exactly one step even when several steps run inside one rendered frame.
 */
export interface IHumanInput {
  isHeld(action: ControlAction): boolean;
  wasPressed(action: ControlAction): boolean;
  wasReleased(action: ControlAction): boolean;
  /** Analogue stick in screen space (x right, y up, length ≤ 1), or null when not in use. */
  stick?(): { readonly x: number; readonly y: number } | null;
}

/** Converts a screen-relative direction (x right, y up) into a pitch-space direction. */
export interface IScreenDirectionMapper {
  toPitch(screenX: number, screenUp: number, out: Vec2): Vec2;
}
