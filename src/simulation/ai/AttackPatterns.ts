import { GameplayConfig } from '../../config/GameplayConfig';
import { clamp } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PassStyle } from '../../domain/models/PlayerCommand';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import { otherSide, type AttackDirection, type PlayerId, type TacticalPhase, type TeamSide } from '../../domain/models/Types';
import { arrivalTime, nearestOpponentDistance, passLaneRisk } from '../physics/SpatialQueries';
import type { SpaceControl } from './SpaceControl';

export interface PatternPass {
  readonly receiverId: PlayerId;
  readonly style: PassStyle;
}

interface PatternRun {
  readonly playerId: PlayerId;
  readonly x: number;
  readonly z: number;
}

type PatternKind = 'twoOnOne' | 'pivotLayoff' | 'farPost' | 'overlap' | 'thirdMan' | 'switchPlay';

interface Pattern {
  readonly kind: PatternKind;
  readonly passerId: PlayerId;
  readonly first: PatternPass;
  readonly followUp?: PatternPass;
  readonly run?: PatternRun;
}

interface ActivePattern {
  readonly pattern: Pattern;
  readonly expiresAt: number;
  followUp: boolean;
}

const RUN_SPEED = 6.6;
const MAX_LANE_RISK = 0.56;

/** Keeps a short attacking combination together through its passes and off-ball runs. */
export class AttackPatterns {
  private active: ActivePattern | null = null;
  private nextStartAt = 0;
  private passerId: PlayerId | null = null;
  private pass: PatternPass | null = null;

  constructor(
    private readonly side: TeamSide,
    private readonly pitch: PitchGeometry,
    private readonly space: SpaceControl,
    /** Seconds between two combinations. */
    private readonly every: number = GameplayConfig.ai.comboEvery,
  ) {}

  reset(): void {
    this.active = null;
    this.nextStartAt = 0;
    this.passerId = null;
    this.pass = null;
  }

  get kind(): PatternKind | null {
    return this.active?.pattern.kind ?? null;
  }

  passFor(id: PlayerId): PatternPass | null {
    return this.passerId === id ? this.pass : null;
  }

  runFor(id: PlayerId): PatternRun | null {
    const run = this.active?.pattern.run;
    return run?.playerId === id ? run : null;
  }

  update(
    s: MatchSnapshot,
    phase: TacticalPhase,
    teammates: readonly PlayerSnapshot[],
    opponents: readonly PlayerSnapshot[],
    time: number,
  ): void {
    this.passerId = null;
    this.pass = null;
    const possession = s.possession;
    if (s.phase !== 'inPlay' || possession.teamInPossession !== this.side ||
      phase === 'counterAttack' || (possession.state !== 'controlled' && possession.state !== 'pass')) {
      this.active = null;
      return;
    }

    const owner = possession.ownerId === null ? undefined : s.players[possession.ownerId];
    if (this.active && time >= this.active.expiresAt) this.active = null;
    if (!this.active && owner && !owner.isGoalkeeper && time >= this.nextStartAt) {
      const plan = this.choose(owner, teammates, opponents, s.attackDirection[this.side], phase);
      if (plan) {
        this.active = { pattern: plan, expiresAt: time + (plan.followUp ? 3.8 : 2.2), followUp: false };
        this.nextStartAt = time + this.every;
      }
    }

    const active = this.active;
    if (!active) return;
    const plan = active.pattern;
    if (!active.followUp && owner?.id === plan.first.receiverId && plan.followUp) active.followUp = true;
    const passerId = active.followUp ? plan.first.receiverId : plan.passerId;
    const pass = active.followUp ? plan.followUp! : plan.first;
    if (possession.state === 'pass' && possession.lastTouchId === passerId &&
      possession.intendedReceiverId === pass.receiverId) return;
    if (owner?.id !== passerId) {
      this.active = null;
      return;
    }

    // Give an overlap or far-post run time to develop before the carrier is offered the ball.
    const receiver = s.players[pass.receiverId];
    if (!receiver || (plan.run?.playerId === receiver.id &&
      Math.hypot(receiver.x - plan.run.x, receiver.z - plan.run.z) > 2.5)) return;
    this.passerId = passerId;
    this.pass = pass;
  }

