import { GameplayConfig } from '../config/GameplayConfig';
import type { Match } from '../domain/entities/Match';
import type { Player } from '../domain/entities/Player';
import type { RestartType } from '../domain/models/MatchSnapshot';
import { clamp, headingOf } from '../domain/math/Vec';
import { otherSide, type AttackDirection, type PlayerId, type TeamSide } from '../domain/models/Types';
import { PenaltyTuning } from './Penalty';
import type { FormationSystem } from './ai/FormationSystem';
import type { SimulationWorld } from './SimulationWorld';

type MatchTuning = typeof GameplayConfig.match;

/**
 * Dead-ball restarts: kick-off positioning and set pieces. A set piece waits briefly,
 * places the ball, brings the taker to it and hands them
 * the dead ball. The restart is complete when the taker's kick is struck.
 */
export class RestartSystem {
  private _takerId: PlayerId | null = null;
  private _ready = false;
  private placed = false;
  /** When the ball was put down (time in the phase). */
  private readyAt = 0;
  private readonly point = { x: 0, z: 0 };

  constructor(
    private readonly world: SimulationWorld,
    private readonly match: Match,
    private readonly shapes: Readonly<Record<TeamSide, FormationSystem>>,
    private readonly cfg: MatchTuning = GameplayConfig.match,
  ) {}

  get takerId(): PlayerId | null {
    return this._takerId;
  }

  get ready(): boolean {
    return this._ready;
  }

  /** Seconds left to take it. Null without a clock: kick-offs, free kicks and penalties, or the ball is not down yet. */
  get left(): number | null {
    const type = this.match.restart?.type;
    if (!this._ready || (type !== 'kickIn' && type !== 'corner' && type !== 'goalClearance')) return null;
    return Math.max(0, this.cfg.setPieceLimit - (this.match.timeInPhase - this.readyAt));
  }

  /** Lines both teams up in their own halves and gives the ball to the kicking side's pivot. */
  setupKickOff(side: TeamSide): void {
    const { world } = this;
    const L = world.pitch.halfLength;
    const W = world.pitch.halfWidth;
    for (const team of [world.home, world.away]) {
      const dir = team.attackDirection;
      for (const p of team.getPlayers()) {
        if (p.sentOff) continue;
        this.shapes[team.side].anchor(p.identity.role, 'kickOff', dir, 0, 0, this.point);
        let x = this.point.x;
        let z = this.point.z;
        if (team.side !== side) {
          // The defending side stays outside the centre circle.
          const d = Math.hypot(x, z);
          const min = world.pitch.centreCircleRadius + 0.5;
          if (d < min) {
            x = d > 1e-3 ? (x / d) * min : -dir * min;
            z = d > 1e-3 ? (z / d) * min : 0;
          }
        }
        x = clamp(x, -L + 0.5, L - 0.5);
        z = clamp(z, -W + 0.5, W - 0.5);
        p.placeAt(x, z, dir === 1 ? 0 : Math.PI);
      }
    }
    world.possession.reset();
    world.ball.placeAt(0, 0);
    const taker = this.chooseKickOffTaker(side);
    const dir = world.attackDirection(side);
    taker.placeAt(-dir * 0.45, 0, dir === 1 ? 0 : Math.PI);
    world.possession.setDeadBall(taker.id, side);
    this._takerId = taker.id;
    this._ready = true;
    this.placed = true;
  }

  /** Starts a short delay before the ball and taker are placed. */
  beginSetPiece(): void {
    this._takerId = null;
    this._ready = false;
    this.placed = false;
  }

  /** Places the dead ball and the taker once the out-of-play pause has elapsed (or `now`). */
  update(now = false): void {
    const match = this.match;
    const restart = match.restart;
    if (!restart || restart.type === 'kickOff' || this.placed) return;
    if (!now && match.timeInPhase < this.cfg.outOfPlayDelay) return;

    const { world } = this;
    const pitch = world.pitch;
    const taker = this.chooseSetPieceTaker(restart.side, restart.type, restart.spotX, restart.spotZ);
    let bx = restart.spotX;
    let bz = restart.spotZ;
    let tx: number;
    let tz: number;
    let face: number;
    const dir = world.attackDirection(restart.side);
    if (restart.type === 'kickIn') {
      const sz = Math.sign(bz) || 1;
      bz = sz * (pitch.halfWidth - 0.05);
      tx = bx - dir * 0.15;
      tz = bz + sz * 0.45;
      face = headingOf(dir * 0.6, -sz);
    } else if (restart.type === 'corner') {
      const sx = Math.sign(bx) || 1;
      const sz = Math.sign(bz) || 1;
      bx = sx * (pitch.halfLength - 0.15);
      bz = sz * (pitch.halfWidth - 0.15);
      tx = bx + sx * 0.35;
      tz = bz + sz * 0.35;
      face = headingOf(-sx * 0.6, -sz);
    } else if (restart.type === 'freeKick' || restart.type === 'penalty') {
      const gx = dir * pitch.halfLength - bx;
      const gz = -bz;
      const distance = Math.hypot(gx, gz) || 1;
      const back = restart.type === 'penalty' ? PenaltyTuning.runUp : 0.5;
      tx = bx - back * gx / distance;
      tz = bz - back * gz / distance;
      face = headingOf(gx, gz);
      if (restart.type === 'penalty') world.team(otherSide(restart.side)).getGoalkeeper()?.placeAt(dir * pitch.halfLength, 0, face + Math.PI);
      else if (restart.tenMetre) world.team(otherSide(restart.side)).getGoalkeeper()?.placeAt(dir * pitch.halfLength, clamp(bz * 0.3, -1, 1), face + Math.PI);
    } else {
      // Goal clearance: the keeper restarts from the edge of the goal area.
      tx = bx - dir * 0.45;
      tz = bz;
      face = dir === 1 ? 0 : Math.PI;
    }
    world.ball.placeAt(bx, bz);
    taker.placeAt(tx, tz, face);
    world.possession.setDeadBall(taker.id, restart.side);
    this._takerId = taker.id;
    this._ready = true;
    this.readyAt = match.timeInPhase;
    this.placed = true;
    if (restart.type === 'penalty' || restart.tenMetre) this.enforceExclusion();
  }

