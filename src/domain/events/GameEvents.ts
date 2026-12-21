import type { TackleFoulReason, TeamSide } from '../models/Types';
import type { RestartType, PossessionStateId, KickKind } from '../models/MatchSnapshot';

/** Named techniques the HUD can call out when the user performs them. */
export type Technique =
  | 'finesse'
  | 'chip'
  | 'driven'
  | 'loftedThrough'
  | 'passAndRun'
  | 'stepOver'
  | 'dragBack'
  | 'sideStep'
  | 'burst'
  | 'fakeShot'
  | 'elastico'
  | 'roulette'
  | 'bodyFeint'
  | 'rainbow'
  | 'sombrero'
  | 'nutmeg'
  | 'rabona'
  | 'volley'
  | 'header'
  | 'sideVolley'
  | 'overhead'
  | 'oneTouch'
  | 'firstTime'
  | 'keeperRush';

export interface ScoreLine {
  readonly home: number;
  readonly away: number;
}

/** Typed catalogue of domain events. Presentation, audio and stats subscribe to these. */
export interface GameEventMap {
  GoalScored: { readonly scoringSide: TeamSide; readonly scorerId: number | null; readonly ownGoal: boolean; readonly score: ScoreLine };
  BallKicked: { readonly playerId: number; readonly kind: KickKind; readonly speed: number };
  PassCompleted: { readonly fromId: number; readonly toId: number };
  PossessionChanged: { readonly ownerId: number | null; readonly side: TeamSide | null; readonly state: PossessionStateId };
  PlayerSwitched: { readonly fromId: number | null; readonly toId: number };
  ShotSaved: { readonly goalkeeperId: number; readonly caught: boolean; readonly speed: number; readonly diving: boolean };
  BallHitPost: { readonly speed: number; readonly crossbar: boolean };
  NetImpact: { readonly goalSign: 1 | -1; readonly x: number; readonly y: number; readonly z: number; readonly speed: number };
  BallOutOfPlay: { readonly restart: RestartType; readonly side: TeamSide };
  FoulCalled: { readonly tacklerId: number; readonly victimId: number; readonly reason: TackleFoulReason; readonly restart: 'freeKick' | 'penalty' };
  TackleWon: { readonly tacklerId: number; readonly victimId: number; readonly slide: boolean };
  KickOffTaken: { readonly side: TeamSide };
  HalfTimeReached: { readonly score: ScoreLine };
  SecondHalfStarted: { readonly score: ScoreLine };
  MatchFinished: { readonly score: ScoreLine };
  TechniqueUsed: { readonly playerId: number; readonly technique: Technique };
}

export type GameEventType = keyof GameEventMap;
