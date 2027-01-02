import type { PerkId } from '../rules/Perks';
import type { CardColor, TackleFoulReason, TeamSide } from '../models/Types';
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
  | 'weakFoot'
  | 'synergy'
  | 'oneTouch'
  | 'firstTime'
  | 'keeperRush';

export interface ScoreLine {
  readonly home: number;
  readonly away: number;
}

/** Typed catalogue of domain events. Presentation, audio and stats subscribe to these. */
export interface GameEventMap {
  GoalScored: { readonly scoringSide: TeamSide; readonly scorerId: number | null; readonly ownGoal: boolean; readonly score: ScoreLine; readonly rebound?: boolean };
  BallKicked: {
    readonly playerId: number;
    readonly kind: KickKind;
    readonly speed: number;
    /** For a shot: from how far (m), and whether it was struck without taking the ball down first. */
    readonly shot?: { readonly distance: number; readonly firstTime: boolean };
    /** Struck out of the air: with the head, or on the volley (overhead included). */
    readonly aerial?: 'header' | 'volley';
  };
  /** The ball came off a player who did not control it (a block, a ball too hot to take). */
  BallDeflected: { readonly playerId: number; readonly speed: number };
  PassCompleted: { readonly fromId: number; readonly toId: number };
  PossessionChanged: { readonly ownerId: number | null; readonly side: TeamSide | null; readonly state: PossessionStateId };
  PlayerSwitched: { readonly fromId: number | null; readonly toId: number };
  ShotSaved: { readonly goalkeeperId: number; readonly caught: boolean; readonly speed: number; readonly diving: boolean };
  BallHitPost: { readonly speed: number; readonly crossbar: boolean };
  NetImpact: { readonly goalSign: 1 | -1; readonly x: number; readonly y: number; readonly z: number; readonly speed: number };
  BallOutOfPlay: { readonly restart: RestartType; readonly side: TeamSide };
  FoulCalled: {
    readonly tacklerId: number;
    readonly victimId: number;
    readonly reason: TackleFoulReason;
    readonly restart: 'freeKick' | 'penalty';
    /** The offender's team's fouls this half, this one included. */
    readonly fouls: number;
    /** A direct kick from the second penalty mark (the team is past its allowed fouls). */
    readonly tenMetre: boolean;
    /** The whistle came after a spell of advantage that did not pay off. */
    readonly afterAdvantage: boolean;
  };
  /** The fouled team keeps the ball: play goes on (the foul is called back if it loses it). */
  AdvantagePlayed: { readonly tacklerId: number; readonly victimId: number };
  CardShown: { readonly playerId: number; readonly side: TeamSide; readonly color: CardColor; readonly secondYellow: boolean };
  /** A sent-off player's team is back to full strength. */
  PlayerReturned: { readonly playerId: number; readonly side: TeamSide };
  TackleWon: { readonly tacklerId: number; readonly victimId: number; readonly slide: boolean };
  KickOffTaken: { readonly side: TeamSide };
  /** The time of the half is up, and this side may finish its attack. */
  LastAttack: { readonly side: TeamSide };
  HalfTimeReached: { readonly score: ScoreLine };
  SecondHalfStarted: { readonly score: ScoreLine };
  /** Level after the second half: extra time is next. */
  ExtraTimeReached: { readonly score: ScoreLine };
  /** A half of extra time begins (3 = the first, 4 = the second). */
  ExtraTimeStarted: { readonly score: ScoreLine; readonly half: 3 | 4 };
  MatchFinished: { readonly score: ScoreLine };
  TechniqueUsed: { readonly playerId: number; readonly technique: Technique };
  /** A team perk (rogue run) has come into play, for one player or (null) for the whole team. */
  PerkTriggered: { readonly side: TeamSide; readonly perk: PerkId; readonly playerId: number | null };
}

export type GameEventType = keyof GameEventMap;
