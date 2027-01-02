import { passSynergy, traitOf } from '../../domain/rules/PlayStyleTraits';
import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec2, Vec3, clamp, type ReadonlyVec2 } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PassStyle } from '../../domain/models/PlayerCommand';
import type { AerialKind, AttackDirection, PlayerId } from '../../domain/models/Types';
import { firstTimeErrorFactor } from '../../domain/rules/FirstTime';
import { usesWeakFoot, weakFootPenalty } from '../../domain/rules/Footedness';
import { findInterception, nearestOpponentDistance, passLaneRisk } from '../physics/SpatialQueries';
import { groundSpeedForDistance, solveLofted } from '../physics/TrajectorySolver';
import type { SimulationWorld } from '../SimulationWorld';

export interface PassPlan {
  readonly receiverId: PlayerId | null;
  readonly targetX: number;
  readonly targetZ: number;
  readonly utility: number;
  readonly risk: number;
}

type Shared = typeof GameplayConfig.passing;
export type PassingTuning = Omit<Shared, 'weights' | 'idealDistance'> & { readonly idealDistance: number; readonly weights: { readonly [K in keyof Shared['weights']]: number } };

/** Least forward share of the direction a through ball leads its receiver in (0.7 = 45 degrees). */
const THROUGH_FORWARD = 0.7;

export interface PassQuery {
  readonly snapshot: MatchSnapshot;
  readonly passer: PlayerSnapshot;
  /** User directional intent (pitch space, unit) or null for AI/assisted. */
  readonly aim: ReadonlyVec2 | null;
  readonly style: PassStyle;
  readonly attackDirection: AttackDirection;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** Only consider this teammate (the receiver the user saw highlighted). */
  readonly onlyId?: PlayerId;
  /** Keep this teammate unless another is clearly better (stops the highlight flickering). */
  readonly preferId?: PlayerId | null;
}

/**
 * Scores every teammate with a normalised utility rather than picking the nearest:
 *   alignment + availability + progression + open space − interception risk − pressure.
 * Pure function of the snapshot, so it is unit-tested directly and reused by the AI.
 */
export const evaluatePassOptions = (q: PassQuery, cfg: PassingTuning = GameplayConfig.passing): PassPlan | null => {
  const { snapshot, passer, aim, style } = q;
  const w = cfg.weights;
  const a2 = cfg.aimedWeights;
  const opponents = snapshot.players.filter((p) => p.side !== passer.side && !p.sentOff);
  const facingX = Math.cos(passer.facing);
  const facingZ = Math.sin(passer.facing);
  let best: PassPlan | null = null;

  for (const mate of snapshot.players) {
    if (mate.side !== passer.side || mate.id === passer.id || mate.sentOff) continue;
    if (q.onlyId !== undefined && mate.id !== q.onlyId) continue;
    const dist = Math.hypot(mate.x - passer.x, mate.z - passer.z);
    if (q.onlyId === undefined && (dist < 2 || dist > cfg.maxDistance)) continue;

    // Predict where the receiver will be when the ball arrives.
    const flight = dist / clamp(dist * 0.9 + 5, 8, 18);
    let tx = mate.x + mate.vx * flight * 0.8;
    let tz = mate.z + mate.vz * flight * 0.8;
    if (style === 'through' || style === 'loftedThrough') {
      const ms = Math.hypot(mate.vx, mate.vz);
      let lx: number = q.attackDirection;
      let lz = 0;
      if (ms > 1.5 && mate.vx * q.attackDirection > -0.5) {
        // Along his run, but always into the space ahead: a man drifting across is sent forward.
        const ahead = Math.max((mate.vx / ms) * q.attackDirection, THROUGH_FORWARD);
        lx = ahead * q.attackDirection;
        lz = Math.sign(mate.vz) * Math.sqrt(1 - ahead * ahead);
      }
      tx += lx * cfg.throughLeadDistance;
      tz += lz * cfg.throughLeadDistance;
    }
    tx = clamp(tx, -q.halfLength + 0.6, q.halfLength - 0.6);
    tz = clamp(tz, -q.halfWidth + 0.6, q.halfWidth - 0.6);

    const dx = tx - passer.x;
    const dz = tz - passer.z;
    const td = Math.hypot(dx, dz) || 1;
    const ux = dx / td;
    const uz = dz / td;

    const through = style === 'through' || style === 'loftedThrough';
    const lofted = style === 'lofted' || style === 'loftedThrough';
    const risk = passLaneRisk(passer, { x: tx, z: tz }, lofted ? 12 : 11, opponents, lofted);
    const progression = clamp(((tx - passer.x) * q.attackDirection) / 15, -1, 1);
    const openSpace = clamp(nearestOpponentDistance(opponents, tx, tz, opponents[0]?.side ?? 'away') / 5, 0, 1);
    const pressure = 1 - clamp(nearestOpponentDistance(opponents, mate.x, mate.z, opponents[0]?.side ?? 'away') / 3, 0, 1);
    const distanceScore = 1 - clamp(Math.abs(td - cfg.idealDistance) / 15, 0, 1);
    const availability = mate.isGoalkeeper ? 0.2 : mate.action === 'none' ? 1 : 0.4;

    let utility: number;
    if (aim) {
      // The user's direction decides (FIFA-style assisted passing): the teammate nearest
      // the arrow wins, with an open lane and a sensible distance as tie-breakers. A
      // short pass always finds someone; a through ball may go into space instead.
      // Pointed at where he is, as the user sees him, or at where he will be: both mean him.
      const a = Math.max(aim.x * ux + aim.z * uz, (aim.x * (mate.x - passer.x) + aim.z * (mate.z - passer.z)) / dist);
      if (through && a < 0.3 && q.onlyId === undefined) continue;
      const alignment = clamp((a + 0.25) / 1.25, 0, 1) ** 2;
      const behind = a < -0.25 ? 2.5 : 0;
      // The keeper only when he is clearly the one meant.
      const keeper = mate.isGoalkeeper ? (a < 0.97 ? 1.5 : 0.6) : 0;
      const off = (Math.acos(clamp(a, -1, 1)) * 180) / Math.PI / a2.onHimDeg;
      utility =
        a2.alignment * alignment +
        a2.onHim * Math.exp(-off * off) +
        a2.distance * distanceScore +
        a2.openSpace * openSpace +
        a2.progression * progression -
        a2.interceptionRisk * risk -
        behind -
        keeper;
    } else {
      const alignment = ((facingX * ux + facingZ * uz) * 0.5 + 0.5) * 0.5;
      utility =
        w.alignment * alignment +
        w.availability * availability +
        w.progression * progression +
        w.openSpace * openSpace +
        w.distance * distanceScore -
        w.interceptionRisk * risk -
        w.pressure * pressure;
    }

    if (mate.id === q.preferId) utility += cfg.previewStickiness;
    if (!best || utility > best.utility) best = { receiverId: mate.id, targetX: tx, targetZ: tz, utility, risk };
  }
  return best;
};

