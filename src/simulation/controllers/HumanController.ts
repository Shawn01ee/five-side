import { GameplayConfig } from '../../config/GameplayConfig';
import type { IHumanInput, IScreenDirectionMapper } from '../../domain/interfaces/IHumanInput';
import type { ControllerContext, ControllerKind, IPlayerController } from '../../domain/interfaces/IPlayerController';
import { Vec2 } from '../../domain/math/Vec';
import type { PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import { PlayerCommand, type ActionIntent, type PassStyle, type ShotStyle, type SkillMove } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';
import { arrive } from '../movement/SteeringBehaviour';
import { findInterception } from '../physics/SpatialQueries';

/** How long an early button press is remembered (pressing pass just before the ball arrives). */
const BUFFER_TIME = 0.35;

const NO_DIRECTION = new Vec2(0, 0);
const ARROWS = ['up', 'down', 'left', 'right'] as const;

/**
 * Keyboard control in the style of classic football games. Arrow keys move relative
 * to the screen; S/W/A/D are contextual: passes and shots when our team has the ball,
 * switching and tackles when defending.
 *
 * It only produces commands. Ball ownership, legality and timing are decided by the
 * simulation, which keeps this interchangeable with the AI controllers.
 */
export class HumanController implements IPlayerController {
  readonly kind: ControllerKind = 'human';
  private readonly cmd = new PlayerCommand();
  private readonly aim = new Vec2();
  private playerId: PlayerId | null = null;
  private chargeStart = -1;
  private charge = 0;
  private buffered: ActionIntent | null = null;
  private bufferedUntil = 0;
  private heldSince = -1;

  constructor(
    private readonly input: IHumanInput,
    private readonly mapper: IScreenDirectionMapper,
    private readonly shooting = GameplayConfig.shooting,
  ) {}

  /** 0–1 while the shoot key is held, else 0. */
  get shotCharge(): number {
    return this.chargeStart >= 0 ? this.charge : 0;
  }

  get controlledId(): PlayerId | null {
    return this.playerId;
  }

  onAttach(playerId: PlayerId): void {
    this.playerId = playerId;
    this.buffered = null;
    this.chargeStart = -1;
    this.charge = 0;
  }

  onDetach(): void {
    this.playerId = null;
    this.buffered = null;
    this.chargeStart = -1;
    this.charge = 0;
  }

  decide(ctx: ControllerContext): PlayerCommand {
    const cmd = this.cmd.reset();
    const input = this.input;
    const { snapshot: s, self, time } = ctx;

    // Screen-relative movement, diagonals normalised.
    const sx = (input.isHeld('right') ? 1 : 0) - (input.isHeld('left') ? 1 : 0);
    const sy = (input.isHeld('up') ? 1 : 0) - (input.isHeld('down') ? 1 : 0);
    if (sx !== 0 || sy !== 0) this.mapper.toPitch(sx, sy, cmd.move).normalize();
    const sprint = input.isHeld('sprint');
    cmd.speedTier = sprint ? 'sprint' : 'jog';
    cmd.precise = input.isHeld('precise') && !sprint;
    const steering = !cmd.move.isZero();
    const aim = steering ? Vec2.from(cmd.move) : null;

    const poss = s.possession;
    const hasBall = poss.ownerId === self.id;
    if (hasBall && self.isGoalkeeper && poss.state === 'gkHeld') return this.keeperHands(cmd, time, aim);
    this.heldSince = -1;
    const ballDist = Math.hypot(s.ball.x - self.x, s.ball.z - self.z);
    const loose = poss.state === 'free' || poss.state === 'pass' || poss.state === 'shot';
    const incoming = poss.state === 'pass' && poss.intendedReceiverId === self.id;
    const attacking = hasBall || poss.teamInPossession === self.side || incoming || (loose && ballDist < 2.2);

    // A buffered request is dropped once the simulation has accepted it.
    const b = this.buffered;
    if (b && ((b.kind === 'skill' && self.action === 'skill') || ((b.kind === 'pass' || b.kind === 'shoot') && self.action === 'kick'))) {
      this.buffered = null;
    }

    if (attacking) {
      const modifier = input.isHeld('modifier');
      const teammate = input.isHeld('teammate');
      const shotBackswing = self.action === 'kick' && self.actionPhase === 'windup' && (self.kickKind === 'shot' || self.kickKind === 'chip');
      let intent: ActionIntent | null = null;
      if (input.wasPressed('shortPass') && hasBall && (this.chargeStart >= 0 || shotBackswing)) {
        // D then S: sell the shot, then cut away with the ball.
        intent = { kind: 'skill', move: 'fakeShot', dir: aim ?? NO_DIRECTION };
        this.chargeStart = -1;
      } else if (input.wasPressed('shortPass')) {
        intent = this.pass(modifier ? 'driven' : 'ground', aim, teammate);
      } else if (input.wasPressed('throughPass')) {
        intent = this.pass(teammate ? 'loftedThrough' : 'through', aim);
      } else if (input.wasPressed('loftedPass')) {
        intent = this.pass('lofted', aim);
      }
      // Q alone asks a teammate to run; with S the passer runs instead (see pass()).
      if (input.wasPressed('teammate')) cmd.requestTeammateRun = true;

      // Shift + direction: skill moves while in close control.
      const skillPressed = input.wasPressed('skill') || (input.isHeld('skill') && ARROWS.some((a) => input.wasPressed(a)));
      if (!intent && hasBall && skillPressed && this.chargeStart < 0) {
        intent = { kind: 'skill', move: skillFor(self, aim), dir: aim ?? NO_DIRECTION };
      }

      if (input.wasPressed('shoot')) {
        this.chargeStart = time;
        this.charge = 0;
      }
      if (this.chargeStart >= 0) {
        this.charge = Math.min(1, (time - this.chargeStart) / this.shooting.fullChargeTime);
        if (input.wasReleased('shoot') || !input.isHeld('shoot')) {
          const style: ShotStyle = modifier ? 'finesse' : teammate ? 'chip' : 'normal';
          intent = { kind: 'shoot', style, power: Math.max(this.charge, this.shooting.minPower), aim };
          this.chargeStart = -1;
        }
      }
      if (intent) {
        this.buffered = intent;
        this.bufferedUntil = time + BUFFER_TIME;
      }
      if (this.buffered && time <= this.bufferedUntil) cmd.action = this.buffered;
      else this.buffered = null;

      // A pass played to us: run to meet it automatically; the arrow only chooses
      // where the first touch takes the ball (so a held direction never runs the
      // receiver away from the pass).
      if (incoming) {
        if (steering) cmd.touchDir.copy(cmd.move);
        const meet = findInterception(self, s.ball, 6.6);
        arrive(self.x, self.z, meet.x, meet.z, cmd, { urgent: true, stopRadius: 0.1 });
        cmd.setFaceTarget(s.ball.x, s.ball.z);
      }
    } else {
      this.chargeStart = -1;
      this.buffered = null;
      if (input.wasPressed('shortPass')) {
        cmd.requestSwitch = true;
        cmd.switchHint.copy(cmd.move);
      }
      if (input.wasPressed('shoot')) cmd.action = { kind: 'tackle', style: 'standing' };
      else if (input.wasPressed('loftedPass')) cmd.action = { kind: 'tackle', style: 'slide' };
      cmd.requestTeammatePressure = input.isHeld('teammate');
      cmd.requestKeeperRush = input.isHeld('throughPass');
      if (cmd.precise) cmd.setFaceTarget(s.ball.x, s.ball.z);
    }
    return cmd;
  }

  /**
   * Our keeper with the ball in his hands: move inside the area and release it —
   * S rolls it out, W throws it into a run, A or D kicks it long. After four seconds
   * he releases it to the best option himself.
   */
  private keeperHands(cmd: PlayerCommand, time: number, aim: Vec2 | null): PlayerCommand {
    const input = this.input;
    if (this.heldSince < 0) this.heldSince = time;
    cmd.speedTier = 'jog';
    let intent: ActionIntent | null = null;
    if (input.wasPressed('shortPass')) intent = this.pass('ground', aim);
    else if (input.wasPressed('throughPass')) intent = this.pass('through', aim);
    else if (input.wasPressed('loftedPass') || input.wasPressed('shoot')) intent = this.pass('lofted', aim);
    else if (time - this.heldSince >= GameplayConfig.goalkeeper.holdLimit) intent = this.pass('ground', null);
    if (intent) {
      this.buffered = intent;
      this.bufferedUntil = time + BUFFER_TIME;
    }
    if (this.buffered && time <= this.bufferedUntil) cmd.action = this.buffered;
    else this.buffered = null;
    return cmd;
  }

  private pass(style: PassStyle, aim: Vec2 | null, andRun = false): ActionIntent {
    if (aim) this.aim.copy(aim);
    return { kind: 'pass', style, aim: aim ? Vec2.from(this.aim) : null, targetId: null, andRun };
  }
}

/** Direction relative to the body picks the move: ahead = burst, back = drag-back, side = side-step. */
const skillFor = (self: PlayerSnapshot, aim: Vec2 | null): SkillMove => {
  if (!aim) return 'stepOver';
  const along = aim.x * Math.cos(self.facing) + aim.z * Math.sin(self.facing);
  if (along > 0.55) return 'burst';
  if (along < -0.4) return 'dragBack';
  return 'sideStep';
};
