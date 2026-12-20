import type { PlayerCommand } from '../models/PlayerCommand';
import type { MatchSnapshot, PlayerSnapshot } from '../models/MatchSnapshot';

export interface ControllerContext {
  readonly snapshot: MatchSnapshot;
  readonly self: PlayerSnapshot;
  readonly dt: number;
  readonly time: number;
  /**
   * The match as it looked `delay` seconds ago (for reaction time). Controllers that
   * model perception use it for the ball and other players; their own state is `self`.
   */
  readonly perceive?: (delay: number) => MatchSnapshot;
}

export type ControllerKind = 'human' | 'ai' | 'goalkeeper';

/**
 * Strategy interface for anything that drives a player. Implementations read a
 * read-only snapshot and return a command; they never mutate the ball, possession or
 * match state directly. Human and AI controllers are interchangeable (Liskov).
 */
export interface IPlayerController {
  readonly kind: ControllerKind;
  decide(context: ControllerContext): PlayerCommand;
  /** Called when the controller starts driving a player (clears stale state). */
  onAttach(playerId: number): void;
  onDetach(): void;
}