/** Executes passes at the animation's strike moment. */
export class PassingSystem {
  private readonly velocity = new Vec3();
  private readonly spin = new Vec3();
  private readonly aimScratch = new Vec2();

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg: PassingTuning = GameplayConfig.passing,
  ) {}

  plan(snapshot: MatchSnapshot, passer: Player, aim: ReadonlyVec2 | null, style: PassStyle, onlyId?: PlayerId): PassPlan | null {
    const self = snapshot.players[passer.id];
    if (!self) return null;
    return evaluatePassOptions(
      {
        snapshot,
        passer: self,
        aim,
        style,
        attackDirection: this.world.attackDirection(passer.side),
        halfLength: this.world.pitch.halfLength,
        halfWidth: this.world.pitch.halfWidth,
        ...(onlyId !== undefined ? { onlyId } : {}),
      },
      this.cfg,
    );
  }

  execute(
    passer: Player,
    style: PassStyle,
    aim: ReadonlyVec2 | null,
    targetId: PlayerId | null,
    snapshot: MatchSnapshot,
    time: number,
    aerial: AerialKind | null = null,
    /** 0–1 from a held pass key (none = assisted to the target). */
    power: number | null = null,
  ): PassPlan {
    const { ball, possession, rng, events } = this.world;
    let plan: PassPlan | null = null;
    if (targetId !== null) {
      // The chosen receiver, with the usual lead for his run.
      plan = this.plan(snapshot, passer, aim, style, targetId);
      const mate = snapshot.players[targetId];
      if (!plan && mate) plan = { receiverId: targetId, targetX: mate.x + mate.vx * 0.5, targetZ: mate.z + mate.vz * 0.5, utility: 0, risk: 0 };
    }
    plan ??= this.plan(snapshot, passer, aim, style);
    if (!plan) {
      // No sensible receiver: play it into space in the aimed (or facing) direction.
      const a = aim ?? this.aimScratch.set(Math.cos(passer.facing), Math.sin(passer.facing));
      plan = { receiverId: null, targetX: ball.position.x + a.x * 10, targetZ: ball.position.z + a.z * 10, utility: 0, risk: 1 };
    }

    const dx = plan.targetX - ball.position.x;
    const dz = plan.targetZ - ball.position.z;
    const distance = Math.max(1, Math.hypot(dx, dz));
    let heading = Math.atan2(dz, dx);

    // Execution error: skill, pressure and body orientation.
    const pas = passer.attributes.passing01;
    let errorDeg = this.cfg.errorDegWorst + (this.cfg.errorDegBest - this.cfg.errorDegWorst) * pas;
    if (this.isPressured(passer)) errorDeg *= 1 + (this.cfg.pressureErrorMultiplier - 1) * passer.attributes.pressureFactor;
    if (style === 'driven') errorDeg *= this.cfg.drivenErrorMultiplier;
    const misalign = 1 - (Math.cos(passer.facing) * Math.cos(heading) + Math.sin(passer.facing) * Math.sin(heading));
    errorDeg += this.cfg.orientationErrorDeg * misalign * 0.5;
    if (aerial) errorDeg *= aerial === 'volley' ? GameplayConfig.aerial.volleyErrorFactor : GameplayConfig.aerial.headerErrorFactor;
    else if (!possession.isOwner(passer.id)) {
      // Played first time: the incoming pace makes it harder to place.
      errorDeg *= firstTimeErrorFactor(Math.hypot(ball.velocity.x - passer.velocity.x, ball.velocity.z - passer.velocity.z), passer.attributes.firstTouch01);
    }
    // A rabona is struck with the strong foot wrapped behind: no weak foot, a little less true.
    const rabona = passer.action.skillMove === 'rabona';
    if (rabona) errorDeg *= GameplayConfig.skills.rabonaErrorFactor;
    else if (usesWeakFoot(passer.facing, dx, dz, passer.identity.preferredFoot, (this.cfg.weakFootAngleDeg * Math.PI) / 180)) {
      if (passer.isHumanControlled) this.world.events.publish('TechniqueUsed', { playerId: passer.id, technique: 'weakFoot' });
      errorDeg += this.cfg.weakFootErrorDeg * weakFootPenalty(passer.attributes.weakFoot01);
    }
    // Play style: his own trait, and the synergy with the team-mate he is playing it to.
    errorDeg *= traitOf(passer.playStyle).passError;
    if (plan.receiverId !== null) {
      const link = passSynergy(passer.playStyle, this.world.player(plan.receiverId).playStyle);
      if (link) {
        errorDeg *= link.factor;
        if (passer.isHumanControlled) events.publish('TechniqueUsed', { playerId: passer.id, technique: 'synergy' });
      }
    }
    errorDeg *= this.world.aimErrorScale(passer) * this.world.perks.passError(passer); // difficulty, team perks
    if (style === 'ground' && power === null && aerial === null && !rabona && possession.isOwner(passer.id)) errorDeg = Math.min(errorDeg, this.cfg.errorDegAssisted);
    heading += ((errorDeg * Math.PI) / 180) * rng.gaussian() * 0.6;

    const lofted = style === 'lofted' || style === 'loftedThrough';
    if (lofted) {
      // Held longer, it carries further than the target (overhit).
      const carry = 1 + (power ?? 0) * this.cfg.powerDistanceGain;
      const sol = solveLofted(distance * (0.94 + 0.08 * rng.next()) * carry, this.cfg.loftedLaunchDeg);
      this.velocity.set(Math.cos(heading) * sol.horizontal, sol.vertical, Math.sin(heading) * sol.horizontal);
      // Backspin around the axis perpendicular to travel.
      this.spin.set(-Math.sin(heading) * 12, 0, Math.cos(heading) * 12);
    } else {
      const arrival =
        style === 'through' ? this.cfg.throughArrivalSpeed : style === 'driven' ? this.cfg.drivenArrivalSpeed : this.cfg.groundArrivalSpeed;
      // A header is nodded on rather than driven.
      const soft = aerial === 'header' ? GameplayConfig.aerial.headerPassSpeedFactor : 1;
      // Held longer, it is struck harder than the assisted pace (arrives hot, or runs past).
      const drive = 1 + (power ?? 0) * this.cfg.powerSpeedGain;
      const speed = clamp(groundSpeedForDistance(distance, arrival) * (0.97 + 0.06 * rng.next()) * soft * drive, this.cfg.minSpeed * soft, this.cfg.maxSpeed);
      this.velocity.set(Math.cos(heading) * speed, 0, Math.sin(heading) * speed);
      this.spin.set(0, 0, 0);
    }
    ball.kick(this.velocity, this.spin);
    // Played into space for nobody in particular: it is for whoever can get there first.
    if (plan.receiverId === null) plan = { ...plan, receiverId: this.nearestToBall(passer, snapshot) };
    const intoSpace = style === 'through' || style === 'loftedThrough';
    possession.release('pass', passer.id, passer.side, time, plan.receiverId, intoSpace ? { x: plan.targetX, z: plan.targetZ } : null);
    events.publish('BallKicked', { playerId: passer.id, kind: lofted ? 'lofted' : 'pass', speed: this.velocity.length(), ...(aerial ? { aerial: aerial === 'header' ? 'header' : 'volley' } : {}) });
    return plan;
  }

  /** The outfield teammate who can reach the ball just struck first. */
  private nearestToBall(passer: Player, snapshot: MatchSnapshot): PlayerId | null {
    const { position: p, velocity: v, wet } = this.world.ball;
    const ball = { x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z, grounded: v.y === 0, wet };
    let best: PlayerId | null = null;
    let soonest = Infinity;
    for (const m of snapshot.players) {
      if (m.side !== passer.side || m.id === passer.id || m.isGoalkeeper || m.sentOff) continue;
      const t = findInterception(m, ball, 6.6).time;
      if (t < soonest) {
        soonest = t;
        best = m.id;
      }
    }
    return best;
  }

  private isPressured(p: Player): boolean {
    for (const o of this.world.players) {
      if (o.side !== p.side && Math.hypot(o.position.x - p.position.x, o.position.z - p.position.z) < 1.6) return true;
    }
    return false;
  }
}
