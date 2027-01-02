import { GameplayConfig } from '../../config/GameplayConfig';
import type { IRandom } from '../../domain/math/SeededRandom';
import { clamp } from '../../domain/math/Vec';
import type { MatchPhase, MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import { otherSide, type AttackDirection, type PlayerId, type TacticalPhase, type TeamSide } from '../../domain/models/Types';
import { findInterception, nearestOpponentDistance, passLaneRisk } from '../physics/SpatialQueries';
import { isInside, type FormationStyle } from '../../domain/models/Formation';
import type { FormationSystem, MutablePoint, ShapeMode } from './FormationSystem';
import { SpaceControl } from './SpaceControl';
import { AttackPatterns, type PatternPass } from './AttackPatterns';
import { SetPieces } from './SetPieces';
import { leaned, movementOf, type MovementStyle, type RunKind } from './MovementStyles';
import type { TacticsOverride } from './TacticTuning';
import { RunBook } from './RunBook';
import type { PlayStyleId } from '../../domain/rules/PlayStyleTraits';

export type AssignmentKind =
  | 'hold'
  | 'press'
  | 'cover'
  | 'mark'
  | 'support'
  | 'run'
  | 'chase'
  | 'receive'
  | 'carry'
  | 'take'
  | 'goalkeeper'
  | 'rush';

export interface TacticalAssignment {
  readonly kind: AssignmentKind;
  readonly x: number;
  readonly z: number;
  readonly urgent: boolean;
  /** Player being marked or pressed, when relevant. */
  readonly targetId: PlayerId | null;
}

/** Read-only view of a team's plan, consumed by that team's AI controllers. */
export interface ITacticalBoard {
  readonly side: TeamSide;
  /** The team's phase of play. */
  readonly phase?: TacticalPhase;
  assignment(playerId: PlayerId): TacticalAssignment;
  patternPass?(playerId: PlayerId): PatternPass | null;
}

interface MutableAssignment {
  kind: AssignmentKind;
  x: number;
  z: number;
  urgent: boolean;
  targetId: PlayerId | null;
}

export type TacticsAi = { -readonly [K in keyof typeof GameplayConfig.ai]: number };
type AiTuning = TacticsAi;
export type SupportWeights = { -readonly [K in keyof typeof GameplayConfig.support]: number };
export type OffBallTuning = { -readonly [K in keyof typeof GameplayConfig.offBall]: number };

/** Nominal sprint speed used for team-level reach estimates (attributes refine individual play). */
const REACH_SPEED = 6.6;
const SUPPORT_DIRECTIONS = 8;

/**
 * Team-level decisions, refreshed at 10 Hz: shape, primary presser, cover, marking,
 * support positions and forward runs. Individual controllers decide *how* to carry out
 * their assignment; this class only decides *what* each player is for.
 *
 * A small state machine sets the team's phase of play first:
 *
 *   in possession      buildUp ─ progression ─ finalThird   (by where the ball is)
 *                      counterAttack  (just won it, with their players caught upfield)
 *   out of possession  counterPress   (just lost it: hunt it straight away)
 *                      organisedDefence (wait in the formation's block, press from its line)
 *                      recovery       (beaten: sprint back goal-side)
 *
 * Roles then play the phase: the fixo stays the last outlet, the alas hold the width
 * and attack the far post, the pivot pins the last line.
 *
 * Stability comes from hysteresis on the presser, on support spots and on the phase
 * boundaries, so roles do not flicker between players every update.
 */
export class TeamTactics implements ITacticalBoard {
  private readonly assignments = new Map<PlayerId, MutableAssignment>();
  private readonly supportSpots = new Map<PlayerId, MutablePoint>();
  /** When each supporter next looks for a new spot (off-ball movement). */
  private readonly nextShift = new Map<PlayerId, number>();
  /** Until when a supporter bursts away to the new spot he has just picked. */
  private readonly burstUntil = new Map<PlayerId, number>();
  private isolating = false;
  /** Who each defender marked last update (marking hysteresis). */
  private readonly markOf = new Map<PlayerId, PlayerId>();
  /** Where the markers at a restart take each man to be: they follow a sudden break late. */
  private readonly believed = new Map<PlayerId, MutablePoint>();
  private readonly idle: MutableAssignment = { kind: 'hold', x: 0, z: 0, urgent: false, targetId: null };
  private readonly point: MutablePoint = { x: 0, z: 0 };
  /** Who controls which part of the pitch, refreshed with each tactics update. */
  readonly space: SpaceControl;
  private readonly patterns: AttackPatterns;
  private readonly setPieces: SetPieces;
  private readonly runBook: RunBook;
  private nextUpdate = 0;
  private presserId: PlayerId | null = null;
  private runnerId: PlayerId | null = null;
  private runnerRequested = false;
  private runUntil = 0;
  private nextRunAt = 0;
  private runRequested = false;
  private extraPressure = false;
  private keeperRush = false;
  private lastPossessionSide: TeamSide | null = null;
  private lastPhase: MatchPhase | null = null;
  private _phase: TacticalPhase = 'stoppage';
  /** Last side that had the ball in open play (a loose ball does not reset it). */
  private lastOwnedSide: TeamSide | null = null;
  private wonAt = -99;
  private lostAt = -99;
  /** A second runner, only on a counter-attack. */
  private runner2Id: PlayerId | null = null;
  private readonly style: FormationStyle;
  private readonly habits = new Map<MovementStyle, MovementStyle>();

  constructor(
    readonly side: TeamSide,
    private readonly shape: FormationSystem,
    private readonly pitch: PitchGeometry,
    private readonly rng: IRandom,
    private readonly cfg: AiTuning = GameplayConfig.ai,
    private readonly restartCfg = GameplayConfig.match,
    private readonly weights: SupportWeights = GameplayConfig.support,
    private readonly move: OffBallTuning = GameplayConfig.offBall,
    /** Each player's play style: it decides how he moves off the ball. */
    private readonly playStyleOf: (id: PlayerId) => PlayStyleId = () => 'custom',
    /** The idea the whole team shares (`TacticTuning`), on top of the formation. */
    private readonly idea: Pick<TacticsOverride, 'style' | 'runs' | 'wide' | 'holdWidth'> = {},
  ) {
    this.style = { ...shape.formation.style, ...idea.style };
    this.space = new SpaceControl(pitch);
    this.patterns = new AttackPatterns(side, pitch, this.space, cfg.comboEvery);
    this.setPieces = new SetPieces(pitch);
    this.runBook = new RunBook(side, pitch, this.space, rng, (p) => this.movement(p));
  }

  assignment(playerId: PlayerId): TacticalAssignment {
    return this.assignments.get(playerId) ?? this.idle;
  }

  patternPass(playerId: PlayerId): PatternPass | null {
    return this.patterns.passFor(playerId) ?? this.runBook.passFor(playerId);
  }

  /** The run a player is on (tests and debugging). */
  runOf(playerId: PlayerId): RunKind | null {
    return this.runBook.kindOf(playerId);
  }

  private movement(p: PlayerSnapshot): MovementStyle {
    const own = movementOf(this.move.variety > 0 ? this.playStyleOf(p.id) : 'balanced', p.role);
    if (!this.idea.runs && !this.idea.wide && !this.idea.holdWidth) return own;
    let habit = this.habits.get(own);
    if (!habit) this.habits.set(own, (habit = leaned(own, this.idea)));
    return habit;
  }

  /** The team's current phase of play. */
  get phase(): TacticalPhase {
    return this._phase;
  }

  /** Q held while defending: send an extra AI teammate to press the ball carrier. */
  setExtraPressure(active: boolean): void {
    this.extraPressure = active;
  }

  /** Q pressed while attacking: a teammate makes a forward run as soon as possible. */
  requestRun(): void {
    this.runRequested = true;
  }

  /** Q + S: the passer themself bursts forward after the pass. */
  requestRunFor(playerId: PlayerId, time: number): void {
    this.runnerId = playerId;
    this.runnerRequested = true;
    this.runUntil = time + 2.5;
    this.nextRunAt = time + 4;
    this.nextUpdate = 0;
  }

  /** W held while defending: the goalkeeper comes off the line toward the ball. */
  setKeeperRush(active: boolean): void {
    if (active !== this.keeperRush) this.nextUpdate = 0;
    this.keeperRush = active;
  }

  reset(): void {
    this.assignments.clear();
    this.supportSpots.clear();
    this.nextShift.clear();
    this.burstUntil.clear();
    this.believed.clear();
    this.markOf.clear();
    this.patterns.reset();
    this.setPieces.reset();
    this.runBook.reset();
    this.nextUpdate = 0;
    this.presserId = null;
    this.runnerId = null;
    this.runnerRequested = false;
    this.runUntil = 0;
    this.nextRunAt = 0;
    this.runRequested = false;
    this.extraPressure = false;
    this.keeperRush = false;
    this.lastPossessionSide = null;
    this.lastPhase = null;
    this._phase = 'stoppage';
    this.lastOwnedSide = null;
    this.wonAt = -99;
    this.lostAt = -99;
    this.runner2Id = null;
  }

  update(snapshot: MatchSnapshot, time: number): void {
    const possessionSide = snapshot.possession.teamInPossession;
    const transition = possessionSide !== this.lastPossessionSide || snapshot.phase !== this.lastPhase;
    if (!transition && time < this.nextUpdate && !this.runRequested) return;
    this.nextUpdate = time + this.cfg.tacticsInterval;
    this.space.update(snapshot);
    this.trackPossession(snapshot, possessionSide, time);
    this.lastPossessionSide = possessionSide;
    if (snapshot.phase === 'inPlay') this.believed.clear();
    this.lastPhase = snapshot.phase;
    // A requested run survives the transition from our pass to our teammate's control.
    if (transition && !(this.runnerId !== null && time < this.runUntil && possessionSide === this.side)) this.runnerId = null;

    const dir = snapshot.attackDirection[this.side];
    const mine = snapshot.players.filter((p) => p.side === this.side && !p.sentOff);
    const theirs = snapshot.players.filter((p) => p.side !== this.side && !p.sentOff);
    this._phase = this.decidePhase(snapshot, possessionSide, dir, mine, theirs, time);
    this.patterns.update(snapshot, this._phase, mine, theirs, time);
    if (this._phase !== 'counterAttack') this.runner2Id = null;
    if (snapshot.phase !== 'inPlay' || possessionSide !== this.side) this.runBook.stop();
    const rush = this.keeperRush && snapshot.phase === 'inPlay' && possessionSide !== this.side;
    for (const p of mine) if (p.isGoalkeeper) this.write(p.id, rush ? 'rush' : 'goalkeeper', p.x, p.z, rush, null);

    switch (snapshot.phase) {
      case 'inPlay':
        if (possessionSide === this.side) this.attack(snapshot, mine, theirs, dir, time);
        else if (possessionSide === otherSide(this.side)) this.defend(snapshot, mine, theirs, dir);
        else this.looseBall(snapshot, mine, theirs, dir);
        break;
      case 'kickOff':
      case 'kickIn':
      case 'corner':
      case 'goalClearance':
      case 'freeKick':
      case 'penalty':
        this.restart(snapshot, mine, theirs, dir, time);
        break;
      default:
        // Goal celebrations and breaks: stroll back to kick-off shape.
        for (const p of mine) {
          if (p.isGoalkeeper) continue;
          this.shape.anchor(p.role, 'kickOff', dir, 0, 0, this.point);
          this.write(p.id, 'hold', this.point.x, this.point.z, false, null);
        }
    }
  }

  // ---------------------------------------------------------------------------
  // Phase of play
  // ---------------------------------------------------------------------------

  /** Notes when the ball changes hands in open play (restarts do not count). */
  private trackPossession(s: MatchSnapshot, possessionSide: TeamSide | null, time: number): void {
    if (s.phase !== 'inPlay') {
      this.lastOwnedSide = null;
      return;
    }
    if (possessionSide === null) return;
    const before = this.lastOwnedSide;
    this.lastOwnedSide = possessionSide;
    if (before === null || before === possessionSide) return;
    if (possessionSide === this.side) this.wonAt = time;
    else this.lostAt = time;
  }

  private decidePhase(
    s: MatchSnapshot,
    possessionSide: TeamSide | null,
    dir: AttackDirection,
    mine: PlayerSnapshot[],
    theirs: PlayerSnapshot[],
    time: number,
  ): TacticalPhase {
    switch (s.phase) {
      case 'inPlay':
        break;
      case 'kickOff':
      case 'kickIn':
      case 'corner':
      case 'goalClearance':
      case 'freeKick':
      case 'penalty':
        return 'setPiece';
      default:
        return 'stoppage';
    }
    const L = this.pitch.halfLength;
    const ballU = s.ball.x * dir;
    const was = this._phase;
    if (possessionSide === this.side) {
      // Counter: just won it, with at most one of their outfield players goal-side of the ball.
      if (time - this.wonAt < this.cfg.counterWindow && ballU < L - 4 && (was === 'counterAttack' || time - this.wonAt < 0.3)) {
        let goalSide = 0;
        for (const o of theirs) if (!o.isGoalkeeper && o.x * dir > ballU + 0.5) goalSide++;
        if (goalSide <= this.cfg.counterGoalSide) return 'counterAttack';
      }
      if (was === 'finalThird' ? ballU > L * 0.28 : ballU > L * 0.36) return 'finalThird';
      if (was === 'buildUp' ? ballU < -L * 0.28 : ballU < -L * 0.36) return 'buildUp';
      return 'progression';
    }
    if (possessionSide === otherSide(this.side)) {
      // Beaten: fewer than two of ours are still goal-side of a ball in (or near) our half.
      let goalSide = 0;
      for (const p of mine) if (!p.isGoalkeeper && p.x * dir < ballU - 0.5) goalSide++;
      if (goalSide < 2 && ballU < L * 0.15) return 'recovery';
      if (time - this.lostAt < this.cfg.counterPressTime) return 'counterPress';
      return 'organisedDefence';
    }
    return 'looseBall';
  }

  // ---------------------------------------------------------------------------
  // In possession
  // ---------------------------------------------------------------------------

  private attack(s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection, time: number): void {
    const poss = s.possession;
    const carrierId = poss.state === 'pass' || poss.state === 'shot' ? null : poss.ownerId;
    const receiverId = poss.state === 'pass' ? poss.intendedReceiverId : null;
    const carrier = carrierId !== null ? s.players[carrierId] : undefined;
    const fromX = carrier ? carrier.x : s.ball.x;
    const fromZ = carrier ? carrier.z : s.ball.z;
    const L = this.pitch.halfLength;
    const W = this.pitch.halfWidth;
    const phase = this._phase;
    const { style } = this;
    const lineU = this.defensiveLineU(theirs, dir);

    this.isolating = carrier ? this.isOneVOne(carrier, theirs) : false;
    this.updateRunner(mine, theirs, dir, carrier, time, style.runEvery);
    if (phase === 'counterAttack') this.counterRunners(mine, theirs, dir, carrier, time);
    if (this.move.variety > 0) this.updateRunBook(s, mine, theirs, dir, carrier, lineU, time);

    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      const patternRun = this.patterns.runFor(p.id);
      const running = (p.id === this.runnerId && time < this.runUntil) || p.id === this.runner2Id;
      if (p.id === carrierId) {
        this.write(p.id, 'carry', p.x, p.z, false, null);
      } else if (p.id === receiverId) {
        const meet = findInterception(p, s.ball, REACH_SPEED);
        this.write(p.id, 'receive', meet.x, meet.z, true, null);
      } else if (this.setPieces.finishing(p.id, time) && !carrier) {
        const run = this.setPieces.finishing(p.id, time)!;
        this.write(p.id, 'run', run.x, run.z, true, null);
      } else if (patternRun && !p.isHumanControlled && !(running && this.runnerRequested)) {
        this.write(p.id, 'run', patternRun.x, patternRun.z, true, null);
      } else if (running) {
        // Into the space behind their last line (further and more direct on a counter).
        const counter = phase === 'counterAttack';
        const u = clamp(Math.max(p.x * dir + (counter ? 7 : 5), lineU + (counter ? 3 : 2.5)), -L + 3, L - 2.2);
        // On a counter the second man takes the other side, so one defender cannot watch both.
        const lane = counter && p.id === this.runner2Id && this.move.variety > 0 ? -Math.sign(fromZ * dir || 1) * W * 0.45 : p.z * dir * (counter ? 0.55 : 0.75);
        const v = clamp(lane, -W + 1.2, W - 1.2);
        this.write(p.id, 'run', u * dir, v * dir, true, null);
      } else if (this.runBook.targetFor(p.id)) {
        const leg = this.runBook.targetFor(p.id)!;
        this.write(p.id, 'run', leg.u * dir, leg.v * dir, true, null);
      } else if (this.runBook.coverId === p.id) {
        // The fixo has gone forward: this man drops straight into his place.
        this.shape.anchor('FIX', 'attack', dir, s.ball.x, s.ball.z, this.point);
        this.write(p.id, 'cover', this.point.x, this.point.z, true, null);
      } else {
        const habit = this.movement(p);
        this.shape.anchor(p.role, 'attack', dir, s.ball.x, s.ball.z, this.point);
        const spot = this.supportSpot(p, this.point.x, this.point.z, fromX, fromZ, mine, theirs, dir, carrierId, time, carrier ? carrier.speed : 9);
        let u = spot.x * dir;
        let v = spot.z * dir;
        let kind: AssignmentKind = 'support';
        // He shows for the ball by breaking away from his marker, not by strolling over.
        let urgent = time < (this.burstUntil.get(p.id) ?? 0);
        if (p.role === 'PIV' && style.pivotTarget && phase === 'finalThird' && habit.runs.pocket < 1) {
          // In the final third the pivot pins their last line, a step in front of the deepest
          // defender, but no deeper than the edge of the area (back to goal, a wall to play off).
          u = clamp(Math.max(u, lineU - 1.6), -L + 3, L - 6);
        } else if (this.isWide(p)) {
          const flank = p.role === 'ALA_L' ? -1 : 1;
          if (this.atFarPost(p, s, dir)) {
            // Ball deep on the other flank (a crossing position): attack the far post.
            u = L - 2.4;
            v = flank * 1.6;
            kind = 'run';
            urgent = true;
          } else if (phase === 'buildUp' || phase === 'progression') {
            v = flank * Math.max(flank * v, W * habit.holdWidth); // hold the width
          }
        }
        this.write(p.id, kind, u * dir, v * dir, urgent, null);
      }
    }
  }

  /** An ala who plays on his wing (some formations bring one of them inside). */
  private isWide(p: PlayerSnapshot): boolean {
    return (p.role === 'ALA_L' || p.role === 'ALA_R') && !isInside(this.shape.slotFor(p.role));
  }

  /** The ala on the side away from a ball deep on the other flank: his place is the far post. */
  private atFarPost(p: PlayerSnapshot, s: MatchSnapshot, dir: AttackDirection): boolean {
    if (this._phase !== 'finalThird' || !this.isWide(p)) return false;
    const flank = p.role === 'ALA_L' ? -1 : 1;
    const ballV = s.ball.z * dir;
    return this.shape.slotFor(p.role).attack.x > 0 && s.ball.x * dir > this.pitch.halfLength - 7 &&
      Math.abs(ballV) > this.pitch.halfWidth * 0.45 && Math.sign(ballV) === -flank;
  }

  /** Runs with some variety, by each player's style, for whoever has nothing else to do. */
  private updateRunBook(
    s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection,
    carrier: PlayerSnapshot | undefined, lineU: number, time: number,
  ): void {
    const busy = new Set<PlayerId>();
    for (const p of mine) {
      if (this.patterns.runFor(p.id) || p.id === this.runner2Id || (p.id === this.runnerId && time < this.runUntil) || this.setPieces.finishing(p.id, time) || this.atFarPost(p, s, dir)) busy.add(p.id);
    }
    const move = this.move;
    this.runBook.update({
      snapshot: s, mine, theirs, dir, carrier, lineU, time, busy, countering: this._phase === 'counterAttack',
      deepEvery: this.style.runEvery * move.deepRate, linkEvery: move.linkEvery, giveAndGo: move.giveAndGo,
      returnLane: this.cfg.returnLane, returnRoom: this.cfg.returnRoom,
    });
  }

  /**
   * The carrier faces one defender with nobody else near: his team-mates clear the space
   * around him (see `supportSpot`) so he can take the man on instead of being crowded.
   */
  private isOneVOne(carrier: PlayerSnapshot, theirs: PlayerSnapshot[]): boolean {
    let close = 0;
    let wide = 0;
    for (const o of theirs) {
      if (o.isGoalkeeper) continue;
      const d = Math.hypot(o.x - carrier.x, o.z - carrier.z);
      if (d < 3.5) close++;
      if (d < 6) wide++;
    }
    return close === 1 && wide === 1;
  }

  /** On a counter-attack two players break at once (the regular runner and one more). */
  private counterRunners(mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection, carrier: PlayerSnapshot | undefined, time: number): void {
    if (!carrier) return;
    const ranked = this.runCandidates(mine, theirs, dir, carrier);
    if (this.runnerId === null || time >= this.runUntil) {
      const first = ranked.find((p) => p.id !== this.runner2Id);
      if (first) {
        this.runnerId = first.id;
        this.runnerRequested = false;
        this.runUntil = time + 3;
      }
    }
    if (this.runner2Id === null) this.runner2Id = ranked.find((p) => p.id !== this.runnerId)?.id ?? null;
  }

  /** Outfield players (not the carrier or the fixo) best placed to run in behind, best first. */
  private runCandidates(mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection, carrier: PlayerSnapshot): PlayerSnapshot[] {
    const lineU = this.defensiveLineU(theirs, dir);
    const scored: { p: PlayerSnapshot; score: number }[] = [];
    for (const p of mine) {
      if (p.isGoalkeeper || p.id === carrier.id || p.role === 'FIX') continue;
      const u = p.x * dir;
      const space = nearestOpponentDistance(theirs, p.x + dir * 4, p.z, otherSide(this.side));
      scored.push({ p, score: u * 0.15 + Math.min(space, 5) * 0.25 + this.space.control(this.side, p.x + dir * 4, p.z) * 0.8 - Math.abs(u - lineU) * 0.05 });
    }
    return scored.sort((a, b) => b.score - a.score).map((e) => e.p);
  }

  private updateRunner(
    mine: PlayerSnapshot[],
    theirs: PlayerSnapshot[],
    dir: AttackDirection,
    carrier: PlayerSnapshot | undefined,
    time: number,
    runEvery: number,
  ): void {
    if (this.runnerId !== null && time < this.runUntil) return;
    this.runnerId = null;
    const requested = this.runRequested;
    this.runRequested = false;
    // Without a request the run book decides who goes, and how.
    if (!carrier || (!requested && (time < this.nextRunAt || this.move.variety > 0))) return;
    if (!requested && carrier.x * dir < -this.pitch.halfLength * 0.55) return;

    // The most advanced attacker with room ahead makes the run.
    const best = this.runCandidates(mine, theirs, dir, carrier)[0];
    if (!best) return;
    this.runnerId = best.id;
    this.runnerRequested = requested;
    this.runUntil = time + 2.2;
    this.nextRunAt = time + runEvery + this.rng.next() * 2.5;
  }

  /** Deepest outfield opponent in our attacking direction (their last line). */
  private defensiveLineU(theirs: PlayerSnapshot[], dir: AttackDirection): number {
    let line = -Infinity;
    for (const o of theirs) if (!o.isGoalkeeper) line = Math.max(line, o.x * dir);
    return Number.isFinite(line) ? line : 0;
  }

  /**
   * Picks a support spot near the formation anchor that is open, reachable by a safe
   * pass and not crowding teammates. Keeps the previous spot unless a clearly better
   * one appears (hysteresis).
   */
  private supportSpot(
    p: PlayerSnapshot,
    anchorX: number,
    anchorZ: number,
    fromX: number,
    fromZ: number,
    mine: PlayerSnapshot[],
    theirs: PlayerSnapshot[],
    dir: AttackDirection,
    carrierId: PlayerId | null,
    time: number,
    carrierSpeed: number,
  ): MutablePoint {
    const move = this.move;
    const w = this.weights;
    const habit = this.move.variety > 0 ? this.movement(p) : null;
    const idealPass = habit ? w.idealPass + habit.idealPass - 8 : w.idealPass;
    let radius = this.cfg.supportSampleRadius;
    const from = { x: fromX, z: fromZ };
    const opponentSide = otherSide(this.side);
    const score = (x: number, z: number): number => {
      // Room to receive: the ground around the spot belongs to us, and no opponent is on it.
      const open = w.open * (0.5 * clamp(nearestOpponentDistance(theirs, x, z, opponentSide) / 5, 0, 1) + 0.5 * this.space.control(this.side, x, z));
      const lane = passLaneRisk(from, { x, z }, 11, theirs, false);
      const d = Math.hypot(x - fromX, z - fromZ);
      const passDistance = 1 - clamp(Math.abs(d - idealPass) / idealPass, 0, 1);
      let crowd = 0;
      for (const m of mine) {
        if (m.id === p.id || m.id === carrierId || m.isGoalkeeper) continue;
        const md = Math.hypot(m.x - x, m.z - z);
        if (md < 4) crowd += (4 - md) / 4;
      }
      // 1v1: leave the carrier's space to him.
      const isolate = this.isolating ? 0.9 * clamp((5 - Math.hypot(x - fromX, z - fromZ)) / 5, 0, 1) : 0;
      const pull = Math.hypot(x - anchorX, z - anchorZ) / radius;
      const progress = clamp(((x - fromX) * dir) / 10, -1, 1);
      // Closeness to their goal, and to its centre line, is worth something in itself.
      const threat = w.threat === 0 ? 0 : clamp(1 - Math.hypot(this.pitch.halfLength - x * dir, z * 0.6) / this.pitch.halfLength, 0, 1);
      const base = open - w.lane * lane + w.passDistance * passDistance - w.crowd * crowd - w.pull * (habit?.tie ?? 1) * pull + w.progress * progress + w.threat * threat - isolate;
      if (!habit) return base;
      const near = clamp(1 - Math.hypot(this.pitch.halfLength - x * dir, z * 0.6) / this.pitch.halfLength, 0, 1);
      return base + habit.progress * progress + habit.threat * near + habit.wide * (Math.abs(z) / this.pitch.halfWidth);
    };

    let spot = this.supportSpots.get(p.id);
    // Nobody stands still waiting for the ball: with the lane blocked or a marker on him, or
    // when his timer is up, he looks for a new spot over a wider area and must actually move.
    let relocate = false;
    if (spot && move.shiftEvery > 0) {
      const blocked = passLaneRisk(from, { x: p.x, z: p.z }, 11, theirs, false) > move.blockedLane;
      const marked = nearestOpponentDistance(theirs, p.x, p.z, opponentSide) < move.markedDistance;
      const due = time >= (this.nextShift.get(p.id) ?? 0);
      if (due || ((blocked || marked) && time >= (this.nextShift.get(p.id) ?? 0) - move.shiftEvery * 0.55)) {
        relocate = true;
        // A carrier standing on the ball is waiting for someone to show: shift twice as often.
        const idle = carrierSpeed < 0.6;
        this.nextShift.set(p.id, time + move.shiftEvery * (idle ? move.idleFactor : 1) * (0.6 + 0.8 * this.rng.next()));
        radius *= move.searchScale;
      }
    } else if (!spot) {
      this.nextShift.set(p.id, time + move.shiftEvery * this.rng.next());
    }

    let bestX = anchorX;
    let bestZ = anchorZ;
    let best = relocate ? -Infinity : score(anchorX, anchorZ);
    const rings = relocate ? [0.55, 1] : [1];
    for (const ring of rings) {
      for (let i = 0; i < SUPPORT_DIRECTIONS; i++) {
        const a = (i / SUPPORT_DIRECTIONS) * Math.PI * 2;
        const c = this.pitch.clampToPlayable(anchorX + Math.cos(a) * radius * ring, anchorZ + Math.sin(a) * radius * ring, -1.0);
        if (relocate && spot && Math.hypot(c.x - spot.x, c.z - spot.z) < move.minShift) continue;
        const sc = score(c.x, c.z);
        if (sc > best) {
          best = sc;
          bestX = c.x;
          bestZ = c.z;
        }
      }
    }
    if (!spot) {
      spot = { x: bestX, z: bestZ };
      this.supportSpots.set(p.id, spot);
      return spot;
    }
    if (relocate) {
      if (best > -Infinity) {
        spot.x = bestX;
        spot.z = bestZ;
        this.burstUntil.set(p.id, time + move.burst);
      }
      return spot;
    }
    const stillNear = Math.hypot(spot.x - anchorX, spot.z - anchorZ) < radius * 1.6;
    if (!stillNear || best > score(spot.x, spot.z) + this.cfg.switchHysteresis) {
      spot.x = bestX;
      spot.z = bestZ;
    }
    return spot;
  }

  // ---------------------------------------------------------------------------
  // Out of possession
  // ---------------------------------------------------------------------------

  private defend(s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection): void {
    const poss = s.possession;
    const carrier = poss.ownerId !== null ? s.players[poss.ownerId] : undefined;
    const ownGoalX = -dir * this.pitch.halfLength;
    const L = this.pitch.halfLength;
    const phase = this._phase;
    const { style } = this;
    let outfield = mine.filter((p) => !p.isGoalkeeper);
    // The outlet stays up the pitch once the ball is past him, as long as three others defend.
    const waiting = style.outlet && phase !== 'counterPress' && outfield.length === 4
      ? outfield.find((p) => p.role === 'PIV' && !p.isHumanControlled && s.ball.x * dir < p.x * dir) : undefined;
    if (waiting) {
      outfield = outfield.filter((p) => p !== waiting);
      this.markOf.delete(waiting.id);
      this.shape.anchor('PIV', 'defend', dir, s.ball.x, s.ball.z, this.point);
      this.write(waiting.id, 'hold', this.point.x, this.point.z, false, null);
    }
    // In an organised defence the presser only engages once the ball crosses the block's line.
    const pressLineU = style.pressFrom !== undefined ? L * style.pressFrom : style.block === 'high' ? Infinity : style.block === 'mid' ? L * 0.35 : L * 0.27;
    const ballU = (carrier ? carrier.x : s.ball.x) * dir;
    const engage = phase !== 'organisedDefence' || ballU < pressLineU;
    // A side that sits back lets them have their half: nobody follows his man up there.
    const topU = phase === 'organisedDefence' && this.cfg.dropTo < 1 ? L * this.cfg.dropTo : Infinity;
    const down = (x: number): number => (x * dir > topU ? topU * dir : x);

    // Reach time to the threat: the carrier, or the ball's interception point for a pass in flight.
    const reach = new Map<PlayerId, { t: number; x: number; z: number }>();
    for (const p of outfield) {
      if (carrier) {
        const d = Math.hypot(carrier.x - p.x, carrier.z - p.z);
        reach.set(p.id, { t: d / REACH_SPEED, x: carrier.x, z: carrier.z });
      } else {
        const ic = findInterception(p, s.ball, REACH_SPEED);
        reach.set(p.id, { t: ic.time, x: ic.x, z: ic.z });
      }
    }
    const order = [...outfield].sort((a, b) => reach.get(a.id)!.t - reach.get(b.id)!.t);
    const best = order[0];
    if (!best) return;

    // Primary presser with hysteresis; the human player counts as the presser when best placed.
    let presser = best;
    const current = this.presserId !== null ? outfield.find((p) => p.id === this.presserId) : undefined;
    if (current && reach.get(current.id)!.t <= reach.get(best.id)!.t + 0.25) presser = current;
    this.presserId = presser.id;

    const assigned = new Set<PlayerId>();
    const pressers: PlayerSnapshot[] = [];
    if (!presser.isHumanControlled) pressers.push(presser);
    if (presser.isHumanControlled && this.extraPressure) {
      const helper = order.find((p) => !p.isHumanControlled);
      if (helper) pressers.push(helper);
    }
    assigned.add(presser.id);
    for (const p of pressers) {
      assigned.add(p.id);
      const r = reach.get(p.id)!;
      if (carrier && !engage) {
        // Block: wait on the pressing line, goal-side of the carrier, and let him come.
        const gx = ownGoalX - carrier.x;
        const gz = -carrier.z;
        const gl = Math.hypot(gx, gz) || 1;
        const back = Math.min(gl - 2, Math.max(2.5, ballU - pressLineU));
        const hx = carrier.x + (gx / gl) * back;
        const hz = carrier.z + (gz / gl) * back;
        this.write(p.id, 'hold', down(hx), hz, Math.hypot(hx - p.x, hz - p.z) > 4, carrier.id);
      } else if (carrier) {
        // Head for where the carrier is going, goal-side of him.
        const cx = carrier.x + carrier.vx * 0.4;
        const cz = carrier.z + carrier.vz * 0.4;
        const gx = ownGoalX - cx;
        const gz = -cz;
        const gl = Math.hypot(gx, gz) || 1;
        this.write(p.id, 'press', cx + (gx / gl) * 0.8, cz + (gz / gl) * 0.8, true, carrier.id);
      } else {
        this.write(p.id, 'chase', r.x, r.z, true, null);
      }
    }

    // Two hunters: the second one cuts the pass to their most advanced player. Right after losing
    // the ball, or all the time in their half if that is what the team is about.
    if (carrier && (phase === 'counterPress' ? style.counterPressers === 2 : phase === 'organisedDefence' && this.cfg.hunters >= 2 && ballU > 0)) {
      let outlet: PlayerSnapshot | null = null;
      for (const o of theirs) {
        if (o.isGoalkeeper || o.id === carrier.id) continue;
        if (!outlet || o.x * dir < outlet.x * dir) outlet = o;
      }
      const second = order.find((p) => !assigned.has(p.id) && !p.isHumanControlled);
      if (outlet && second) {
        assigned.add(second.id);
        this.write(second.id, 'mark', carrier.x + (outlet.x - carrier.x) * 0.45, carrier.z + (outlet.z - carrier.z) * 0.45, true, outlet.id);
      }
    }

    // Cover: goal-side of the ball, protecting the central lane.
    const cover = order.find((p) => !assigned.has(p.id) && !p.isHumanControlled);
    const bx = carrier ? carrier.x : s.ball.x;
    const bz = carrier ? carrier.z : s.ball.z;
    if (cover) {
      assigned.add(cover.id);
      const gx = ownGoalX - bx;
      const gz = -bz;
      const gl = Math.hypot(gx, gz) || 1;
      // Near the box the cover steps into the shooting lane, close enough to block.
      const d = gl < 11 ? Math.min(2.2, gl * 0.4) : Math.min(3.5, gl * 0.5);
      this.write(cover.id, 'cover', down(bx + (gx / gl) * d), bz * (gl < 11 ? 1 : 0.85) + (gz / gl) * d, true, null);
    }

    // Markers: the most dangerous opponents (nearest our goal) are picked up first, each
    // by the free defender best placed for him (from his zone or from where he stands). A
    // marker keeps his man unless someone else is clearly better placed (no flicker).
    const free = outfield.filter((p) => !assigned.has(p.id) && !p.isHumanControlled);
    const zone = new Map<PlayerId, MutablePoint>();
    for (const p of free) {
      this.shape.anchor(p.role, 'defend', dir, bx, bz, this.point);
      // Some teams wait further back, some further up; near their own goal all of them are where they have to be.
      const shift = this.cfg.zoneShift * L * clamp((this.point.x * dir + L - 4) / 8, 0, 1);
      zone.set(p.id, { x: this.point.x + shift * dir, z: this.point.z });
    }
    const goalDistance = (o: PlayerSnapshot): number => Math.hypot(ownGoalX - o.x, o.z);
    const targets = theirs.filter((o) => !o.isGoalkeeper && o.id !== poss.ownerId).sort((a, b) => goalDistance(a) - goalDistance(b));
    for (const o of targets) {
      if (free.length === 0) break;
      const gl = goalDistance(o) || 1;
      const danger = gl < 11;
      let pick: PlayerSnapshot | null = null;
      let best = Infinity;
      for (const p of free) {
        const z = zone.get(p.id)!;
        let d = Math.min(Math.hypot(o.x - z.x, o.z - z.z), Math.hypot(o.x - p.x, o.z - p.z) + 1);
        if (this.markOf.get(p.id) === o.id) d -= 1.5;
        if (d < best) {
          best = d;
          pick = p;
        }
      }
      if (!pick || best > (danger ? 12 : 9)) continue;
      free.splice(free.indexOf(pick), 1);
      this.markOf.set(pick.id, o.id);
      const z = zone.get(pick.id)!;
      // Tight, goal-side marking near the box; looser (zone-blended) further out.
      const gx = (ownGoalX - o.x) / gl;
      const gz = -o.z / gl;
      const off = danger ? 1.0 : 1.4;
      const w = danger ? 0.88 : 0.65;
      let mx = o.x + gx * off;
      let mz = o.z + gz * off;
      if (!danger) {
        // Deny the pass: a step onto the line between the man and the ball.
        if (this.cfg.denyLane > 0) {
          const lx = bx - o.x;
          const lz = bz - o.z;
          const ll = Math.hypot(lx, lz) || 1;
          const step = Math.min(1.6, ll * 0.3);
          mx += (o.x + (lx / ll) * step - mx) * this.cfg.denyLane;
          mz += (o.z + (lz / ll) * step - mz) * this.cfg.denyLane;
        }
        // Weak side: the further his man is from the ball, the more he tucks in toward it.
        if (this.cfg.weakTuck > 0) {
          const lateral = Math.abs(o.z - bz);
          if (lateral > 7) mz += Math.sign(bz - o.z) * (lateral - 7) * this.cfg.weakTuck;
        }
      }
      const away = Math.hypot(mx - pick.x, mz - pick.z);
      this.write(pick.id, 'mark', down(mx * w + z.x * (1 - w)), mz * w + z.z * (1 - w), away > (danger ? 2.5 : 4), o.id);
    }
    for (const p of free) {
      this.markOf.delete(p.id);
      const z = zone.get(p.id)!;
      this.write(p.id, 'hold', down(z.x), z.z, phase === 'recovery', null);
    }
    // The human player still needs a sensible fallback if control is handed back.
    for (const p of outfield) {
      if (!this.assignments.has(p.id) || (p.isHumanControlled && !pressers.includes(p))) {
        this.shape.anchor(p.role, 'defend', dir, bx, bz, this.point);
        this.write(p.id, 'hold', this.point.x, this.point.z, false, null);
      }
    }
  }

  private looseBall(s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection): void {
    let myBest: PlayerSnapshot | null = null;
    let myT = Infinity;
    let myPoint = { x: s.ball.x, z: s.ball.z };
    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      const ic = findInterception(p, s.ball, REACH_SPEED);
      if (ic.time < myT) {
        myT = ic.time;
        myBest = p;
        myPoint = { x: ic.x, z: ic.z };
      }
    }
    let theirT = Infinity;
    for (const o of theirs) theirT = Math.min(theirT, findInterception(o, s.ball, REACH_SPEED).time);
    const mode: ShapeMode = myT <= theirT ? 'attack' : 'defend';

    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      if (p === myBest) {
        this.write(p.id, 'chase', myPoint.x, myPoint.z, true, null);
      } else {
        this.shape.anchor(p.role, mode, dir, s.ball.x, s.ball.z, this.point);
        this.write(p.id, 'hold', this.point.x, this.point.z, false, null);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Restarts
  // ---------------------------------------------------------------------------

  private restart(s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection, time: number): void {
    const r = s.restart;
    const ours = r.side === this.side;
    const kickOff = s.phase === 'kickOff';
    // Penalties and ten-metre kicks have their own places (everybody behind the ball).
    const routine = !kickOff && s.phase !== 'penalty' && !r.tenMetre;
    if (routine && ours) this.setPieces.waiting(s, mine, dir, time);
    // Man for man only in our own half; a restart in theirs (a goal clearance too) meets the formation's block.
    if (routine && !ours && r.spotX * dir < 0) {
      this.markRestart(s, mine, theirs, dir);
      return;
    }
    const foulRestart = r.type === 'freeKick' || r.type === 'penalty';
    const exclusion = kickOff ? this.pitch.centreCircleRadius + 0.4
      : (foulRestart ? this.restartCfg.foulRestartExclusionRadius : this.restartCfg.restartExclusionRadius) + 0.6;
    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      if (p.id === r.takerId) {
        this.write(p.id, 'take', p.x, p.z, false, null);
        continue;
      }
      const job = routine ? this.setPieces.target(p.id, time) : null;
      if (job) {
        this.write(p.id, 'run', job.x, job.z, true, null);
        continue;
      }
      const mode: ShapeMode = kickOff ? 'kickOff' : ours ? 'attack' : 'defend';
      this.shape.anchor(p.role, mode, dir, r.spotX, r.spotZ, this.point);
      let x = this.point.x;
      let z = this.point.z;
      const minDistance = ours ? 1.8 : exclusion;
      const dx = x - r.spotX;
      const dz = z - r.spotZ;
      const d = Math.hypot(dx, dz);
      if (d < minDistance) {
        const nx = d > 1e-3 ? dx / d : -dir;
        const nz = d > 1e-3 ? dz / d : 0;
        x = r.spotX + nx * minDistance;
        z = r.spotZ + nz * minDistance;
      }
      if (kickOff) x = dir * Math.min(x * dir, -0.4);
      const c = this.pitch.clampToPlayable(x, z, -0.6);
      this.write(p.id, 'hold', c.x, c.z, !kickOff, null);
    }
  }

  /**
   * Defending their restart: one man each, goal-side and leaning toward the ball, the most dangerous
   * attacker first. Whoever is left (the user's player, if he is among them) guards the way from the
   * ball to the goal.
   */
  private markRestart(s: MatchSnapshot, mine: PlayerSnapshot[], theirs: PlayerSnapshot[], dir: AttackDirection): void {
    const r = s.restart;
    const goalX = -dir * this.pitch.halfLength;
    const keep = this.restartCfg.restartExclusionRadius + 0.3;
    const free = mine.filter((p) => !p.isGoalkeeper).sort((a, b) => Number(a.isHumanControlled) - Number(b.isHumanControlled));
    const men = theirs
      .filter((o) => !o.isGoalkeeper && o.id !== r.takerId)
      .sort((a, b) => Math.hypot(a.x - goalX, a.z) - Math.hypot(b.x - goalX, b.z));
    const clear = (x: number, z: number): { x: number; z: number } => {
      const d = Math.hypot(x - r.spotX, z - r.spotZ);
      const k = d < keep ? keep / Math.max(d, 0.1) : 1;
      return this.pitch.clampToPlayable(r.spotX + (x - r.spotX) * k, r.spotZ + (z - r.spotZ) * k, -0.4);
    };
    for (const man of men) {
      const seen = this.believed.get(man.id) ?? { x: man.x, z: man.z };
      seen.x += (man.x - seen.x) * this.cfg.restartRead;
      seen.z += (man.z - seen.z) * this.cfg.restartRead;
      this.believed.set(man.id, seen);
      const o = { id: man.id, x: seen.x, z: seen.z };
      const able = free.filter((p) => !p.isHumanControlled);
      if (able.length === 0 || (men.length > 3 && free.length === 1)) break;
      let pick = able[0]!;
      let cost = Infinity;
      for (const p of able) {
        const c = Math.hypot(p.x - o.x, p.z - o.z) - (this.markOf.get(p.id) === o.id ? 2 : 0);
        if (c < cost) {
          cost = c;
          pick = p;
        }
      }
      free.splice(free.indexOf(pick), 1);
      this.markOf.set(pick.id, o.id);
      const gx = goalX - o.x;
      const gz = -o.z;
      const g = Math.hypot(gx, gz) || 1;
      const bx = r.spotX - o.x;
      const bz = r.spotZ - o.z;
      const b = Math.hypot(bx, bz) || 1;
      // Close and goal-side near goal; further out he keeps a gap, ready for the ball over the top.
      const gap = g < 9 ? 1.1 : 2.3;
      const c = clear(o.x + (gx / g) * gap + (bx / b) * 0.2, o.z + (gz / g) * gap + (bz / b) * 0.2);
      this.write(pick.id, 'mark', c.x, c.z, Math.hypot(c.x - pick.x, c.z - pick.z) > 1.5, o.id);
    }
    free.forEach((p, i) => {
      const gx = goalX - r.spotX;
      const gz = -r.spotZ;
      const g = Math.hypot(gx, gz) || 1;
      const c = clear(r.spotX + (gx / g) * (keep + 0.2 + i * 2.5), r.spotZ + (gz / g) * (keep + 0.2 + i * 2.5));
      this.write(p.id, 'cover', c.x, c.z, true, null);
    });
  }

  private write(id: PlayerId, kind: AssignmentKind, x: number, z: number, urgent: boolean, targetId: PlayerId | null): void {
    let a = this.assignments.get(id);
    if (!a) {
      a = { kind, x, z, urgent, targetId };
      this.assignments.set(id, a);
      return;
    }
    a.kind = kind;
    a.x = x;
    a.z = z;
    a.urgent = urgent;
    a.targetId = targetId;
  }
}
