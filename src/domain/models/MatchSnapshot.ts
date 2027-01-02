import type { SkillMove } from './PlayerCommand';
import type { AttackDirection, CelebrationStyle, ControlPhase, PlayerRole, TacticalPhase, TeamSide } from './Types';

export type PossessionStateId = 'free' | 'controlled' | 'pass' | 'shot' | 'gkHeld' | 'dead';
export type RestartType = 'kickOff' | 'kickIn' | 'corner' | 'goalClearance' | 'freeKick' | 'penalty';
export type MatchPhase = RestartType | 'inPlay' | 'goal' | 'halfTime' | 'fullTime';
export type ActionKind = 'none' | 'kick' | 'tackle' | 'slide' | 'dive' | 'stumble' | 'celebrate' | 'skill';
export type ActionPhase = 'windup' | 'active' | 'recover';
export type KickKind = 'pass' | 'lofted' | 'shot' | 'chip' | 'throw' | 'header' | 'sideVolley' | 'overhead';

export interface PlayerSnapshotState {
  id: number;
  side: TeamSide;
  role: PlayerRole;
  isGoalkeeper: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  speed: number;
  sprinting: boolean;
  stamina: number;
  action: ActionKind;
  actionPhase: ActionPhase;
  /** 0–1 progress through the current action phase. */
  actionProgress: number;
  actionDirX: number;
  actionDirZ: number;
  kickKind: KickKind | null;
  skillMove: SkillMove | null;
  celebrationStyle: CelebrationStyle | null;
  diveHeight: number;
  hasBall: boolean;
  isHumanControlled: boolean;
  /** Shown a red card and waiting out the penalty: not on the pitch. */
  sentOff: boolean;
  /** Dribbling: seconds until the next planned touch, and since the last one (animation). */
  touchIn: number;
  sinceTouch: number;
}

export interface BallSnapshotState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  /** The court is wet: whoever predicts the ball must expect it to run on. */
  wet?: boolean;
}

export interface PossessionSnapshotState {
  state: PossessionStateId;
  ownerId: number | null;
  ownerSide: TeamSide | null;
  lastTouchId: number | null;
  lastTouchSide: TeamSide | null;
  intendedReceiverId: number | null;
  /** The space a through ball was played into, for the receiver to run on to (null for a pass to feet). */
  passInto: { readonly x: number; readonly z: number } | null;
  /** Team that currently has the ball (including passes in flight). */
  teamInPossession: TeamSide | null;
  /** How the owner has the ball (null when nobody controls it). */
  phase: ControlPhase | null;
}

export interface RestartSnapshotState {
  type: RestartType | null;
  side: TeamSide | null;
  spotX: number;
  spotZ: number;
  takerId: number | null;
  takerReady: boolean;
  /** Seconds left to take it, null while there is no clock on it. */
  left: number | null;
  /** A free kick from the second penalty mark (accumulated fouls). */
  tenMetre: boolean;
}

export interface MatchSnapshotState {
  time: number;
  step: number;
  phase: MatchPhase;
  half: 1 | 2 | 3 | 4;
  clockSeconds: number;
  players: PlayerSnapshotState[];
  ball: BallSnapshotState;
  possession: PossessionSnapshotState;
  attackDirection: { home: AttackDirection; away: AttackDirection };
  score: { home: number; away: number };
  restart: RestartSnapshotState;
  controlledPlayerId: number | null;
  /** Side the user controls (null for CPU vs CPU). */
  humanSide: TeamSide | null;
  /** Human shot-power charge 0–1 (0 when not charging). */
  shotCharge: number;
  /** The teammate the user's short pass would go to (highlighted), if any. */
  passPreviewId: number | null;
  /** A pass or shot the user pressed for a ball still on its way (played first time on arrival). */
  oneTouch: 'pass' | 'shoot' | null;
  /** Where a ball in the air will come down, and in how many seconds (inactive on the ground). */
  landing: { active: boolean; x: number; z: number; t: number };
  /** Fouls committed this half (accumulated-foul count), per team. */
  fouls: { home: number; away: number };
  /** Each team's phase of play (TeamTactics). */
  tactics: { home: TacticalPhase; away: TacticalPhase };
}

type DeepReadonly<T> = T extends (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/** Read-only world view consumed by controllers, AI and the renderer. */
export type MatchSnapshot = DeepReadonly<MatchSnapshotState>;
export type PlayerSnapshot = DeepReadonly<PlayerSnapshotState>;
export type BallSnapshot = DeepReadonly<BallSnapshotState>;

export const createPlayerSnapshot = (): PlayerSnapshotState => ({
  id: 0,
  side: 'home',
  role: 'FIX',
  isGoalkeeper: false,
  x: 0,
  z: 0,
  vx: 0,
  vz: 0,
  facing: 0,
  speed: 0,
  sprinting: false,
  stamina: 1,
  action: 'none',
  actionPhase: 'windup',
  actionProgress: 0,
  actionDirX: 1,
  actionDirZ: 0,
  kickKind: null,
  skillMove: null,
  celebrationStyle: null,
  diveHeight: 0,
  hasBall: false,
  touchIn: 99,
  sinceTouch: 99,
  isHumanControlled: false,
  sentOff: false,
});

export const createMatchSnapshot = (playerCount: number): MatchSnapshotState => ({
  time: 0,
  step: 0,
  phase: 'kickOff',
  half: 1,
  clockSeconds: 0,
  players: Array.from({ length: playerCount }, createPlayerSnapshot),
  ball: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grounded: true },
  possession: {
    state: 'free',
    ownerId: null,
    ownerSide: null,
    lastTouchId: null,
    lastTouchSide: null,
    intendedReceiverId: null,
    passInto: null,
    teamInPossession: null,
    phase: null,
  },
  attackDirection: { home: 1, away: -1 },
  score: { home: 0, away: 0 },
  restart: { type: null, side: null, spotX: 0, spotZ: 0, takerId: null, takerReady: false, left: null, tenMetre: false },
  controlledPlayerId: null,
  humanSide: null,
  shotCharge: 0,
  passPreviewId: null,
  oneTouch: null,
  landing: { active: false, x: 0, z: 0, t: 0 },
  fouls: { home: 0, away: 0 },
  tactics: { home: 'stoppage', away: 'stoppage' },
});

/** Copies snapshot data without allocating (used for render double-buffering). */
export const copyMatchSnapshot = (src: MatchSnapshot, dst: MatchSnapshotState): void => {
  dst.time = src.time;
  dst.step = src.step;
  dst.phase = src.phase;
  dst.half = src.half;
  dst.clockSeconds = src.clockSeconds;
  for (let i = 0; i < src.players.length; i++) {
    const s = src.players[i]!;
    const d = dst.players[i] ?? (dst.players[i] = createPlayerSnapshot());
    Object.assign(d, s);
  }
  Object.assign(dst.ball, src.ball);
  Object.assign(dst.possession, src.possession);
  dst.attackDirection.home = src.attackDirection.home;
  dst.attackDirection.away = src.attackDirection.away;
  dst.score.home = src.score.home;
  dst.score.away = src.score.away;
  Object.assign(dst.restart, src.restart);
  dst.controlledPlayerId = src.controlledPlayerId;
  dst.humanSide = src.humanSide;
  dst.shotCharge = src.shotCharge;
  dst.passPreviewId = src.passPreviewId;
  dst.oneTouch = src.oneTouch;
  Object.assign(dst.landing, src.landing);
  dst.fouls.home = src.fouls.home;
  dst.fouls.away = src.fouls.away;
  dst.tactics.home = src.tactics.home;
  dst.tactics.away = src.tactics.away;
};
