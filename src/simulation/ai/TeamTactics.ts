import { GameplayConfig } from '../../config/GameplayConfig';
import type { IRandom } from '../../domain/math/SeededRandom';
import { clamp } from '../../domain/math/Vec';
import type { MatchPhase, MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import { otherSide, type AttackDirection, type PlayerId, type TeamSide } from '../../domain/models/Types';
import { findInterception, nearestOpponentDistance, passLaneRisk } from '../physics/SpatialQueries';
import type { FormationSystem, MutablePoint, ShapeMode } from './FormationSystem';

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
  assignment(playerId: PlayerId): TacticalAssignment;
}

interface MutableAssignment {
  kind: AssignmentKind;
  x: number;
  z: number;
  urgent: boolean;
  targetId: PlayerId | null;
}

type AiTuning = typeof GameplayConfig.ai;

/** Nominal sprint speed used for team-level reach estimates (attributes refine individual play). */
const REACH_SPEED = 6.6;
const SUPPORT_DIRECTIONS = 8;

/**
 * Team-level decisions, refreshed at 10 Hz: shape, primary presser, cover, marking,
 * support positions and forward runs. Individual controllers decide *how* to carry out
 * their assignment; this class only decides *what* each player is for.
 *
 * Stability comes from hysteresis on the presser and on support spots, so roles do not
 * flicker between players every update.
 */
export class TeamTactics implements ITacticalBoard {
  private readonly assignments = new Map<PlayerId, MutableAssignment>();
  private readonly supportSpots = new Map<PlayerId, MutablePoint>();
  private readonly idle: MutableAssignment = { kind: 'hold', x: 0, z: 0, urgent: false, targetId: null };
  private readonly point: MutablePoint = { x: 0, z: 0 };
  private nextUpdate = 0;
  private presserId: PlayerId | null = null;
  private runnerId: PlayerId | null = null;
  private runUntil = 0;
  private nextRunAt = 0;
  private runRequested = false;
  private extraPressure = false;
  private keeperRush = false;
  private lastPossessionSide: TeamSide | null = null;
  private lastPhase: MatchPhase | null = null;

  constructor(
    readonly side: TeamSide,
    private readonly shape: FormationSystem,
    private readonly pitch: PitchGeometry,
    private readonly rng: IRandom,
    private readonly cfg: AiTuning = GameplayConfig.ai,
    private readonly restartCfg = GameplayConfig.match,
  ) {}

  assignment(playerId: PlayerId): TacticalAssignment {
    return this.assignments.get(playerId) ?? this.idle;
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
    this.nextUpdate = 0;
    this.presserId = null;
    this.runnerId = null;
    this.runUntil = 0;
    this.nextRunAt = 0;
    this.runRequested = false;
    this.extraPressure = false;
    this.keeperRush = false;
    this.lastPossessionSide = null;
    this.lastPhase = null;
  }

