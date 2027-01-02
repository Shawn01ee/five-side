import { predictPlaneCrossing } from '../simulation/ai/GoalkeeperPrediction';
import { atTheBall, PenaltyTuning, type PenaltyView } from '../simulation/Penalty';
import type { PerkSystem } from '../simulation/PerkSystem';
import type { Match } from '../domain/entities/Match';
import type { EventBus, IEventSubscriber } from '../domain/events/EventBus';
import type { IMatchRules } from '../domain/interfaces/IMatchRules';
import type { IRandom } from '../domain/math/SeededRandom';
import { Vec3 } from '../domain/math/Vec';
import { createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../domain/models/MatchSnapshot';
import type { Player } from '../domain/entities/Player';
import { PlayerCommand } from '../domain/models/PlayerCommand';
import { otherSide, type CelebrationStyle, type PlayerId, type TackleFoulReason, type TeamSide } from '../domain/models/Types';
import type { TackleRestart } from '../domain/interfaces/IMatchRules';
import { GameplayConfig } from '../config/GameplayConfig';
import type { ActionResolver } from '../simulation/actions/ActionResolver';
import type { BallControlSystem } from '../simulation/actions/BallControlSystem';
import type { DribblingSystem } from '../simulation/actions/DribblingSystem';
import type { GoalkeeperSaveSystem } from '../simulation/actions/GoalkeeperSaveSystem';
import { keeperHoldPoint } from '../simulation/actions/KeeperHold';
import type { TackleFoul, TacklingSystem } from '../simulation/actions/TacklingSystem';
import type { TeamTactics } from '../simulation/ai/TeamTactics';
import type { DisciplineSystem } from '../simulation/DisciplineSystem';
import type { HumanController } from '../simulation/controllers/HumanController';
import type { PlayerSwitcher } from '../simulation/controllers/PlayerSwitcher';
import type { MovementSystem } from '../simulation/movement/MovementSystem';
import type { BallContact, BallPhysics } from '../simulation/physics/BallPhysics';
import { AutoSwitch } from '../simulation/controllers/AutoSwitch';
import { LastAttack } from '../simulation/LastAttack';
import type { RestartSystem } from '../simulation/RestartSystem';
import type { SimulationWorld } from '../simulation/SimulationWorld';
import { writeSnapshot } from '../simulation/SnapshotWriter';
import { SystemScheduler, system } from '../simulation/SystemScheduler';
import { PerceptionMemory } from '../simulation/ai/Perception';
import type { MatchStats } from './MatchStats';

/** Every collaborator the coordinator drives, injected by the composition root. */
export interface MatchSystems {
  readonly world: SimulationWorld;
  readonly celebrationRng: IRandom;
  readonly match: Match;
  readonly events: EventBus;
  readonly rules: IMatchRules;
  readonly ballPhysics: BallPhysics;
  readonly movement: MovementSystem;
  readonly dribbling: DribblingSystem;
  readonly ballControl: BallControlSystem;
  readonly tackling: TacklingSystem;
  readonly discipline: DisciplineSystem;
  readonly goalkeeperSaves: GoalkeeperSaveSystem;
  readonly actions: ActionResolver;
  readonly tactics: Readonly<Record<TeamSide, TeamTactics>>;
  readonly perks?: PerkSystem;
  readonly restarts: RestartSystem;
  readonly switcher: PlayerSwitcher;
  readonly human: HumanController | null;
  readonly stats: MatchStats;
}

interface PendingAdvantage {
  readonly tacklerId: PlayerId;
  readonly victimId: PlayerId;
  readonly victimSide: TeamSide;
  readonly reason: TackleFoulReason;
  readonly spot: { x: number; z: number };
  readonly decision: TackleRestart;
  readonly fouls: number;
  readonly until: number;
}

const CELEBRATION_STYLES: readonly CelebrationStyle[] = ['fistPump', 'armsSpread', 'armsUp'];

/**
 * Runs one fixed simulation step in an explicit, deterministic order:
 *
 *  1. team tactics   2. controller commands   3. user requests (switch, pressure, runs)
 *  4. phase gating   5. action intents        6. action timers / ball strikes
 *  7. movement       8. possession & ball      9. football rules
 * 10. match clock   11. restarts              12. auto-switching
 * 13. statistics    14. snapshot             15. event delivery
 *
 * Critical state changes happen here in that order; events are only notifications.
 */
export class MatchCoordinator {
  private readonly commands: PlayerCommand[] = [];
  private readonly current: MatchSnapshotState;
  private readonly contacts: BallContact[] = [];
  private readonly previousBall = new Vec3();
  private readonly holdPoint = { x: 0, y: 0, z: 0 };
  private time = 0;
  private steps = 0;
  private readonly autoSwitching = new AutoSwitch();
  /** In defence control follows every pass, not only the loss of the ball (the user's choice). */
  set followsBall(on: boolean) {
    this.autoSwitching.everyPass = on;
  }
  private readonly scheduler: SystemScheduler;
  private readonly ctx: { dt: number; time: number; snapshot: MatchSnapshot };
  /** Recent snapshots, so AI players act on what they saw a moment ago (reaction time). */
  private readonly perception: PerceptionMemory;
  private readonly perceive = (delay: number): MatchSnapshot => this.perception.view(this.time, delay) ?? this.current;
  private keeperRushing = false;
  private penaltyShotUntil = 0;
  private readonly lastAttack = new LastAttack();
  /** The user takes or faces a penalty: seen from there until a moment after it is over. */
  private duel: { readonly role: 'taker' | 'keeper'; readonly goalSign: 1 | -1; readonly ballX: number; until: number; readonly held: boolean } | null = null;
  private advantage: PendingAdvantage | null = null;
  /** The last parried shot: a goal soon after it by the same attackers is a rebound goal. */
  private lastParry: { attacker: TeamSide; time: number } | null = null;
  private readonly idleCommands: PlayerCommand[] = [];
  private lastCelebration: CelebrationStyle | null = null;

  constructor(private readonly sys: MatchSystems) {
    sys.events.on('PlayerSwitched', ({ fromId }) => this.autoSwitching.switched(fromId, this.time));
    this.current = createMatchSnapshot(sys.world.players.length);
    this.perception = new PerceptionMemory(sys.world.players.length);
    this.ctx = { dt: 0, time: 0, snapshot: this.current };
    this.scheduler = this.buildPipeline();
    sys.events.on('ShotSaved', (e) => {
      if (e.caught) return;
      const keeperSide = sys.world.player(e.goalkeeperId).side;
      this.lastParry = { attacker: keeperSide === 'home' ? 'away' : 'home', time: this.time };
    });
    const restart = sys.match.restart;
    this.setupKickOff(restart ? restart.side : 'home');
    this.publishSnapshot();
  }

  /** The latest simulation state (read-only; rewritten every step). */
  get snapshot(): MatchSnapshot {
    return this.current;
  }

  get events(): IEventSubscriber {
    return this.sys.events;
  }

  get stats(): MatchStats {
    return this.sys.stats;
  }

  get match(): Match {
    return this.sys.match;
  }

  get world(): SimulationWorld {
    return this.sys.world;
  }

  get simulationTime(): number {
    return this.time;
  }

  get stepCount(): number {
    return this.steps;
  }

  get paused(): boolean {
    return this.sys.match.paused;
  }

  pause(): void {
    this.sys.match.pause();
  }

  resume(): void {
    this.sys.match.resume();
  }

  /** Rematch: clears score, clock, possession and statistics, then kicks off again. */
  restartMatch(): void {
    const { world, match } = this.sys;
    match.restartMatch('home');
    this.penaltyShotUntil = 0;
    this.lastAttack.reset();
    this.lastCelebration = null;
    world.home.resetEnds();
    world.away.resetEnds();
    for (const p of world.players) p.refillStamina();
    this.sys.tactics.home.reset();
    this.sys.tactics.away.reset();
    this.sys.restarts.reset();
    this.sys.discipline.reset();
    this.sys.perks?.reset();
    this.advantage = null;
    this.sys.stats.reset();
    this.sys.events.clear();
    this.autoSwitching.reset();
    this.keeperRushing = false;
    this.perception.clear();
    this.setupKickOff('home');
    this.publishSnapshot();
  }

  step(dt: number): void {
    if (this.sys.match.paused) return;
    this.time += dt;
    this.steps++;
    this.ctx.dt = dt;
    this.ctx.time = this.time;
    this.ctx.snapshot = this.current;
    this.scheduler.run(this.ctx);
  }

  /** The order in which the simulation systems run each step. */
  /**
   * Scenario setup for the tutorial and tests: ends any restart so the ball is live, and
   * puts it at (x, z), optionally already under a player's control.
   */
  stageBall(x: number, z: number, ownerId: PlayerId | null, toss: { readonly vy: number } | null = null): void {
    const { world, match, restarts, dribbling } = this.sys;
    if (match.phase !== 'inPlay') {
      match.stagePlay();
      restarts.complete();
    }
    world.ball.placeAt(x, z);
    if (ownerId === null) {
      world.possession.loseControl();
      // Tossed straight up (the volley and header lesson): it hangs in the air for a second.
      if (toss) world.ball.kick({ x: 0, y: toss.vy, z: 0 } as never);
      return;
    }
    const owner = world.player(ownerId);
    world.possession.gainControl(ownerId, owner.side, this.time);
    dribbling.onGainedControl(ownerId, this.time);
  }

  /** Scenario setup for the training ground: only these players are on the pitch, and the user has `controlled`. */
  stageCast(on: ReadonlySet<PlayerId>, controlled: PlayerId): void {
    const { world, switcher } = this.sys;
    for (const p of world.players) {
      if (on.has(p.id)) p.returnToPlay();
      else p.sendOff(0, this.sys.world.pitch.halfWidth + 6);
    }
    this.duel = null;
    switcher.switchTo(controlled);
  }

  /** Scenario setup for the training ground: a penalty to this side, ready to be taken; the user keeps the view from it. */
  stagePenalty(side: TeamSide): void {
    const { world, match, restarts } = this.sys;
    const { pitch } = world;
    const x = world.attackDirection(side) * (pitch.halfLength - pitch.penaltyMarkDistance);
    this.stageBall(x, 0, null);
    match.awardRestart('penalty', side, x, 0);
    restarts.beginSetPiece();
    restarts.update(true);
    this.onRestartReady(this.current, true);
  }

  /** The penalty the user is taking or facing, or null. */
  get penaltyView(): PenaltyView | null {
    const d = this.duel;
    if (!d) return null;
    const { human } = this.sys;
    return { role: d.role, goalSign: d.goalSign, ballX: d.ballX, spot: d.role === 'taker' ? (human?.penaltySpot ?? null) : null, charge: human?.shotCharge ?? 0, struck: this.sys.match.phase !== 'penalty' };
  }

  /** The view ends on its own a little after the strike, sooner after a goal or a parried ball. */
  private updateDuel(snap: MatchSnapshot, dt: number): void {
    const d = this.duel;
    if (!d) return;
    const { match, world } = this.sys;
    if (match.phase === 'penalty') return;
    if (d.role === 'keeper' && world.possession.state === 'shot') {
      // The user picks the side and the moment; his keeper finds the height, and does not fly past the ball.
      const keeper = world.team(this.sys.switcher.humanSide!).getGoalkeeper();
      const crossing = keeper && predictPlaneCrossing(snap.ball, keeper.position.x);
      if (crossing && keeper.action.kind === 'dive') {
        const across = (crossing.z - keeper.position.z) * keeper.action.dirZ;
        keeper.steerDive(Math.max(0.2, Math.min(2, crossing.y)), PenaltyTuning.handsFollow * dt, across < PenaltyTuning.diveShort && across > -PenaltyTuning.diveShort);
      }
    }
    if (d.held) return;
    const parried = this.lastParry !== null && this.time - this.lastParry.time < 0.05;
    if (d.until === Infinity) d.until = this.time + PenaltyTuning.viewAfterStrike;
    if (match.phase === 'goal' && match.timeInPhase < 0.05) d.until = this.time + PenaltyTuning.viewAfterGoal;
    else if (parried) d.until = Math.min(d.until, this.time + PenaltyTuning.viewAfterSave);
    else if (world.possession.state === 'gkHeld') d.until = Math.min(d.until, this.time + PenaltyTuning.viewAfterCatch);
    else if (match.phase !== 'inPlay' && match.phase !== 'goal') d.until = Math.min(d.until, this.time + 0.3);
    if (this.time >= d.until || world.possession.state === 'controlled') this.duel = null;
  }

  get systemOrder(): readonly string[] {
    return this.scheduler.order;
  }

  /**
   * The fixed-step pipeline, in order. Each stage is a named system; controllers all read
   * the same snapshot, kicks release the ball at their strike moment, and events are
   * delivered only at the very end of the step.
   */
  private buildPipeline(): SystemScheduler {
    const { world, match } = this.sys;
    return new SystemScheduler()
      .add(system('perks', (c) => this.sys.perks?.update(c.time, { score: match.score, half: match.half, left: match.currentHalfDuration - match.clockSeconds })))
      .add(
        system('tactics', (c) => {
          this.sys.tactics.home.update(c.snapshot, c.time);
          this.sys.tactics.away.update(c.snapshot, c.time);
        }),
      )
      .add(
        system('controllers', (c) => {
          for (const p of world.players) {
            if (p.sentOff) {
              // His own idle command: a human controller hands out one shared command object, and
              // resetting that would blank the input of the player who took over from him.
              this.commands[p.id] = (this.idleCommands[p.id] ??= new PlayerCommand()).reset();
              continue;
            }
            const self = c.snapshot.players[p.id]!;
            this.commands[p.id] = p.decide({ snapshot: c.snapshot, self, dt: c.dt, time: c.time, perceive: this.perceive });
          }
        }),
      )
      .add(system('userRequests', (c) => this.handleUserRequests(c.snapshot)))
      .add(system('phaseRules', () => this.gateCommands()))
      .add(system('intents', (c) => this.sys.actions.applyIntents(this.commands, c.time)))
      .add(
        system('actions', (c) => {
          const strikes = this.sys.actions.updateActions(c.dt, c.snapshot, c.time);
          if (strikes.length > 0) this.afterStrikes(strikes, c.time);
        }),
      )
      .add(
        system('movement', (c) => {
          const possession = world.possession;
          // A set-piece taker stands his ground: a teammate running through cannot push him off the ball.
          const anchored = match.isRestartPhase && this.sys.restarts.ready ? this.sys.restarts.takerId : null;
          this.sys.movement.update(world.players, this.commands, possession.state === 'controlled' ? possession.ownerId : null, c.dt, anchored, world.ball, match.phase === 'penalty' ? null : anchored);
          this.keepKeeperInArea();
          if (match.isRestartPhase) this.sys.restarts.enforceExclusion();
        }),
      )
      .add(system('ball', (c) => this.updateBall(c.dt, c.time)))
      .add(system('rules', (c) => { this.applyRules(); this.resolveAdvantage(c.time); }))
      .add(system('clock', (c) => this.advanceMatch(c.dt)))
      .add(system('discipline', (c) => this.updateDiscipline(c.dt, c.time)))
      .add(
        system('restarts', (c) => {
          const wasReady = this.sys.restarts.ready;
          this.sys.restarts.update();
          if (!wasReady && this.sys.restarts.ready) this.onRestartReady(c.snapshot);
        }),
      )
      .add(system('autoSwitch', (c) => this.autoSwitch(c.snapshot, c.dt)))
      .add(
        system('stats', (c) => {
          if (match.phase === 'inPlay') this.sys.stats.addPossession(world.possession.teamInPossession, c.dt);
        }),
      )
      .add(system('snapshot', () => this.publishSnapshot()))
      .add(system('perception', (c) => this.perception.record(this.current, c.time)))
      .add(system('events', () => this.sys.events.flush()));
  }

  // ---------------------------------------------------------------------------

  private handleUserRequests(snap: MatchSnapshot): void {
    const { switcher, tactics } = this.sys;
    const side = switcher.humanSide;
    const id = switcher.controlledId;
    if (side === null || id === null) return;
    const cmd = this.commands[id];
    if (!cmd) return;
    tactics[side].setExtraPressure(cmd.requestTeammatePressure);
    tactics[side].setKeeperRush(cmd.requestKeeperRush);
    if (cmd.requestKeeperRush && !this.keeperRushing) {
      const keeper = this.sys.world.team(side).getGoalkeeper();
      if (keeper) this.sys.events.publish('TechniqueUsed', { playerId: keeper.id, technique: 'keeperRush' });
    }
    this.keeperRushing = cmd.requestKeeperRush;
    if (cmd.requestTeammateRun) tactics[side].requestRun();
    if (cmd.requestSwitch) {
      const hint = cmd.switchHint.isZero() ? null : cmd.switchHint;
      const next = switcher.chooseDefender(snap, hint, true);
      if (next !== null) switcher.switchTo(next);
      this.autoSwitching.chosen(this.time);
    }
  }

  /** Outside open play only the restart taker may act, and only with a kick. */
  private gateCommands(): void {
    const { world, match, restarts } = this.sys;
    if (match.phase === 'inPlay') return;
    const restartPhase = match.isRestartPhase;
    for (const p of world.players) {
      const cmd = this.commands[p.id];
      if (!cmd) continue;
      const taker = restartPhase && restarts.ready && p.id === restarts.takerId;
      // The keeper facing a penalty may go before the ball does.
      if (match.phase === 'penalty' && p.isGoalkeeper && cmd.action?.kind === 'dive' && p.id !== restarts.takerId) continue;
      if (!taker) {
        cmd.action = null;
        continue;
      }
      if (match.phase === 'penalty') {
        // The run-up: to the ball and no further.
        if (atTheBall(p.position, world.ball.position)) cmd.move.set(0, 0);
        else if (!cmd.move.isZero()) cmd.move.set(world.ball.position.x - p.position.x, world.ball.position.z - p.position.z).normalize();
        if (cmd.action?.kind !== 'shoot') cmd.action = null;
        continue;
      }
      // The taker stays on the ball and aims with the movement input.
      if (!cmd.move.isZero()) cmd.setFaceTarget(world.ball.position.x + cmd.move.x * 5, world.ball.position.z + cmd.move.z * 5);
      cmd.move.set(0, 0);
      const a = cmd.action;
      if (a && a.kind !== 'pass' && a.kind !== 'shoot') cmd.action = null;
      if (a?.kind === 'shoot' && (match.phase === 'kickIn' || match.phase === 'goalClearance')) cmd.action = null;
    }
  }

  private afterStrikes(strikes: readonly PlayerId[], time: number): void {
    const { world, match, restarts, switcher, events } = this.sys;
    const possession = world.possession;
    // Pass and run: the passer makes a forward run once the ball has gone.
    for (const id of strikes) {
      const player = world.player(id);
      const intent = player.action.kickIntent;
      if (intent?.kind === 'pass' && intent.andRun) this.sys.tactics[player.side].requestRunFor(id, time);
    }
    if (match.isRestartPhase && restarts.takerId !== null && strikes.includes(restarts.takerId)) {
      const kickOff = match.phase === 'kickOff';
      if (match.phase === 'penalty') this.penaltyShotUntil = time + 3;
      const side = world.player(restarts.takerId).side;
      match.startPlay();
      restarts.complete();
      if (kickOff) events.publish('KickOffTaken', { side });
    }
    // Control follows the ball to the intended receiver, as in classic football games.
    const receiver = possession.intendedReceiverId;
    if (possession.state === 'pass' && receiver !== null && possession.lastTouchSide === switcher.humanSide) {
      switcher.switchTo(receiver);
    }
  }

  private updateBall(dt: number, time: number): void {
    const { world, match } = this.sys;
    const { ball, possession } = world;
    this.previousBall.copy(ball.position);

    if (match.phase === 'inPlay') {
      if (possession.state === 'controlled' && possession.ownerId !== null) {
        const owner = world.player(possession.ownerId);
        this.sys.dribbling.update(owner, this.commands[owner.id], time, dt);
        if (possession.state === 'controlled') this.sys.ballControl.updateContest(owner, this.commands, time);
      }
      for (const p of world.players) {
        if (p.sentOff) continue;
        const foul = this.sys.tackling.update(p, time, dt);
        if (foul && this.awardTackleFoul(p.id, foul, time)) return;
      }
      for (const p of world.players) if (p.isGoalkeeper) this.sys.goalkeeperSaves.update(p, time);
      const state = possession.state;
      if (state === 'free' || state === 'pass' || state === 'shot') this.sys.ballControl.updateLooseBall(this.commands, time);
    }

    if (possession.state === 'gkHeld' && possession.ownerId !== null) {
      const gk = world.player(possession.ownerId);
      keeperHoldPoint(gk, world.keeperCatch, time, this.holdPoint);
      ball.holdAt(this.holdPoint.x, this.holdPoint.y, this.holdPoint.z);
      return;
    }
    if (possession.state === 'dead') return;

    this.contacts.length = 0;
    this.sys.ballPhysics.step(ball, dt, this.contacts);
    for (const c of this.contacts) {
      if (c.type === 'post' || c.type === 'crossbar') {
        this.sys.events.publish('BallHitPost', { speed: c.speed, crossbar: c.type === 'crossbar' });
      } else if (c.type === 'net' && c.goalSign !== 0) {
        this.sys.events.publish('NetImpact', { goalSign: c.goalSign, x: c.x, y: c.y, z: c.z, speed: c.speed });
      }
    }
  }

  /**
   * A foul is called. The offender's team's count and any card are settled at once; then
   * either play stops for the kick, or, if the fouled team keeps a useful ball, play goes
   * on for `advantageSeconds` and the foul is called back if that team loses the ball.
   * Returns true when play stopped.
   */
  private awardTackleFoul(tacklerId: PlayerId, foul: TackleFoul, time: number): boolean {
    const { world, match, rules, events, discipline } = this.sys;
    if (match.phase !== 'inPlay') return false;
    this.advantage = null;
    const offender = world.player(tacklerId);
    // One tackle is one foul: the slide ends here even when play goes on.
    offender.cancelAction();
    const record = discipline.record(offender, foul.severity);
    if (record.card) {
      events.publish('CardShown', { playerId: tacklerId, side: offender.side, color: record.card, secondYellow: record.secondYellow });
      if (record.card === 'red') this.afterSendOff(tacklerId);
    }
    const decision = rules.evaluateTackleFoul(offender.side, world.ownGoalSign(offender.side), foul.spot, record.accumulated);
    const pending: PendingAdvantage = {
      tacklerId,
      victimId: foul.victim.id,
      victimSide: foul.victim.side,
      reason: foul.reason,
      spot: { x: foul.spot.x, z: foul.spot.z },
      decision,
      fouls: record.fouls,
      until: time + GameplayConfig.discipline.advantageSeconds,
    };
    if (record.card !== 'red' && this.advantageWorthIt(pending)) {
      this.advantage = pending;
      events.publish('AdvantagePlayed', { tacklerId, victimId: foul.victim.id });
      return false;
    }
    return this.stopForFoul(pending, false);
  }

  /** Whistle: the ball goes dead at the spot of the foul and the kick is set up. */
  private stopForFoul(f: PendingAdvantage, afterAdvantage: boolean): boolean {
    const { world, match, events, restarts } = this.sys;
    const d = f.decision;
    if (!match.awardRestart(d.type, d.side, d.spotX, d.spotZ, d.tenMetre === true)) return false;
    for (const player of world.players) player.cancelAction();
    world.possession.loseControl();
    world.ball.placeAt(f.spot.x, f.spot.z);
    restarts.beginSetPiece();
    events.publish('FoulCalled', {
      tacklerId: f.tacklerId,
      victimId: f.victimId,
      reason: f.reason,
      restart: d.type,
      fouls: f.fouls,
      tenMetre: d.tenMetre === true,
      afterAdvantage,
    });
    return true;
  }

  /** Advantage only when the fouled side already has the ball, clear of defenders, and the foul is an ordinary kick. */
  private advantageWorthIt(f: PendingAdvantage): boolean {
    if (f.decision.type !== 'freeKick' || f.decision.tenMetre) return false;
    const { world } = this.sys;
    const poss = world.possession;
    if (poss.state !== 'controlled' || poss.ownerId === null || poss.ownerSide !== f.victimSide) return false;
    const owner = world.player(poss.ownerId);
    const dir = world.attackDirection(f.victimSide);
    if (owner.position.x * dir < -4) return false;
    for (const o of world.players) {
      if (o.side === f.victimSide || o.sentOff || o.isGoalkeeper || o.id === f.tacklerId) continue;
      if (Math.hypot(o.position.x - owner.position.x, o.position.z - owner.position.z) < 2.2) return false;
    }
    return true;
  }

  /** Each step while an advantage runs: call the foul back if the fouled team has lost the ball. */
  private resolveAdvantage(time: number): void {
    const f = this.advantage;
    if (!f) return;
    const { match, world } = this.sys;
    if (match.phase !== 'inPlay') {
      this.advantage = null;
      return;
    }
    const poss = world.possession;
    const lost =
      (poss.state === 'controlled' && poss.ownerSide !== f.victimSide) ||
      (poss.state === 'gkHeld' && poss.ownerSide !== f.victimSide) ||
      poss.lastTouchSide === otherSide(f.victimSide);
    if (lost) {
      this.advantage = null;
      this.stopForFoul(f, true);
    } else if (time >= f.until) {
      this.advantage = null;
    }
  }

  /** A red card: the human steps over to a team-mate if it was his player. */
  private afterSendOff(playerId: PlayerId): void {
    const { switcher } = this.sys;
    if (switcher.controlledId !== playerId) return;
    const next = switcher.chooseDefender(this.current, null, true);
    if (next !== null) switcher.switchTo(next);
  }

  private updateDiscipline(dt: number, time: number): void {
    void time;
    for (const p of this.sys.discipline.update(dt, this.sys.match.isClockRunning)) this.bringBack(p);
  }

  /** A sent-off player's team is at full strength again: he steps on at the halfway line. */
  private bringBack(p: Player): void {
    const { world, events } = this.sys;
    const z = (p.side === 'home' ? 1 : -1) * (world.pitch.halfWidth - 0.3);
    p.placeAt(0, z, p.side === 'home' ? -Math.PI / 2 : Math.PI / 2);
    events.publish('PlayerReturned', { playerId: p.id, side: p.side });
  }

  private applyRules(): void {
    const { world, match, rules, events, restarts } = this.sys;
    if (match.phase !== 'inPlay') return;
    const possession = world.possession;
    if (possession.state === 'gkHeld' || possession.state === 'dead') return;
    const decision = rules.evaluateBall({
      previous: this.previousBall,
      current: world.ball.position,
      ballRadius: world.ball.radius,
      lastTouchSide: possession.lastTouchSide,
      attackDirection: { home: world.home.attackDirection, away: world.away.attackDirection },
    });
    if (!decision) return;

    if (decision.type === 'goal') {
      const scorerId = possession.lastTouchId;
      const ownGoal = possession.lastTouchSide !== null && possession.lastTouchSide !== decision.scoringSide;
      const scorerName = scorerId !== null ? world.player(scorerId).identity.displayName : '';
      if (match.recordGoal(decision.scoringSide, scorerId, scorerName, ownGoal)) {
        const rebound = !ownGoal && this.lastParry !== null && this.lastParry.attacker === decision.scoringSide &&
          this.time - this.lastParry.time <= GameplayConfig.goalkeeper.reboundWindow;
        events.publish('GoalScored', {
          scoringSide: decision.scoringSide,
          scorerId,
          ownGoal,
          rebound,
          score: { home: match.score.home, away: match.score.away },
        });
        if (scorerId !== null && !ownGoal) this.celebrateGoal(scorerId);
        this.advantage = null;
        // The side that conceded gets its sent-off player back.
        for (const p of this.sys.discipline.onGoal(decision.scoringSide)) this.bringBack(p);
      }
      return;
    }
    if (match.awardRestart(decision.restart, decision.side, decision.spotX, decision.spotZ)) {
      restarts.beginSetPiece();
      possession.loseControl();
      events.publish('BallOutOfPlay', { restart: decision.restart, side: decision.side });
    }
  }

  private celebrateGoal(scorerId: PlayerId): void {
    const { match, world } = this.sys;
    const player = world.player(scorerId);
    const { pitch } = world;
    const { x, z } = player.position;
    const total = match.goalCelebrationTime;
    if (total <= 0) return;
    const run = Math.min(1.9, total * 0.63);
    const runDistance = run * 3.8;
    const moving = player.speed > 0.6;
    const vx = moving ? player.velocity.x / player.speed : Math.cos(player.facing);
    const vz = moving ? player.velocity.z / player.speed : Math.sin(player.facing);

    // Continue the run when there is room; near a boundary, turn diagonally back onto the court.
    let end = pitch.clampToPlayable(x + vx * runDistance, z + vz * runDistance, -0.95);
    if (Math.hypot(end.x - x, end.z - z) < runDistance * 0.67) {
      const inwardX = -Math.sign(x) || world.attackDirection(player.side);
      const nearSide = Math.sign(z) || 1;
      const towardSide = Math.abs(z) < pitch.halfWidth - 3.5 ? nearSide : -nearSide;
      end = pitch.clampToPlayable(x + inwardX * runDistance * 0.66, z + towardSide * runDistance * 0.75, -0.95);
    }
    const dx = end.x - x;
    const dz = end.z - z;
    const choices = CELEBRATION_STYLES.filter((style) => style !== this.lastCelebration);
    const style = choices[Math.floor(this.sys.celebrationRng.next() * choices.length)]!;
    this.lastCelebration = style;
    player.celebrate(style, dx, dz, Math.min(3.8, Math.hypot(dx, dz) / run), run, total - run);
  }

  private advanceMatch(dt: number): void {
    const { world, match, events } = this.sys;
    // Let an end-of-half penalty reach the goal, keeper or boundary before the whistle.
    const waitForPenalty = this.time < this.penaltyShotUntil && match.isBallInPlay &&
      world.possession.state === 'shot' && world.ball.speed > 0.3;
    const up = match.isClockRunning && match.clockSeconds + dt >= match.currentHalfDuration;
    const before = this.lastAttack.by;
    const attacking = up && this.lastAttack.goesOn(world, match, this.time);
    if (attacking && before === null) events.publish('LastAttack', { side: this.lastAttack.by! });
    const transition = match.tick(dt, waitForPenalty || attacking);
    if (!transition) return;
    if (transition !== 'goalCelebrationOver') this.lastAttack.reset();
    const score = { home: match.score.home, away: match.score.away };
    switch (transition) {
      case 'goalCelebrationOver': {
        const last = match.goals[match.goals.length - 1];
        const side = last ? otherSide(last.side) : 'home';
        match.beginKickOff(side);
        this.setupKickOff(side);
        break;
      }
      case 'halfTimeReached':
        world.possession.loseControl();
        events.publish('HalfTimeReached', { score });
        break;
      case 'secondHalfStart':
        this.sys.discipline.newHalf();
        world.home.switchEnds();
        world.away.switchEnds();
        for (const p of world.players) p.refillStamina();
        this.setupKickOff(match.restart?.side ?? 'away');
        events.publish('SecondHalfStarted', { score });
        break;
      case 'extraTimeReached':
        world.possession.loseControl();
        events.publish('ExtraTimeReached', { score });
        break;
      case 'extraHalfStart':
        this.sys.discipline.newHalf();
        world.home.switchEnds();
        world.away.switchEnds();
        for (const p of world.players) p.refillStamina();
        this.setupKickOff(match.restart?.side ?? 'home');
        events.publish('ExtraTimeStarted', { score, half: match.half === 4 ? 4 : 3 });
        break;
      case 'fullTimeReached':
        world.possession.loseControl();
        events.publish('MatchFinished', { score });
        break;
    }
  }

  private setupKickOff(side: TeamSide): void {
    const { restarts, switcher, world } = this.sys;
    this.penaltyShotUntil = 0;
    this.duel = null;
    restarts.setupKickOff(side);
    this.sys.tactics.home.reset();
    this.sys.tactics.away.reset();
    const humanSide = switcher.humanSide;
    if (humanSide === null) return;
    if (side === humanSide && restarts.takerId !== null) {
      switcher.switchTo(restarts.takerId);
    } else {
      const pivot = world.team(humanSide).getPlayers().find((p) => p.identity.role === 'PIV');
      if (pivot) switcher.switchTo(pivot.id);
    }
  }

  private onRestartReady(snap: MatchSnapshot, held = false): void {
    const { switcher, restarts, match } = this.sys;
    const side = switcher.humanSide;
    const restart = match.restart;
    if (side === null || !restart || restarts.takerId === null) return;
    if (restart.type === 'penalty') {
      const taking = restart.side === side;
      const keeper = this.sys.world.team(side).getGoalkeeper();
      const goalSign = this.sys.world.attackDirection(restart.side);
      if (taking || (keeper && !keeper.sentOff)) {
        switcher.switchTo(taking ? restarts.takerId : keeper!.id, true);
        this.duel = { role: taking ? 'taker' : 'keeper', goalSign, ballX: restart.spotX, until: Infinity, held };
        return;
      }
    }
    if (restart.side === side) {
      switcher.switchTo(restarts.takerId, true); // the user also takes goal clearances
    } else {
      const best = switcher.chooseDefender(snap, null, false);
      if (best !== null) switcher.switchTo(best);
    }
  }

  /** Hands control to a better-placed defender when the ball changes hands or runs loose. */
  private autoSwitch(snap: MatchSnapshot, dt: number): void {
    const { switcher, world, match } = this.sys;
    const side = switcher.humanSide;
    if (side === null) return;
    const possession = world.possession;

    // Once the keeper has let the ball go (or the whistle went), control returns to the outfield.
    const ctl = switcher.controlledId;
    this.updateDuel(snap, dt);
    if (this.duel) return;
    if (ctl !== null && world.player(ctl).isGoalkeeper && !possession.isOwner(ctl)) {
      const receiver = possession.state === 'pass' && possession.lastTouchSide === side ? possession.intendedReceiverId : null;
      const next = receiver ?? switcher.chooseDefender(snap, null, false);
      if (next !== null) switcher.switchTo(next);
    }
    if (match.phase !== 'inPlay') return;

    // A teammate who wins the ball is always the one the user controls — the keeper
    // too, so the user distributes after a save.
    const owner = possession.ownerId;
    const owned = possession.state === 'controlled' || possession.state === 'gkHeld';
    if (owned && owner !== null && possession.ownerSide === side && owner !== switcher.controlledId) {
      switcher.switchTo(owner, true);
    }

    // Without the ball he is whoever can get to it, pass after pass. A shot is the keeper's business.
    this.autoSwitching.turnover(possession.teamInPossession, this.time);
    if (possession.teamInPossession === side || possession.state === 'shot' || possession.state === 'gkHeld') return;
    const move = ctl !== null ? this.commands[ctl]?.move : undefined;
    const next = this.autoSwitching.next(snap, side, switcher.controlledId, world.ownGoalSign(side), move ?? null, this.time);
    if (next !== null) switcher.switchTo(next);
  }

  /** A keeper holding the ball in his hands may not carry it out of his area. */
  private keepKeeperInArea(): void {
    const { world } = this.sys;
    const possession = world.possession;
    if (possession.state !== 'gkHeld' || possession.ownerId === null) return;
    const gk = world.player(possession.ownerId);
    const goalSign = world.ownGoalSign(gk.side);
    if (world.pitch.isInPenaltyArea(gk.position, goalSign, -0.35)) return;
    const c = world.pitch.clampToPenaltyArea(gk.position.x, gk.position.z, goalSign, 0.35);
    gk.displace(c.x - gk.position.x, c.z - gk.position.z);
  }

  private publishSnapshot(): void {
    const { world, match, restarts, switcher, human } = this.sys;
    writeSnapshot(this.current, world, match, {
      time: this.time,
      step: this.steps,
      takerId: restarts.takerId,
      takerReady: restarts.ready,
      restartLeft: restarts.left,
      controlledId: switcher.controlledId,
      humanSide: switcher.humanSide,
      shotCharge: human?.shotCharge ?? 0,
      touches: this.sys.dribbling,
      control: this.sys.dribbling,
      tactics: this.sys.tactics,
      fouls: this.sys.discipline.count,
      passPreviewId: human?.passPreviewId ?? null,
      oneTouch: human?.oneTouchReady ?? null,
    });
  }
}