  /** Keeps the defending side away from the ball (and both sides in their halves at kick-off). */
  enforceExclusion(): void {
    const restart = this.match.restart;
    if (!restart || !this.placed) return;
    const { world } = this;
    const kickOff = restart.type === 'kickOff';
    if (restart.type === 'penalty' || restart.tenMetre) {
      this.placePenaltyPlayers(restart.side, world.attackDirection(restart.side), restart.spotX);
      return;
    }
    const freeKick = restart.type === 'freeKick';
    const radius = kickOff ? world.pitch.centreCircleRadius : freeKick ? this.cfg.foulRestartExclusionRadius : this.cfg.restartExclusionRadius;
    const bx = world.ball.position.x;
    const bz = world.ball.position.z;
    for (const p of world.players) {
      if (p.id === this._takerId || p.sentOff) continue;
      if (kickOff) {
        const dir = world.attackDirection(p.side);
        const u = p.position.x * dir;
        if (u > -0.2) p.displace(dir * (-0.2 - u), 0);
      }
      if (p.side === restart.side) continue;
      const dx = p.position.x - bx;
      const dz = p.position.z - bz;
      const d = Math.hypot(dx, dz);
      if (d < radius) {
        const nx = d > 1e-3 ? dx / d : 1;
        const nz = d > 1e-3 ? dz / d : 0;
        if (freeKick) {
          const pitch = world.pitch;
          let point = pitch.clampToPlayable(bx + nx * radius, bz + nz * radius, -0.05);
          if (Math.hypot(point.x - bx, point.z - bz) < radius - 0.01) {
            point = { x: bx + (bx > 0 ? -radius : radius), z: clamp(bz, -pitch.halfWidth + 0.05, pitch.halfWidth - 0.05) };
          }
          p.displace(point.x - p.position.x, point.z - p.position.z);
        } else {
          // Straight back, but never through the boards: there he steps aside along the line instead.
          const mx = world.pitch.boardsHalfLength - 0.4;
          const mz = world.pitch.boardsHalfWidth - 0.4;
          let x = bx + nx * radius;
          const z = clamp(bz + nz * radius, -mz, mz);
          if (z !== bz + nz * radius) x = bx + (nx >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, radius ** 2 - (z - bz) ** 2));
          if (Math.abs(x) > mx) x = bx - (x - bx);
          p.displace(x - p.position.x, z - p.position.z);
        }
      }
    }
  }

  private placePenaltyPlayers(side: TeamSide, dir: AttackDirection, spotX: number): void {
    const { world } = this;
    const pitch = world.pitch;
    const radius = this.cfg.foulRestartExclusionRadius;
    for (const p of world.players) {
      if (p.id === this._takerId || p.sentOff) continue;
      if (p.isGoalkeeper && p.side !== side) {
        const z = clamp(p.position.z, -pitch.goalHalfWidth + 0.25, pitch.goalHalfWidth - 0.25);
        p.displace(dir * pitch.halfLength - p.position.x, z - p.position.z);
        continue;
      }
      const z = clamp(p.position.z, -pitch.halfWidth + 0.1, pitch.halfWidth - 0.1);
      // Everyone except the defending keeper and taker stays behind the ball, clear of the area.
      const behind = Math.max(0.5, Math.sqrt(Math.max(0, radius ** 2 - z * z)));
      const u = clamp(p.position.x * dir, -pitch.halfLength + 0.1, spotX * dir - behind);
      p.displace(u * dir - p.position.x, z - p.position.z);
    }
  }

  /** The restart kick was struck: play is live. */
  complete(): void {
    this._takerId = null;
    this._ready = false;
    this.placed = false;
  }

  reset(): void {
    this.complete();
  }

  private chooseKickOffTaker(side: TeamSide): Player {
    const team = this.world.team(side);
    const on = team.getPlayers().filter((p) => !p.sentOff);
    return on.find((p) => p.identity.role === 'PIV') ?? on.find((p) => !p.isGoalkeeper) ?? on[0]!;
  }

  private chooseSetPieceTaker(side: TeamSide, type: Exclude<RestartType, 'kickOff'>, x: number, z: number): Player {
    const team = this.world.team(side);
    if (type === 'goalClearance') return team.getGoalkeeper() ?? team.getPlayers()[0]!;
    let best: Player | null = null;
    let bestD = Infinity;
    for (const p of team.getOutfieldPlayers()) {
      if (p.sentOff) continue;
      const d = Math.hypot(p.position.x - x, p.position.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best ?? team.getPlayers()[0]!;
  }
}