  update(snapshot: MatchSnapshot, time: number): void {
    const possessionSide = snapshot.possession.teamInPossession;
    const transition = possessionSide !== this.lastPossessionSide || snapshot.phase !== this.lastPhase;
    if (!transition && time < this.nextUpdate && !this.runRequested) return;
    this.nextUpdate = time + this.cfg.tacticsInterval;
    this.lastPossessionSide = possessionSide;
    this.lastPhase = snapshot.phase;
    // A requested run survives the transition from our pass to our teammate's control.
    if (transition && !(this.runnerId !== null && time < this.runUntil && possessionSide === this.side)) this.runnerId = null;

    const dir = snapshot.attackDirection[this.side];
    const mine = snapshot.players.filter((p) => p.side === this.side);
    const theirs = snapshot.players.filter((p) => p.side !== this.side);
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
        this.restart(snapshot, mine, dir);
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

    this.updateRunner(mine, theirs, dir, carrier, time);

    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      if (p.id === carrierId) {
        this.write(p.id, 'carry', p.x, p.z, false, null);
      } else if (p.id === receiverId) {
        const meet = findInterception(p, s.ball, REACH_SPEED);
        this.write(p.id, 'receive', meet.x, meet.z, true, null);
      } else if (p.id === this.runnerId && time < this.runUntil) {
        const lineU = this.defensiveLineU(theirs, dir);
        const u = clamp(Math.max(p.x * dir + 5, lineU + 2.5), -L + 3, L - 2.2);
        const v = clamp(p.z * dir * 0.75, -this.pitch.halfWidth + 1.2, this.pitch.halfWidth - 1.2);
        this.write(p.id, 'run', u * dir, v * dir, true, null);
      } else {
        this.shape.anchor(p.role, 'attack', dir, s.ball.x, s.ball.z, this.point);
        const spot = this.supportSpot(p, this.point.x, this.point.z, fromX, fromZ, mine, theirs, dir, carrierId);
        this.write(p.id, 'support', spot.x, spot.z, false, null);
      }
    }
  }

  private updateRunner(
    mine: PlayerSnapshot[],
    theirs: PlayerSnapshot[],
    dir: AttackDirection,
    carrier: PlayerSnapshot | undefined,
    time: number,
  ): void {
    if (this.runnerId !== null && time < this.runUntil) return;
    this.runnerId = null;
    const requested = this.runRequested;
    this.runRequested = false;
    if (!carrier || (!requested && time < this.nextRunAt)) return;
    if (!requested && carrier.x * dir < -this.pitch.halfLength * 0.55) return;

    // The most advanced attacker with room ahead makes the run.
    const lineU = this.defensiveLineU(theirs, dir);
    let best: PlayerSnapshot | null = null;
    let bestScore = -Infinity;
    for (const p of mine) {
      if (p.isGoalkeeper || p.id === carrier.id || p.role === 'FIX') continue;
      const u = p.x * dir;
      const space = nearestOpponentDistance(theirs, p.x + dir * 4, p.z, otherSide(this.side));
      const score = u * 0.15 + Math.min(space, 5) * 0.4 - Math.abs(u - lineU) * 0.05;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    if (!best) return;
    this.runnerId = best.id;
    this.runUntil = time + 2.2;
    this.nextRunAt = time + 3.5 + this.rng.next() * 2.5;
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
  ): MutablePoint {
    const radius = this.cfg.supportSampleRadius;
    const from = { x: fromX, z: fromZ };
    const opponentSide = otherSide(this.side);
    const score = (x: number, z: number): number => {
      const open = clamp(nearestOpponentDistance(theirs, x, z, opponentSide) / 5, 0, 1);
      const lane = passLaneRisk(from, { x, z }, 11, theirs, false);
      const d = Math.hypot(x - fromX, z - fromZ);
      const passDistance = 1 - clamp(Math.abs(d - 8) / 8, 0, 1);
      let crowd = 0;
      for (const m of mine) {
        if (m.id === p.id || m.id === carrierId || m.isGoalkeeper) continue;
        const md = Math.hypot(m.x - x, m.z - z);
        if (md < 4) crowd += (4 - md) / 4;
      }
      const pull = Math.hypot(x - anchorX, z - anchorZ) / radius;
      const progress = clamp(((x - fromX) * dir) / 10, -1, 1);
      return open - 1.3 * lane + 0.6 * passDistance - 0.8 * crowd - 0.35 * pull + 0.3 * progress;
    };

    let bestX = anchorX;
    let bestZ = anchorZ;
    let best = score(anchorX, anchorZ);
    for (let i = 0; i < SUPPORT_DIRECTIONS; i++) {
      const a = (i / SUPPORT_DIRECTIONS) * Math.PI * 2;
      const c = this.pitch.clampToPlayable(anchorX + Math.cos(a) * radius, anchorZ + Math.sin(a) * radius, -1.0);
      const sc = score(c.x, c.z);
      if (sc > best) {
        best = sc;
        bestX = c.x;
        bestZ = c.z;
      }
    }
    let spot = this.supportSpots.get(p.id);
    if (!spot) {
      spot = { x: bestX, z: bestZ };
      this.supportSpots.set(p.id, spot);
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
    const outfield = mine.filter((p) => !p.isGoalkeeper);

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
      if (carrier) {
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
      this.write(cover.id, 'cover', bx + (gx / gl) * d, bz * (gl < 11 ? 1 : 0.85) + (gz / gl) * d, true, null);
    }

    // Markers: greedy nearest assignment against dangerous opponents, blended with zone.
    const targets = theirs.filter((o) => !o.isGoalkeeper && o.id !== poss.ownerId);
    for (const p of outfield) {
      if (assigned.has(p.id) || p.isHumanControlled) continue;
      this.shape.anchor(p.role, 'defend', dir, bx, bz, this.point);
      let mark: PlayerSnapshot | null = null;
      let md = Infinity;
      for (const o of targets) {
        const d = Math.hypot(o.x - this.point.x, o.z - this.point.z);
        if (d < md) {
          md = d;
          mark = o;
        }
      }
      if (mark && md < 9) {
        targets.splice(targets.indexOf(mark), 1);
        const gx = ownGoalX - mark.x;
        const gz = -mark.z;
        const gl = Math.hypot(gx, gz) || 1;
        // Tight, goal-side marking near the box; looser (zone-blended) further out.
        const danger = gl < 11;
        const off = danger ? 1.0 : 1.4;
        const w = danger ? 0.88 : 0.65;
        const mx = mark.x + (gx / gl) * off;
        const mz = mark.z + (gz / gl) * off;
        this.write(p.id, 'mark', mx * w + this.point.x * (1 - w), mz * w + this.point.z * (1 - w), md > (danger ? 2.5 : 4), mark.id);
      } else {
        this.write(p.id, 'hold', this.point.x, this.point.z, false, null);
      }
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

  private restart(s: MatchSnapshot, mine: PlayerSnapshot[], dir: AttackDirection): void {
    const r = s.restart;
    const ours = r.side === this.side;
    const kickOff = s.phase === 'kickOff';
    const exclusion = kickOff ? this.pitch.centreCircleRadius + 0.4 : this.restartCfg.restartExclusionRadius + 0.6;
    for (const p of mine) {
      if (p.isGoalkeeper) continue;
      if (p.id === r.takerId) {
        this.write(p.id, 'take', p.x, p.z, false, null);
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
