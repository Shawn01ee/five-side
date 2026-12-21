import { GameplayConfig } from '../../config/GameplayConfig';
import type { IHumanInput, IScreenDirectionMapper } from '../../domain/interfaces/IHumanInput';
import type { ControllerContext, ControllerKind, IPlayerController } from '../../domain/interfaces/IPlayerController';
import { Vec2, clamp } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import { PlayerCommand, type ActionIntent, type PassStyle, type ShotStyle, type SkillMove } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';
import { evaluatePassOptions } from '../actions/PassingSystem';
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
  /** The buffered pass or shot waits for a ball still on its way (played first time). */
  private prepared = false;
  private heldSince = -1;
  /** The trick key was used with a direction or a kick key since it went down (no body feint on release). */
  private trickUsed = false;
  /** The shot being charged is a rabona (X was held when D went down). */
  private chargeRabona = false;
  private previewId: PlayerId | null = null;
  /** How well the highlighted teammate lines up with the stick (1 = straight ahead). */
  private previewAlign = 0;
  private readonly facingAim = new Vec2();

  constructor(
    private readonly input: IHumanInput,
    private readonly mapper: IScreenDirectionMapper,
    /** Pitch half-extents, for the pass-receiver preview (none when omitted). */
    private readonly pitch: { readonly halfLength: number; readonly halfWidth: number } | null = null,
    private readonly shooting = GameplayConfig.shooting,
  ) {}

  /** The teammate a short pass would go to right now (highlighted on the pitch). */
  get passPreviewId(): PlayerId | null {
    return this.previewId;
  }

  /** 0–1 while the shoot key is held, else 0. */
  get shotCharge(): number {
    return this.chargeStart >= 0 ? this.charge : 0;
  }

  /** A pass or shot pressed for a ball still coming to him, else null. */
  get oneTouchReady(): 'pass' | 'shoot' | null {
    const b = this.buffered;
    return this.prepared && b !== null && (b.kind === 'pass' || b.kind === 'shoot') ? b.kind : null;
  }

  get controlledId(): PlayerId | null {
    return this.playerId;
  }

  onAttach(playerId: PlayerId): void {
    this.playerId = playerId;
    this.buffered = null;
    this.prepared = false;
    this.chargeRabona = false;
    this.chargeStart = -1;
    this.charge = 0;
    this.previewId = null;
  }

  onDetach(): void {
    this.playerId = null;
    this.buffered = null;
    this.prepared = false;
    this.chargeStart = -1;
    this.charge = 0;
  }

  decide(ctx: ControllerContext): PlayerCommand {
    const cmd = this.cmd.reset();
    const input = this.input;
    const { snapshot: s, self, time } = ctx;

    // Screen-relative movement: the touch stick when in use, else the arrow keys.
    const stick = input.stick?.() ?? null;
    let sx = (input.isHeld('right') ? 1 : 0) - (input.isHeld('left') ? 1 : 0);
    let sy = (input.isHeld('up') ? 1 : 0) - (input.isHeld('down') ? 1 : 0);
    if (stick && stick.x * stick.x + stick.y * stick.y > 0.05) {
      sx = stick.x;
      sy = stick.y;
    }
    if (sx !== 0 || sy !== 0) this.mapper.toPitch(sx, sy, cmd.move).normalize();
    const sprint = input.isHeld('sprint');
    cmd.speedTier = sprint ? 'sprint' : 'jog';
    cmd.precise = input.isHeld('precise') && !sprint;
    const steering = !cmd.move.isZero();
    const aim = steering ? Vec2.from(cmd.move) : null;

    const poss = s.possession;
    const hasBall = poss.ownerId === self.id;
    const ballDist = Math.hypot(s.ball.x - self.x, s.ball.z - self.z);
    const loose = poss.state === 'free' || poss.state === 'pass' || poss.state === 'shot';
    const incoming = poss.state === 'pass' && poss.intendedReceiverId === self.id;
    // The ball is on its way to him: a press now is kept and played first time when it arrives.
    const coming = !hasBall && s.phase === 'inPlay' && (incoming || (loose && ballComingTo(s, self)));
    this.updatePreview(s, self, hasBall || coming, aim);
    if (hasBall && self.isGoalkeeper && poss.state === 'gkHeld') return this.keeperHands(cmd, time, aim);
    this.heldSince = -1;
    const attacking = hasBall || poss.teamInPossession === self.side || incoming || (loose && ballDist < 2.2);

    // A buffered request is dropped once the simulation has accepted it.
    const b = this.buffered;
    if (b && ((b.kind === 'skill' && self.action === 'skill') || ((b.kind === 'pass' || b.kind === 'shoot') && self.action === 'kick'))) {
      this.buffered = null;
      this.prepared = false;
    }
    if (this.prepared) {
      // Received it after all: the press is played at once, as an ordinary buffered press.
      if (hasBall) this.prepared = false;
      // Someone else got there first (an interception, a teammate), or play stopped.
      else if (s.phase !== 'inPlay' || poss.state === 'controlled' || poss.state === 'gkHeld') this.clearBuffer();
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
      } else if (input.wasPressed('shortPass') || input.wasPressed('throughPass') || input.wasPressed('loftedPass')) {
        // X held with a pass key: a rabona.
        const rabona = hasBall && input.isHeld('trick');
        if (rabona) this.trickUsed = true;
        if (input.wasPressed('shortPass')) intent = this.pass(modifier ? 'driven' : 'ground', aim, teammate, rabona);
        else if (input.wasPressed('throughPass')) intent = this.pass(teammate ? 'loftedThrough' : 'through', aim, false, rabona);
        else intent = this.pass('lofted', aim, false, rabona);
      }
      // Q alone asks a teammate to run; with S the passer runs instead (see pass()).
      if (input.wasPressed('teammate')) cmd.requestTeammateRun = true;

      // Shift + direction: skill moves while in close control.
      const skillPressed = input.wasPressed('skill') || (input.isHeld('skill') && ARROWS.some((a) => input.wasPressed(a)));
      if (!intent && hasBall && skillPressed && this.chargeStart < 0) {
        intent = { kind: 'skill', move: skillFor(self, aim), dir: aim ?? NO_DIRECTION };
      }

      // X: tricks. With a direction (relative to the body): forward = rainbow flick (a
      // sombrero over a close opponent), side = elastico, back = roulette. Tapped alone it is
      // a body feint, on release, so that X + a kick key can still become a rabona.
      if (input.wasPressed('trick')) this.trickUsed = false;
      const trickArrow = input.isHeld('trick') && ARROWS.some((a) => input.wasPressed(a));
      if (!intent && hasBall && aim && (input.wasPressed('trick') || trickArrow) && this.chargeStart < 0) {
        intent = { kind: 'skill', move: trickFor(self, aim), dir: aim };
        this.trickUsed = true;
      }
      if (!intent && hasBall && input.wasReleased('trick') && !this.trickUsed && this.chargeStart < 0) {
        intent = { kind: 'skill', move: 'bodyFeint', dir: NO_DIRECTION };
      }

      // D strikes an airborne ball at once. Shift + D deliberately attempts an overhead kick.
      const air = GameplayConfig.aerial;
      const airborne = loose && !hasBall && ballDist < air.humanRange && s.ball.y > air.minHeight && s.ball.y <= air.headerMaxHeight;
      if (airborne && input.wasPressed('shoot')) {
        const style: ShotStyle = modifier ? 'finesse' : teammate ? 'chip' : 'normal';
        intent = input.isHeld('skill') && s.phase === 'inPlay'
          ? { kind: 'shoot', style: 'normal', power: air.overhead.shotPower, aim, overhead: true }
          : { kind: 'shoot', style, power: air.shotPower, aim };
        this.chargeStart = -1;
      } else if (input.wasPressed('shoot')) {
        this.chargeStart = time;
        this.charge = 0;
        this.chargeRabona = hasBall && input.isHeld('trick');
        if (this.chargeRabona) this.trickUsed = true;
      }
      if (this.chargeStart >= 0) {
        this.charge = Math.min(1, (time - this.chargeStart) / this.shooting.fullChargeTime);
        if (input.wasReleased('shoot') || !input.isHeld('shoot')) {
          const style: ShotStyle = modifier ? 'finesse' : teammate ? 'chip' : 'normal';
          const power = Math.max(this.charge, this.shooting.minPower);
          intent = this.chargeRabona ? { kind: 'shoot', style, power, aim, rabona: true } : { kind: 'shoot', style, power, aim };
          this.chargeStart = -1;
          this.chargeRabona = false;
        }
      }
      if (intent) {
        this.buffered = intent;
        // An overhead kick is a deliberate attempt on this press only (never buffered).
        const overhead = intent.kind === 'shoot' && intent.overhead === true;
        this.prepared = !overhead && coming && (intent.kind === 'pass' || intent.kind === 'shoot');
        // A press for a ball still coming lasts until it arrives; otherwise only briefly.
        const ot = GameplayConfig.oneTouch;
        const hold = overhead ? 0 : this.prepared ? clamp(findInterception(self, s.ball, 6.6).time + ot.holdAfterArrival, BUFFER_TIME, ot.maxHold) : BUFFER_TIME;
        this.bufferedUntil = time + hold;
      } else if (this.prepared && steering && this.buffered?.kind === 'pass') {
        // While it comes, the arrow still picks who the one-touch pass goes to.
        const p = this.buffered;
        this.buffered = this.pass(p.style, aim, p.andRun);
      }
      if (this.buffered && time <= this.bufferedUntil) cmd.action = this.buffered;
      else this.clearBuffer();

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
      this.clearBuffer();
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

  private clearBuffer(): void {
    this.buffered = null;
    this.prepared = false;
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

  /**
   * Which teammate a short pass would reach: the arrow (or, with no arrow, the way the
   * player faces) picks him, and he stays picked unless another is clearly better.
   */
  private updatePreview(s: ControllerContext['snapshot'], self: PlayerSnapshot, active: boolean, aim: Vec2 | null): void {
    if (!active || !this.pitch || s.phase === 'goal') {
      this.previewId = null;
      return;
    }
    // A one-touch pass already chosen stays highlighted until the arrow picks another.
    const b = this.buffered;
    if (this.prepared && !aim && b?.kind === 'pass' && b.targetId !== null) {
      this.previewId = b.targetId;
      return;
    }
    const plan = evaluatePassOptions({
      snapshot: s,
      passer: self,
      aim: aim ?? this.facingAim.set(Math.cos(self.facing), Math.sin(self.facing)),
      style: 'ground',
      attackDirection: s.attackDirection[self.side],
      halfLength: this.pitch.halfLength,
      halfWidth: this.pitch.halfWidth,
      preferId: this.previewId,
    });
    this.previewId = plan?.receiverId ?? null;
    const mate = this.previewId !== null ? s.players[this.previewId] : undefined;
    if (mate) {
      const dir = aim ?? this.facingAim;
      const dx = mate.x - self.x;
      const dz = mate.z - self.z;
      this.previewAlign = (dx * dir.x + dz * dir.z) / (Math.hypot(dx, dz) || 1);
    }
  }

  /** Short passes go to exactly the highlighted teammate (what you see is what you get). */
  private pass(style: PassStyle, aim: Vec2 | null, andRun = false, rabona = false): ActionIntent {
    if (aim) this.aim.copy(aim);
    // Through balls also go to the highlighted runner when he is in the aimed direction;
    // otherwise they look for the best run that way.
    const targetId =
      style === 'ground' || style === 'driven' || ((style === 'through' || style === 'loftedThrough') && this.previewAlign >= 0.3)
        ? this.previewId
        : null;
    const intent = { kind: 'pass', style, aim: aim ? Vec2.from(this.aim) : null, targetId, andRun } as const;
    return rabona ? { ...intent, rabona: true } : intent;
  }
}

/**
 * A loose ball rolling toward him that will pass within reach (a rebound, a pass into his
 * path), as opposed to one merely nearby.
 */
const ballComingTo = (s: MatchSnapshot, self: PlayerSnapshot): boolean => {
  const b = s.ball;
  const rvx = b.vx - self.vx;
  const rvz = b.vz - self.vz;
  const speed = Math.hypot(rvx, rvz);
  if (speed < 1.5 || b.y > GameplayConfig.aerial.headerMaxHeight + 1) return false;
  const dx = self.x - b.x;
  const dz = self.z - b.z;
  const along = (dx * rvx + dz * rvz) / speed;
  if (along <= 0 || along > speed * GameplayConfig.oneTouch.maxHold) return false;
  return Math.abs(dx * rvz - dz * rvx) / speed < GameplayConfig.oneTouch.approachLane;
};

/** X + direction relative to the body: ahead = rainbow flick, back = roulette, side = elastico. */
const trickFor = (self: PlayerSnapshot, aim: Vec2): SkillMove => {
  const along = aim.x * Math.cos(self.facing) + aim.z * Math.sin(self.facing);
  if (along > 0.55) return 'rainbow';
  if (along < -0.4) return 'roulette';
  return 'elastico';
};

/** Direction relative to the body picks the move: ahead = burst, back = drag-back, side = side-step. */
const skillFor = (self: PlayerSnapshot, aim: Vec2 | null): SkillMove => {
  if (!aim) return 'stepOver';
  const along = aim.x * Math.cos(self.facing) + aim.z * Math.sin(self.facing);
  if (along > 0.55) return 'burst';
  if (along < -0.4) return 'dragBack';
  return 'sideStep';
};
