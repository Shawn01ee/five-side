import type { Match } from '../domain/entities/Match';
import type { MatchSnapshotState } from '../domain/models/MatchSnapshot';
import { createPlayerSnapshot } from '../domain/models/MatchSnapshot';
import type { PlayerId, TacticalPhase, TeamSide } from '../domain/models/Types';
import type { ControlPhaseSource, TouchTimeline } from './actions/DribblingSystem';
import type { SimulationWorld } from './SimulationWorld';
import { predictLanding } from './physics/BallPhysics';

export interface SnapshotExtras {
  readonly time: number;
  readonly step: number;
  readonly takerId: PlayerId | null;
  readonly takerReady: boolean;
  readonly restartLeft: number | null;
  readonly controlledId: PlayerId | null;
  readonly humanSide: TeamSide | null;
  readonly shotCharge: number;
  readonly passPreviewId?: PlayerId | null;
  readonly oneTouch?: 'pass' | 'shoot' | null;
  /** Dribble touch timing, so the foot can be animated onto the ball. */
  readonly touches?: TouchTimeline;
  /** The owner's control phase. */
  readonly control?: ControlPhaseSource;
  /** Fouls committed this half, per team. */
  readonly fouls?: Readonly<Record<TeamSide, number>>;
  /** Each team's phase of play. */
  readonly tactics?: Readonly<Record<TeamSide, { readonly phase: TacticalPhase }>>;
}

/**
 * Writes the read-only world view consumed by controllers, AI, HUD and renderer.
 * It reuses the same objects every step (no allocation in the hot loop).
 */
export const writeSnapshot = (out: MatchSnapshotState, world: SimulationWorld, match: Match, extras: SnapshotExtras): void => {
  out.time = extras.time;
  out.step = extras.step;
  out.phase = match.phase;
  out.half = match.half;
  out.clockSeconds = match.clockSeconds;

  const possession = world.possession;
  for (const p of world.players) {
    const s = out.players[p.id] ?? (out.players[p.id] = createPlayerSnapshot());
    const a = p.action;
    s.id = p.id;
    s.side = p.side;
    s.role = p.identity.role;
    s.isGoalkeeper = p.isGoalkeeper;
    s.x = p.position.x;
    s.z = p.position.z;
    s.vx = p.velocity.x;
    s.vz = p.velocity.z;
    s.facing = p.facing;
    s.speed = p.speed;
    s.sprinting = p.sprinting;
    s.stamina = p.stamina;
    s.action = a.kind;
    s.actionPhase = a.phase;
    s.actionProgress = a.progress;
    s.actionDirX = a.dirX;
    s.actionDirZ = a.dirZ;
    s.kickKind = a.kickKind;
    s.skillMove = a.skillMove;
    s.celebrationStyle = a.celebrationStyle;
    s.diveHeight = a.height;
    s.hasBall = possession.isOwner(p.id);
    s.isHumanControlled = p.isHumanControlled;
    s.sentOff = p.sentOff;
    const touches = extras.touches;
    s.touchIn = touches && s.hasBall ? touches.nextTouchAt(p.id) - extras.time : 99;
    s.sinceTouch = touches ? extras.time - touches.lastTouchAt(p.id) : 99;
  }

  const b = world.ball;
  out.ball.x = b.position.x;
  out.ball.y = b.position.y;
  out.ball.z = b.position.z;
  out.ball.vx = b.velocity.x;
  out.ball.vy = b.velocity.y;
  out.ball.vz = b.velocity.z;
  out.ball.grounded = b.grounded;
  out.ball.wet = b.wet;

  const ps = out.possession;
  ps.state = possession.state;
  ps.ownerId = possession.isOwner(possession.ownerId ?? -1) ? possession.ownerId : null;
  ps.ownerSide = ps.ownerId !== null ? possession.ownerSide : null;
  ps.lastTouchId = possession.lastTouchId;
  ps.lastTouchSide = possession.lastTouchSide;
  ps.intendedReceiverId = possession.intendedReceiverId;
  ps.passInto = possession.passInto;
  ps.teamInPossession = possession.teamInPossession;
  ps.phase = ps.ownerId !== null && extras.control ? extras.control.controlPhase(ps.ownerId, extras.time) : null;

  out.attackDirection.home = world.home.attackDirection;
  out.attackDirection.away = world.away.attackDirection;
  out.score.home = match.score.home;
  out.score.away = match.score.away;

  const r = match.restart;
  out.restart.type = r ? r.type : null;
  out.restart.side = r ? r.side : null;
  out.restart.spotX = r ? r.spotX : 0;
  out.restart.spotZ = r ? r.spotZ : 0;
  out.restart.takerId = extras.takerId;
  out.restart.takerReady = extras.takerReady;
  out.restart.left = extras.restartLeft;
  out.restart.tenMetre = r?.tenMetre === true;

  out.controlledPlayerId = extras.controlledId;
  out.humanSide = extras.humanSide;
  out.shotCharge = extras.shotCharge;
  out.passPreviewId = extras.passPreviewId ?? null;
  out.oneTouch = extras.oneTouch ?? null;
  writeLanding(out, world);
  out.fouls.home = extras.fouls?.home ?? 0;
  out.fouls.away = extras.fouls?.away ?? 0;
  out.tactics.home = extras.tactics?.home.phase ?? 'stoppage';
  out.tactics.away = extras.tactics?.away.phase ?? 'stoppage';
};

/**
 * Where a ball in the air will come down, from the ball's own flight model (drag and spin
 * included), for the landing marker: lofted passes, chips, clearances and flicks. Not for
 * a ball on the ground, one about to land, or one in the keeper's hands.
 */
const writeLanding = (out: MatchSnapshotState, world: SimulationWorld): void => {
  const l = out.landing;
  const state = out.possession.state;
  const b = world.ball;
  if (b.position.y < 0.5 || state === 'gkHeld' || state === 'dead' || out.phase !== 'inPlay' || !predictLanding(b.position, b.velocity, b.spin, l) || l.t < 0.15) {
    l.active = false;
    return;
  }
  l.active = true;
};
