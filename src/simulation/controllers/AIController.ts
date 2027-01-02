import { atTheBall, PenaltyTuning, towards, type GoalSpot } from '../Penalty';
import { GameplayConfig } from '../../config/GameplayConfig';
import type { ControllerContext, ControllerKind, IPlayerController } from '../../domain/interfaces/IPlayerController';
import type { IRandom } from '../../domain/math/SeededRandom';
import { Vec2, clamp, lerp } from '../../domain/math/Vec';
import { createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState, type PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { PlayerAttributes } from '../../domain/models/PlayerAttributes';
import { PlayerCommand, type ShotStyle, type SkillMove } from '../../domain/models/PlayerCommand';
import { otherSide, type AttackDirection, type PlayerId } from '../../domain/models/Types';
import { arrive } from '../movement/SteeringBehaviour';
import { evaluatePassOptions, type PassingTuning } from '../actions/PassingSystem';
import { nearestOpponentDistance, passLaneRisk } from '../physics/SpatialQueries';
import { meetPass, runToMeet } from '../ai/ReceiveRun';
import { perceivedView } from '../ai/Perception';
import type { ITacticalBoard } from '../ai/TeamTactics';
import { carrierPressure, evaluateDribble, evaluatePasses, evaluateShot, type PassOption } from '../ai/UtilityAI';

export type AiTuning = { readonly [K in keyof typeof GameplayConfig.ai]: number };

export interface AIControllerParams {
  readonly attributes: PlayerAttributes;
  readonly board: ITacticalBoard;
  readonly pitch: PitchGeometry;
  readonly rng: IRandom;
  readonly tuning?: AiTuning;
  /** What he looks for in a team-mate when he passes. */
  readonly passing?: PassingTuning;
}

type CarrierPlan = 'dribble' | 'shield';

/**
 * Outfield AI. Executes the team's tactical assignment, and when it has the ball picks
 * between shooting, passing and dribbling with normalised utility scores.
 *
 * Stability: decisions are taken at ~10 Hz with a per-player phase offset, a chosen
 * dribble line is kept for a commitment window, and tackles have cooldowns.
 */
export class AIController implements IPlayerController {
  readonly kind: ControllerKind = 'ai';
  private readonly cmd = new PlayerCommand();
  private readonly aim = new Vec2();
  private readonly cfg: AiTuning;
  private playerId: PlayerId | null = null;

  private nextDecision = 0;
  private committedUntil = 0;
  private plan: CarrierPlan = 'dribble';
  private readonly dribbleDir = new Vec2(1, 0);
  private ownedSince = -1;
  private readySince = -1;
  /** The penalty he has made up his mind about. */
  private penalty: { readonly spot: GoalSpot; readonly shown: number; readonly at: number; keeperGone: number } | null = null;
  private nextTackleAt = 0;
  /** The trick just started (for a follow-up: side-step, then elastico) and when. */
  private lastTrick: { move: SkillMove; at: number; side: number } | null = null;
  private nextTrickAt = 0;
  /** Feint reaction: until this time the defender is wrong-footed and steps the wrong way. */
  private fooledUntil = 0;
  private readonly fooledDir = new Vec2();
  private lastFeintSeen = -1;
  private seenState: MatchSnapshotState | null = null;

  constructor(private readonly params: AIControllerParams) {
    this.cfg = params.tuning ?? GameplayConfig.ai;
  }

  onAttach(playerId: PlayerId): void {
    this.playerId = playerId;
    this.resetState();
  }

  onDetach(): void {
    this.resetState();
  }

  decide(ctx: ControllerContext): PlayerCommand {
    const cmd = this.cmd.reset();
    const { snapshot: s, self, time } = ctx;
    const a = this.params.board.assignment(self.id);
    const poss = s.possession;
    const hasBall = poss.ownerId === self.id;

    if (!hasBall) this.ownedSince = -1;
    else if (this.ownedSince < 0) this.ownedSince = time;
    if (s.restart.takerId !== self.id || !s.restart.takerReady) this.readySince = -1;

    if (s.phase !== 'inPlay') {
      if (hasBall && s.restart.takerId === self.id) {
        this.takeRestart(s, self, time, cmd);
      } else {
        this.moveTo(self, a.x, a.z, a.urgent, cmd);
        cmd.setFaceTarget(s.ball.x, s.ball.z);
      }
      return cmd;
    }

    if (hasBall) {
      this.carry(s, self, time, cmd);
      return cmd;
    }

    // Off the ball, react to the play as it was seen a reaction time ago.
    const seen = this.perceived(ctx);
    switch (a.kind) {
      case 'press':
        this.press(seen, self, a.x, a.z, time, cmd);
        break;
      case 'chase':
      case 'receive': {
        runToMeet(self, meetPass(seen, self, seen.ball), cmd);
        cmd.setFaceTarget(seen.ball.x, seen.ball.z);
        // A loose ball in front of goal is worth a first-time strike.
        this.tryFirstTimeShot(seen, self, cmd);
        break;
      }
      default:
        this.moveTo(self, a.x, a.z, a.urgent, cmd);
        cmd.setFaceTarget(seen.ball.x, seen.ball.z);
    }
    return cmd;
  }

  /** The delay this player reads the game with (reaction rating). */
  get perceptionDelay(): number {
    return lerp(this.cfg.perceptionDelayMax, this.cfg.perceptionDelayMin, this.params.attributes.reaction01);
  }

  private perceived(ctx: ControllerContext): MatchSnapshot {
    if (!ctx.perceive) return ctx.snapshot;
    const delay = this.perceptionDelay;
    this.seenState ??= createMatchSnapshot(ctx.snapshot.players.length);
    return perceivedView(ctx.snapshot, ctx.perceive(delay), delay, ctx.self.side, this.seenState);
  }

  // ---------------------------------------------------------------------------

  private moveTo(self: PlayerSnapshot, x: number, z: number, urgent: boolean, cmd: PlayerCommand, stopRadius = 0.35): void {
    arrive(self.x, self.z, x, z, cmd, { urgent, stopRadius, sprintDistance: urgent ? 3.5 : 6 });
    if (cmd.speedTier === 'sprint' && self.stamina < 0.22) cmd.speedTier = 'jog';
  }

  private carry(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand): void {
    const dir = s.attackDirection[self.side];
    const pitch = this.params.pitch;
    const attrs = this.params.attributes;
    const pressure = carrierPressure(s, self);
    const settled = time - this.ownedSince > 0.22 || pressure > 0.75;

    const tick = time >= this.nextDecision && settled;
    if (tick) {
      this.nextDecision = time + this.cfg.decisionInterval * (0.85 + 0.3 * this.params.rng.next());
      const shot = evaluateShot(s, self, dir, pitch, attrs, this.cfg.shootRange);
      let pass = evaluatePasses(s, self, dir, pitch, this.params.board.patternPass?.(self.id), this.cfg.comboBonus, this.params.passing);
      const dribble = evaluateDribble(s, self, dir, pitch, attrs, this.cfg.outside);
      const { phase } = this.params.board;
      // Breaking away, whatever goes forward is worth more.
      const forward = this.cfg.counterForward > 0 && phase === 'counterAttack' ? this.cfg.counterForward : 0;
      const committed = time < this.committedUntil && pressure < 0.7;

      // Draw and release: with a defender closing in, an open pass now beats waiting to be tackled.
      const circulate = phase !== 'finalThird' && phase !== 'counterAttack' ? this.cfg.circulate : 0;
      const release = pass && pass.plan.risk < 0.45 && this.defenderClosing(s, self) ? this.cfg.releaseBonus + circulate : 0;
      // A second defender has committed: the teammate he left free is the target.
      const freed = this.cfg.drawBonus > 0 ? this.releaseOption(s, self, dir, pitch) : null;
      if (freed && (!pass || freed.utility > pass.utility)) pass = freed;
      const passUtility = pass && pass.plan.risk < this.cfg.maxPassRisk ? pass.utility + pressure * 0.45 + release + this.cfg.passBonus + forward * clamp(((pass.plan.targetX - self.x) * dir) / 8, -1, 1) : -Infinity;
      const dribbleUtility = dribble.utility - pressure * 0.5 + (committed ? 0.15 : 0) + this.cfg.dribbleBonus + forward * Math.max(0, dribble.dirX * dir) * 0.6;
      const shotUtility = shot.utility;

      if (shotUtility > this.cfg.shotFrom && shotUtility >= passUtility - 0.1 && shotUtility >= dribbleUtility) {
        this.shoot(s, self, shot.distance, cmd);
        return;
      }
      if (pass && passUtility > dribbleUtility && passUtility > 0.15) {
        const dx = pass.plan.targetX - self.x;
        const dz = pass.plan.targetZ - self.z;
        const len = Math.hypot(dx, dz) || 1;
        this.aim.set(dx / len, dz / len);
        cmd.action = { kind: 'pass', style: pass.style, aim: Vec2.from(this.aim), targetId: pass.targetId ?? null };
        this.committedUntil = 0;
      } else if (!committed || dribble.space < 1) {
        this.plan = dribble.space < 1 && pressure > 0.6 ? 'shield' : 'dribble';
        this.dribbleDir.set(dribble.dirX, dribble.dirZ);
        this.committedUntil = time + this.cfg.commitmentTime;
      }
    }

    if (this.plan !== 'shield' && !cmd.action && this.tryTrick(s, self, time, cmd, tick)) return;

    if (this.plan === 'shield') {
      cmd.move.copy(this.dribbleDir).scale(0.5);
      cmd.precise = true;
    } else {
      cmd.move.copy(this.dribbleDir);
      const space = this.freeAhead(s, self);
      cmd.speedTier = space > 4 && self.stamina > 0.35 ? 'sprint' : 'jog';
    }
  }

  /**
   * Two defenders within reach of the carrier means one of them left his own job. If a
   * teammate is now free (nobody near him, a clear lane, not far behind the ball), that is
   * the pass: along the ground, and worth `drawBonus` over an ordinary one.
   */
  private releaseOption(s: MatchSnapshot, self: PlayerSnapshot, dir: AttackDirection, pitch: PitchGeometry): PassOption | null {
    const cfg = this.cfg;
    const opponents = s.players.filter((o) => o.side !== self.side && !o.isGoalkeeper && !o.sentOff);
    let near = 0;
    for (const o of opponents) if (Math.hypot(o.x - self.x, o.z - self.z) < cfg.drawRange) near++;
    if (near < 2) return null;
    let pick: { id: number; score: number } | null = null;
    for (const m of s.players) {
      if (m.side !== self.side || m.id === self.id || m.isGoalkeeper || m.sentOff) continue;
      const d = Math.hypot(m.x - self.x, m.z - self.z);
      if (d < 3 || d > 16 || (m.x - self.x) * dir < -cfg.drawBack) continue;
      const free = nearestOpponentDistance(opponents, m.x, m.z, otherSide(self.side));
      if (free < cfg.drawFree) continue;
      if (passLaneRisk(self, m, 11, opponents, false) >= cfg.drawMaxRisk) continue;
      const score = free + 0.12 * (m.x - self.x) * dir;
      if (!pick || score > pick.score) pick = { id: m.id, score };
    }
    if (!pick) return null;
    const plan = evaluatePassOptions({
      snapshot: s, passer: self, aim: null, style: 'ground', attackDirection: dir,
      halfLength: pitch.halfLength, halfWidth: pitch.halfWidth, onlyId: pick.id,
    });
    if (!plan || plan.risk >= cfg.drawMaxRisk + 0.1) return null;
    return { utility: clamp((plan.utility - 1.0) / 2.6, -1, 1.4) + cfg.drawBonus, style: 'ground', plan, targetId: pick.id };
  }

  /** An opponent within release range, coming at the carrier. */
  private defenderClosing(s: MatchSnapshot, self: PlayerSnapshot): boolean {
    for (const o of s.players) {
      if (o.side === self.side || o.isGoalkeeper || o.sentOff) continue;
      const dx = o.x - self.x;
      const dz = o.z - self.z;
      const d = Math.hypot(dx, dz);
      if (d > this.cfg.releaseRange || d < 0.6) continue;
      if (-(o.vx * dx + o.vz * dz) / d > 2) return true;
    }
    return false;
  }

  /**
   * A 1v1: a lone defender close ahead. A good dribbler (and a CPU on a higher difficulty)
   * beats him with a trick: a nutmeg when he is almost on him, a step-over or side-step
   * otherwise, the side-step then turned into an elastico. Only on a decision tick, only in
   * space to run into, never with a second defender near (that is a pass).
   */
  private tryTrick(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand, tick: boolean): boolean {
    const cfg = this.cfg;
    if (cfg.trickRate <= 0 || time - this.ownedSince < 0.4) return false;
    // The second half of an elastico: the other way, inside the window.
    const last = this.lastTrick;
    if (last && last.move === 'sideStep' && time - last.at < 0.3 && time - last.at > 0.08) {
      if (self.action !== 'skill') {
        this.lastTrick = null;
        return false;
      }
      this.lastTrick = null;
      const perp = { x: -this.dribbleDir.z, z: this.dribbleDir.x };
      cmd.action = { kind: 'skill', move: 'elastico', dir: Vec2.from({ x: perp.x * last.side, z: perp.z * last.side } as never), from: 'sideStep' };
      return true;
    }
    if (!tick || self.action !== 'none' || time < this.nextTrickAt) return false;
    let duel: PlayerSnapshot | null = null;
    let near = 0;
    for (const o of s.players) {
      if (o.side === self.side || o.isGoalkeeper || o.sentOff) continue;
      const dx = o.x - self.x;
      const dz = o.z - self.z;
      const d = Math.hypot(dx, dz);
      if (d < cfg.trickRange * 2) near++;
      if (d > cfg.trickRange || d < 0.8) continue;
      const ahead = (dx * this.dribbleDir.x + dz * this.dribbleDir.z) / d;
      if (ahead > 0.4 && (!duel || d < Math.hypot(duel.x - self.x, duel.z - self.z))) duel = o;
    }
    if (!duel || near > 2) return false;
    const skill = this.params.attributes.dribbling01;
    // Roughly once per second in a duel for a rated dribbler (decisions come ten times a second).
    if (!this.params.rng.chance(cfg.trickChance * cfg.trickRate * (0.4 + skill))) return false;
    this.nextTrickAt = time + 1.6;
    const d = Math.hypot(duel.x - self.x, duel.z - self.z);
    const side = (duel.x - self.x) * this.dribbleDir.z - (duel.z - self.z) * this.dribbleDir.x > 0 ? 1 : -1;
    let move: SkillMove;
    let dir = { x: 0, z: 0 };
    const roll = this.params.rng.next();
    if (d < 1.7 && roll < 0.45 && self.stamina > 0.3) {
      move = 'burst'; // the resolver turns it into a nutmeg with him this close
    } else if (roll < 0.7) {
      move = 'stepOver';
    } else {
      move = 'sideStep';
      // Push the ball out to the side the defender is not on.
      dir = { x: this.dribbleDir.z * side, z: -this.dribbleDir.x * side };
      this.lastTrick = { move, at: time, side };
    }
    cmd.action = { kind: 'skill', move, dir: Vec2.from(dir as never) };
    cmd.move.copy(this.dribbleDir);
    return true;
  }

  private freeAhead(s: MatchSnapshot, self: PlayerSnapshot): number {
    let free = 6;
    for (const o of s.players) {
      if (o.side === self.side) continue;
      const dx = o.x - self.x;
      const dz = o.z - self.z;
      const along = dx * this.dribbleDir.x + dz * this.dribbleDir.z;
      if (along <= 0) continue;
      const across = Math.abs(dx * this.dribbleDir.z - dz * this.dribbleDir.x);
      if (across < 1.5) free = Math.min(free, along);
    }
    return free;
  }

  private shoot(s: MatchSnapshot, self: PlayerSnapshot, distance: number, cmd: PlayerCommand): void {
    const rng = this.params.rng;
    const dir = s.attackDirection[self.side];
    const keeper = s.players.find((p) => p.isGoalkeeper && p.side !== self.side);
    const keeperOff = keeper ? Math.abs(keeper.x - dir * this.params.pitch.halfLength) : 0;
    let style: ShotStyle = 'normal';
    if (keeperOff > 3.5 && distance > 9 && rng.chance(0.5)) style = 'chip';
    else if (distance < 12 && Math.abs(self.z) > 2.5 && rng.chance(0.4)) style = 'finesse';
    const power = Math.min(0.9, 0.52 + distance / 30 + rng.next() * 0.1);
    // Aim at the far side from the keeper (the shooting system picks the exact post).
    const aimZ = keeper && keeper.z > self.z * 0.2 ? -1 : 1;
    cmd.action = { kind: 'shoot', style, power, aim: new Vec2(0, aimZ) };
    this.committedUntil = 0;
  }

  private tryFirstTimeShot(s: MatchSnapshot, self: PlayerSnapshot, cmd: PlayerCommand): void {
    const ballDist = Math.hypot(s.ball.x - self.x, s.ball.z - self.z);
    // A loose ball in front of goal, on the ground or in the air (volley or header).
    if (ballDist > 1.1 + (s.ball.y > GameplayConfig.aerial.minHeight ? 0.1 : 0) || s.ball.y > GameplayConfig.aerial.headerMaxHeight || s.possession.state === 'controlled') return;
    const dir = s.attackDirection[self.side];
    const shot = evaluateShot(s, self, dir, this.params.pitch, this.params.attributes, 9);
    if (shot.utility > 1.0 && this.params.rng.chance(0.5)) this.shoot(s, self, shot.distance, cmd);
  }

  private press(s: MatchSnapshot, self: PlayerSnapshot, x: number, z: number, time: number, cmd: PlayerCommand): void {
    const ball = s.ball;
    const ballDist = Math.hypot(ball.x - self.x, ball.z - self.z);
    const carrier = s.possession.ownerId !== null ? s.players[s.possession.ownerId] : undefined;
    cmd.setFaceTarget(ball.x, ball.z);

    if (carrier && this.readFeint(carrier, self, time)) {
      // Bitten: lunge the wrong way and hold off the tackle.
      cmd.move.copy(this.fooledDir);
      cmd.speedTier = 'jog';
      return;
    }

    if (ballDist < 2.6 && carrier) {
      // Stay goal-side of the carrier's run at his pace (jockey only once he slows), and
      // tackle when a touch runs loose from his feet.
      const ownGoalX = -s.attackDirection[self.side] * this.params.pitch.halfLength;
      const cx = carrier.x + carrier.vx * 0.25;
      const cz = carrier.z + carrier.vz * 0.25;
      const gx = ownGoalX - cx;
      const gz = -cz;
      const gl = Math.hypot(gx, gz) || 1;
      const goalSide = ((self.x - carrier.x) * gx + (self.z - carrier.z) * gz) / gl > 0.3;
      const pace = Math.hypot(carrier.vx, carrier.vz);
      this.moveTo(self, cx + (gx / gl) * 1.0, cz + (gz / gl) * 1.0, true, cmd, 0.12);
      if (!cmd.move.isZero()) {
        cmd.speedTier = pace > 4.6 || !goalSide ? 'sprint' : 'jog';
        cmd.precise = goalSide && pace < 2.2 && ballDist > 1.3;
      }
      const def = this.params.attributes.defending01;
      // Only a touch that really runs away from the feet is worth diving in on.
      const loose = Math.hypot(ball.x - carrier.x, ball.z - carrier.z) > 0.85;
      if (time >= this.nextTackleAt && ballDist < this.cfg.tackleRange + 0.1 && self.action === 'none') {
        this.nextTackleAt = time + this.cfg.tackleCooldown * (0.8 + 0.5 * this.params.rng.next());
        if (this.params.rng.chance(((loose ? 0.65 : 0.235) + 0.325 * def) * this.cfg.tackleChance)) cmd.action = { kind: 'tackle', style: 'standing' };
      } else if (
        // Futsal defends on its feet: a slide is a rare last resort, only when beaten
        // (not goal-side) by a runner close to our goal, and never from behind.
        time >= this.nextTackleAt &&
        !goalSide &&
        ballDist > 1.2 &&
        ballDist < 2.0 &&
        pace > 3 &&
        Math.hypot(carrier.x - ownGoalX, carrier.z) < this.cfg.slideZone &&
        (ball.x - self.x) * Math.cos(carrier.facing) + (ball.z - self.z) * Math.sin(carrier.facing) < 0.3 &&
        this.params.rng.chance(this.cfg.slidesPerSecond / 120) // press() runs every 120 Hz step
      ) {
        this.nextTackleAt = time + this.cfg.tackleCooldown * 3;
        cmd.action = { kind: 'tackle', style: 'slide' };
      }
      return;
    }
    this.moveTo(self, x, z, true, cmd, 0.2);
  }

  /**
   * A feint close by may wrong-foot this defender (better defenders read it): a step-over
   * or fake shot sends him either way, an elastico toward its first push, a body feint
   * toward the dropped shoulder, and a nutmeg leaves him facing the wrong way.
   */
  private readFeint(carrier: PlayerSnapshot, self: PlayerSnapshot, time: number): boolean {
    if (time < this.fooledUntil) return true;
    const move = carrier.action === 'skill' ? carrier.skillMove : null;
    const feint = move === 'stepOver' || move === 'fakeShot' || move === 'elastico' || move === 'bodyFeint' || move === 'nutmeg';
    if (!feint || time - this.lastFeintSeen < 1) return false;
    const skills = GameplayConfig.skills;
    if (Math.hypot(carrier.x - self.x, carrier.z - self.z) > skills.feintRadius) return false;
    this.lastFeintSeen = time;
    const odds = move === 'elastico' || move === 'nutmeg' ? 0.85 : move === 'bodyFeint' ? 0.8 : 0.75;
    if (!this.params.rng.chance(odds - 0.45 * this.params.attributes.defending01 + this.cfg.feintBite)) return false;
    if (move === 'elastico') this.fooledDir.set(-carrier.actionDirX, -carrier.actionDirZ);
    else if (move === 'bodyFeint') this.fooledDir.set(carrier.actionDirX, carrier.actionDirZ);
    else if (move === 'nutmeg') this.fooledDir.set(Math.cos(self.facing), Math.sin(self.facing));
    else {
      // Step toward the side the feint suggested: across the carrier's facing.
      const side = this.params.rng.chance(0.5) ? 1 : -1;
      this.fooledDir.set(-Math.sin(carrier.facing) * side, Math.cos(carrier.facing) * side);
    }
    this.fooledUntil = time + skills.feintLock;
    this.nextTackleAt = Math.max(this.nextTackleAt, time + skills.feintLock + 0.3);
    return true;
  }

  private takeRestart(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand): void {
    if (!s.restart.takerReady) return;
    if (this.readySince < 0) {
      this.readySince = time;
      this.penalty = null;
    }
    const delay = s.phase === 'kickOff' ? GameplayConfig.match.kickOffAIDelay : GameplayConfig.match.setPieceAIDelay;
    const dir = s.attackDirection[self.side];
    if (s.phase === 'penalty') {
      this.takePenalty(s, self, time, cmd);
      return;
    }
    if (s.phase === 'freeKick' && time - this.readySince >= delay) {
      const shot = evaluateShot(s, self, dir, this.params.pitch, this.params.attributes, 11);
      if (shot.utility > 0.85) {
        this.shoot(s, self, shot.distance, cmd);
        return;
      }
    }
    const pass = evaluatePasses(s, self, dir, this.params.pitch);
    if (pass) cmd.setFaceTarget(pass.plan.targetX, pass.plan.targetZ);
    if (time - this.readySince < delay || !pass) return;
    const dx = pass.plan.targetX - self.x;
    const dz = pass.plan.targetZ - self.z;
    const len = Math.hypot(dx, dz) || 1;
    const style = s.phase === 'corner' && pass.style === 'through' ? 'ground' : pass.style;
    cmd.action = { kind: 'pass', style, aim: new Vec2(dx / len, dz / len), targetId: null };
  }

  /**
   * He picks his corner, waits, and on the run-up his body turns toward it (or, now and then, toward
   * the other one). A keeper who goes too early is usually sent the wrong way.
   */
  private takePenalty(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand): void {
    const t = PenaltyTuning;
    const { rng, pitch } = this.params;
    const goalX = s.attackDirection[self.side] * pitch.halfLength;
    if (!this.penalty) {
      const side = rng.chance(0.5) ? 1 : -1;
      const middle = rng.chance(t.middle);
      const z = middle ? side * 0.15 : side * pitch.goalHalfWidth * (0.55 + 0.32 * rng.next());
      this.penalty = { spot: { z, y: 0.25 + 1.3 * rng.next() ** 1.4 }, shown: rng.chance(t.bluff) ? -side : side, at: this.readySince + t.wait + t.waitSpread * rng.next(), keeperGone: Infinity };
    }
    const { spot, shown, at } = this.penalty;
    const keeper = s.players.find((p) => p.isGoalkeeper && p.side !== self.side && !p.sentOff);
    if (keeper?.action === 'dive') this.penalty.keeperGone = Math.min(this.penalty.keeperGone, time);
    // Seen from the goal a true angle would hardly show: over the last steps he turns further than he shoots.
    if (time >= at && Math.hypot(s.ball.x - self.x, s.ball.z - self.z) < t.tellFrom) cmd.setFaceTarget(self.x + (goalX - self.x) * 0.5, self.z + shown * pitch.goalHalfWidth * 1.3);
    else cmd.setFaceTarget(goalX, 0);
    if (time < at) return;
    if (!atTheBall(self, s.ball)) {
      cmd.move.set(s.ball.x - self.x, s.ball.z - self.z).normalize();
      cmd.precise = true;
      return;
    }
    let { z } = spot;
    if (keeper && time - this.penalty.keeperGone >= t.punishSeen && Math.abs(keeper.actionDirZ) > 0.3 && Math.sign(keeper.actionDirZ) === Math.sign(z) && rng.chance(t.punish)) z = -z;
    const aim = towards(s.ball, goalX, { z, y: spot.y });
    cmd.action = { kind: 'shoot', style: 'normal', power: 0.5 + 0.3 * rng.next(), aim: new Vec2(aim.x, aim.z), spot: { z, y: spot.y } };
  }

  private resetState(): void {
    this.nextDecision = 0;
    this.committedUntil = 0;
    this.plan = 'dribble';
    this.ownedSince = -1;
    this.readySince = -1;
    this.penalty = null;
    this.nextTackleAt = 0;
    this.fooledUntil = 0;
    this.lastFeintSeen = -1;
  }

  /** For debug overlays. */
  get debugState(): string {
    return `${this.playerId ?? '-'}:${this.plan}`;
  }
}
