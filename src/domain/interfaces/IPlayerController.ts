import type { PlayerCommand } from '../models/PlayerCommand';
import type { MatchSnapshot, PlayerSnapshot } from '../models/MatchSnapshot';

export interface ControllerContext {
  readonly snapshot: MatchSnapshot;
  readonly self: PlayerSnapshot;
  readonly dt: number;
  readonly time: number;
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