  private choose(
    carrier: PlayerSnapshot,
    teammates: readonly PlayerSnapshot[],
    opponents: readonly PlayerSnapshot[],
    dir: AttackDirection,
    phase: TacticalPhase,
  ): Pattern | null {
    const L = this.pitch.halfLength;
    const W = this.pitch.halfWidth;
    const u = carrier.x * dir;
    const wide = Math.abs(carrier.z) > W * 0.45;
    const flank = Math.sign(carrier.z);
    const mates = teammates.filter((p) => !p.isGoalkeeper && p.id !== carrier.id);
    const defenders = opponents.filter((p) => !p.isGoalkeeper);
    const pressure = nearestOpponentDistance(defenders, carrier.x, carrier.z, otherSide(this.side));

    if (wide && phase === 'finalThird' && u > L - 7) {
      const finish = { x: dir * (L - 2.7), z: -flank * 1.6 };
      const winger = mates.find((p) => (p.role === 'ALA_L' || p.role === 'ALA_R') &&
        p.z * flank < -W * 0.1 && !p.isHumanControlled && this.canRun(p, finish.x, finish.z, 1.35));
      if (winger && this.safe(carrier, finish, opponents)) {
        return this.plan('farPost', carrier, winger, 'ground', { playerId: winger.id, ...finish });
      }
    }

    if (wide && pressure < 3.8) {
      const outlet = mates.find((p) => p.z * flank < -W * 0.4 && Math.abs((p.x - carrier.x) * dir) < 8 &&
        this.space.control(this.side, p.x, p.z) > 0.64);
      // Along the ground only. Measured over 24 CPU matches, lofted switches were won by the
      // defence four times in five (the lob hangs, is hard to control, and they reach it);
      // ground switches arrived 83% of the time.
      if (outlet && this.safe(carrier, outlet, opponents)) return this.plan('switchPlay', carrier, outlet);
    }

    if (phase === 'buildUp' || u > L - 3.5) return null;
    if (wide && u < L - 6) {
      const outside = { x: dir * (u + 4.5), z: flank * Math.min(W - 1, Math.abs(carrier.z) + 2.1) };
      const runner = mates.find((p) => !p.isHumanControlled && p.role !== 'FIX' &&
        (p.x - carrier.x) * dir < -0.5 && p.z * flank > W * 0.2 &&
        this.canRun(p, outside.x, outside.z, 1.35));
      if (runner && Math.abs(outside.z - carrier.z) > 1 && this.safe(carrier, outside, opponents)) {
        return this.plan('overlap', carrier, runner, 'ground', { playerId: runner.id, ...outside });
      }
    }

    const pivot = mates.find((p) => p.role === 'PIV' && Math.abs(p.z) < W * 0.45 &&
      (p.x - carrier.x) * dir > 3 && (p.x - carrier.x) * dir < 9 && this.safe(carrier, p, opponents));
    if (pivot && !wide && u < L - 8) {
      const run = { playerId: carrier.id, x: pivot.x - dir * 1.6, z: clamp(carrier.z + (carrier.z <= pivot.z ? -2.5 : 2.5), -W + 1, W - 1) };
      if (this.canRun(carrier, run.x, run.z, 1.4) && this.safe(pivot, run, opponents)) {
        return {
          ...this.plan('pivotLayoff', carrier, pivot, 'ground', run),
          followUp: { receiverId: carrier.id, style: 'ground' },
        };
      }
    }

    for (const runner of mates) {
      if (runner.isHumanControlled || (runner.x - carrier.x) * dir < 2 || (runner.x - carrier.x) * dir > 8 ||
        Math.abs(runner.z - carrier.z) < 2.5) continue;
      const intoSpace = { x: runner.x + dir * 1.6, z: runner.z };
      if (Math.abs(intoSpace.x) > L - 1.4 || !this.canRun(runner, intoSpace.x, intoSpace.z, 0.65)) continue;
      const run = { playerId: runner.id, ...intoSpace };
      if (!this.safe(carrier, runner, opponents)) {
        const link = mates.find((p) => p.id !== runner.id && Math.hypot(p.x - carrier.x, p.z - carrier.z) < 7 &&
          this.safe(carrier, p, opponents) && this.safe(p, intoSpace, opponents));
        if (link) {
          return {
            ...this.plan('thirdMan', carrier, link, 'ground', run),
            followUp: { receiverId: runner.id, style: 'ground' },
          };
        }
      } else {
        const ahead = defenders.filter((p) => {
          const dx = (p.x - carrier.x) * dir;
          return dx > 0 && dx < 7 && Math.abs(p.z - carrier.z) < 4;
        });
        if (ahead.length === 1 && this.safe(carrier, intoSpace, opponents)) return this.plan('twoOnOne', carrier, runner, 'ground', run);
      }
    }
    return null;
  }

  private canRun(p: PlayerSnapshot, x: number, z: number, seconds: number): boolean {
    return this.space.control(this.side, x, z) > 0.47 && arrivalTime(p, x, z, RUN_SPEED) < seconds;
  }

  /** A ground pass between 2 and 16 m whose lane the opponents are unlikely to cut. */
  private safe(from: PlayerSnapshot, to: { x: number; z: number }, opponents: readonly PlayerSnapshot[]): boolean {
    const distance = Math.hypot(to.x - from.x, to.z - from.z);
    return distance >= 2 && distance <= 16 && passLaneRisk(from, to, 11, opponents, false) < MAX_LANE_RISK;
  }

  private plan(kind: PatternKind, passer: PlayerSnapshot, receiver: PlayerSnapshot, style: PassStyle = 'ground', run?: PatternRun): Pattern {
    return { kind, passerId: passer.id, first: { receiverId: receiver.id, style }, ...(run ? { run } : {}) };
  }
}
