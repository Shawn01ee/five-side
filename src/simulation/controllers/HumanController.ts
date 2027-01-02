import { GameplayConfig } from '../../config/GameplayConfig';
import type { IHumanInput, IScreenDirectionMapper } from '../../domain/interfaces/IHumanInput';
import type { ControllerContext, ControllerKind, IPlayerController } from '../../domain/interfaces/IPlayerController';
import { Vec2, clamp } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import { PlayerCommand, type ActionIntent, type PassStyle, type ShotStyle, type SkillMove } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';
import { evaluatePassOptions } from '../actions/PassingSystem';
import { acrossSign, atTheBall, PenaltyTuning, towards, type GoalSpot } from '../Penalty';
import { meetPass, runToMeet } from '../ai/ReceiveRun';
import { findInterception, passLaneRisk } from '../physics/SpatialQueries';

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
  /**
   * A pass key being held: played on release, a tap with the assisted power, a longer
   * hold with more. Z / Q / Shift count if they were down at any moment of the press.
   */
  private passHold: {
    key: PassKey;
    at: number;
    modifier: boolean;
    teammate: boolean;
    rabona: boolean;
    /** Aim and highlighted receiver as of the last step the key was still down. */
    aim: Vec2 | null;
    previewId: PlayerId | null;
    previewAlign: number;
  } | null = null;
  /** Z / Q seen at any moment while the shot was charging (styles stick even if let go a step early). */
  private shotModifier = false;
  private shotTeammate = false;
  /** The shot being charged is a rabona (Shift was held with D). */
  private chargeRabona = false;
  /** The Shift move just started, which a quick follow-up input can turn into another. */
  private combo: { base: SkillMove; at: number; facing: number; sector: Sector | null } | null = null;
  /** Direction of the input last step, relative to the body (to see a new direction on a stick too). */
  private lastSector: Sector | null = null;
  private previewId: PlayerId | null = null;
  /** How well the highlighted teammate lines up with the stick (1 = straight ahead). */
  private previewAlign = 0;
  private readonly facingAim = new Vec2();
  /** Where the user aims a penalty; null when he is not taking one. */
  private spot: { z: number; y: number } | null = null;
  private lastTime = 0;
  /** Facing a penalty: the dive keys have been up since it began. */
  private diveArmed = false;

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
  /** 0–1 while the shoot key, or a pass key past a tap, is held; else 0 (the HUD power bar). */
  get shotCharge(): number {
    if (this.chargeStart >= 0) return this.charge;
    return this.passHold ? this.passPower : 0;
  }

  private passPower = 0;

  /** A pass or shot pressed for a ball still coming to him, else null. */
  get oneTouchReady(): 'pass' | 'shoot' | null {
    const b = this.buffered;
    return this.prepared && b !== null && (b.kind === 'pass' || b.kind === 'shoot') ? b.kind : null;
  }

  /** The aim of the penalty being taken. */
  get penaltySpot(): GoalSpot | null {
    return this.spot;
  }

  get controlledId(): PlayerId | null {
    return this.playerId;
  }

  onAttach(playerId: PlayerId): void {
    this.playerId = playerId;
    this.buffered = null;
    this.prepared = false;
    this.chargeRabona = false;
    this.combo = null;
    this.passHold = null;
    this.passPower = 0;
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
    const dt = clamp(time - this.lastTime, 0, 0.05);
    this.lastTime = time;

    // Screen-relative movement: the touch stick when in use, else the arrow keys.
    const stick = input.stick?.() ?? null;
    let sx = (input.isHeld('right') ? 1 : 0) - (input.isHeld('left') ? 1 : 0);
    let sy = (input.isHeld('up') ? 1 : 0) - (input.isHeld('down') ? 1 : 0);
    if (stick && stick.x * stick.x + stick.y * stick.y > 0.05) {
      sx = stick.x;
      sy = stick.y;
    }
    const taking = s.phase === 'penalty' && s.restart.takerId === self.id;
    if (!taking) this.spot = null;
    if (taking) return this.takePenalty(cmd, s, self, time, dt, sx, sy);
    if (self.isGoalkeeper && s.possession.ownerId !== self.id && (s.phase === 'penalty' || s.possession.state === 'shot')) return this.facePenalty(cmd, s, self, sx);
    this.diveArmed = false;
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
    // At a restart he looks at the man he would give it to until an arrow says otherwise.
    const mate = this.previewId !== null ? s.players[this.previewId] : undefined;
    if (mate && !aim && hasBall && s.phase !== 'inPlay' && s.phase !== 'penalty') cmd.setFaceTarget(mate.x, mate.z);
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
      // The clock of a kick-in has run out: whatever he is holding goes now.
      const late = hasBall && s.restart.left === 0 && s.restart.takerId === self.id;
      if (input.wasPressed('shortPass') && hasBall && (this.chargeStart >= 0 || shotBackswing)) {
        // D then S: sell the shot, then cut away with the ball.
        intent = { kind: 'skill', move: 'fakeShot', dir: aim ?? NO_DIRECTION };
        this.chargeStart = -1;
      } else if (!this.passHold) {
        const key = PASS_KEYS.find((k) => input.wasPressed(k));
        if (key) {
          this.passHold = { key, at: time, modifier, teammate, rabona: hasBall && input.isHeld('skill'), aim: null, previewId: null, previewAlign: 0 };
        }
      }
      const h = this.passHold;
      if (h && !intent) {
        h.modifier ||= modifier;
        h.teammate ||= teammate;
        h.rabona ||= hasBall && input.isHeld('skill');
        const pc = GameplayConfig.passing;
        const held = time - h.at;
        this.passPower = held <= pc.tapTime ? 0 : clamp((held - pc.tapTime) / pc.fullPowerTime, 0, 1);
        if (input.isHeld(h.key) && !late) {
          // Aim with the arrow while the key is down; a change of arrow in the same instant
          // as letting go does not redirect the pass.
          h.aim = aim ? Vec2.from(aim) : null;
          h.previewId = this.previewId;
          h.previewAlign = this.previewAlign;
        } else {
          // Let go: a tap is the assisted pass, a hold adds power (too much overhits it).
          const power = held <= pc.tapTime ? undefined : this.passPower;
          const pressAim = h.previewId !== null || h.aim ? h.aim : aim;
          if (h.previewId !== null || h.aim) {
            this.previewId = h.previewId;
            this.previewAlign = h.previewAlign;
          }
          if (h.key === 'shortPass') {
            intent = this.pass(h.modifier ? 'driven' : 'ground', pressAim, h.teammate, h.rabona, power);
            if (!h.modifier && intent.kind === 'pass' && this.overTheWall(s, self)) intent = { ...intent, style: 'lofted' };
          }
          else if (h.key === 'throughPass') intent = this.pass(h.teammate ? 'loftedThrough' : 'through', pressAim, false, h.rabona, power);
          else intent = this.pass('lofted', pressAim, false, h.rabona, power);
          this.passHold = null;
          this.passPower = 0;
        }
      }
      // Q alone asks a teammate to run; with S the passer runs instead (see pass()).
      if (input.wasPressed('teammate')) cmd.requestTeammateRun = true;

      // Shift: every skill move. Shift + direction (relative to the body) starts one; a quick
      // follow-up turns it into the trick that grows out of it, the way the real moves are done:
      //   side-step, then the other side  -> elastico (out one way, snapped back)
      //   drag-back, then a side          -> roulette (spin away round the ball)
      //   drag-back, then forward         -> rainbow flick (a sombrero over a close defender)
      //   step-over, then Shift again     -> body feint
      // Shift + forward into a defender right in front is a nutmeg; Shift + a kick key a rabona.
      const skillHeld = input.isHeld('skill');
      if (this.combo && time - this.combo.at > COMBO_WINDOW) this.combo = null;
      const sector = sectorOf(aim, this.combo ? this.combo.facing : self.facing);
      const newDirection = sector !== null && (sector !== this.lastSector || ARROWS.some((a) => input.wasPressed(a)));
      this.lastSector = sector;
      if (!intent && hasBall && this.chargeStart < 0 && this.combo) {
        const base = this.combo.base;
        let next: SkillMove | null = null;
        let dir: Vec2 = aim ?? NO_DIRECTION;
        if (base === 'stepOver' && input.wasPressed('skill')) next = 'bodyFeint';
        else if (skillHeld && newDirection && aim && sector) {
          const sideways = sector === 'left' || sector === 'right';
          if (base === 'sideStep' && sideways && sector !== this.combo.sector) next = 'elastico';
          else if (base === 'dragBack' && sideways) next = 'roulette';
          else if (base === 'dragBack' && sector === 'fwd') {
            next = 'rainbow';
            dir = new Vec2(Math.cos(this.combo.facing), Math.sin(this.combo.facing));
          }
        }
        if (next) {
          intent = { kind: 'skill', move: next, dir, from: base };
          this.combo = null;
        }
      }
      const skillPressed = input.wasPressed('skill') || (skillHeld && ARROWS.some((a) => input.wasPressed(a)));
      if (!intent && hasBall && skillPressed && this.chargeStart < 0 && !this.combo) {
        const move = skillFor(self, aim);
        intent = { kind: 'skill', move, dir: aim ?? NO_DIRECTION };
        this.combo = { base: move, at: time, facing: self.facing, sector: sectorOf(aim, self.facing) };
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
        this.chargeRabona = hasBall && skillHeld;
        this.shotModifier = false;
        this.shotTeammate = false;
      }
      if (this.chargeStart >= 0) {
        this.charge = Math.min(1, (time - this.chargeStart) / this.shooting.fullChargeTime);
        this.shotModifier ||= modifier;
        this.shotTeammate ||= teammate;
        if (late || input.wasReleased('shoot') || !input.isHeld('shoot')) {
          const style: ShotStyle = this.shotModifier ? 'finesse' : this.shotTeammate ? 'chip' : 'normal';
          const power = Math.max(this.charge, this.shooting.minPower);
          const rabona = this.chargeRabona || (hasBall && skillHeld);
          intent = rabona ? { kind: 'shoot', style, power, aim, rabona: true } : { kind: 'shoot', style, power, aim };
          this.chargeStart = -1;
          this.chargeRabona = false;
        }
      }
      if (late && !intent && !this.buffered && self.action === 'none') intent = this.pass(this.overTheWall(s, self) ? 'lofted' : 'ground', aim);
      if (intent) {
        this.buffered = intent;
        // An overhead kick is a deliberate attempt on this press only (never buffered).
        const overhead = intent.kind === 'shoot' && intent.overhead === true;
        this.prepared = !overhead && coming && (intent.kind === 'pass' || intent.kind === 'shoot');
        // A press for a ball still coming lasts until it arrives; otherwise only briefly.
        const ot = GameplayConfig.oneTouch;
        const hold = overhead ? 0 : this.prepared ? clamp(findInterception(self, s.ball, 6.6).time + ot.holdAfterArrival, BUFFER_TIME, ot.maxHold) : loose && !hasBall && ballDist < air.humanRange && s.ball.y > air.minHeight ? air.patience : BUFFER_TIME;
        this.bufferedUntil = time + hold;
      } else if (this.prepared && steering && this.buffered?.kind === 'pass') {
        // While it comes, the arrow still picks who the one-touch pass goes to.
        const p = this.buffered;
        this.buffered = this.pass(p.style, aim, p.andRun, false, p.power);
      }
      if (this.buffered && time <= this.bufferedUntil) cmd.action = this.buffered;
      else this.clearBuffer();

      // A pass played to us: run to meet it automatically; the arrow only chooses
      // where the first touch takes the ball (so a held direction never runs the
      // receiver away from the pass).
      if (incoming) {
        if (steering) cmd.touchDir.copy(cmd.move);
        runToMeet(self, meetPass(s, self, s.ball), cmd);
        cmd.setFaceTarget(s.ball.x, s.ball.z);
      }
    } else {
      this.chargeStart = -1;
      this.passHold = null;
      this.passPower = 0;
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

  /** From the spot: the arrows move the aim over the goal, D builds the power and lets go. Q + D is a chip down the middle. */
  private takePenalty(cmd: PlayerCommand, s: MatchSnapshot, self: PlayerSnapshot, time: number, dt: number, sx: number, sy: number): PlayerCommand {
    const { input, pitch } = this;
    const t = PenaltyTuning;
    const goalSign = s.attackDirection[self.side];
    const goalX = goalSign * (pitch?.halfLength ?? 20);
    const { goalWidth, goalHeight } = GameplayConfig.pitch;
    const reach = goalWidth / 2 - t.aimMargin;
    if (!this.spot) {
      this.spot = { z: 0, y: t.startHeight };
      this.chargeStart = -1;
      this.clearBuffer();
    }
    const { spot } = this;
    if (!this.buffered) {
      spot.z = clamp(spot.z + sx * acrossSign('taker', goalSign) * t.aimSpeedAcross * dt, -reach, reach);
      spot.y = clamp(spot.y + sy * t.aimSpeedUp * dt, t.aimMargin, goalHeight - t.aimMargin);
    }
    cmd.setFaceTarget(goalX, spot.z);
    if (self.action === 'kick') {
      this.clearBuffer();
      return cmd;
    }
    const running = this.buffered !== null;
    if (!running && input.wasPressed('shoot')) {
      this.chargeStart = time;
      this.charge = 0;
      this.shotTeammate = false;
    }
    if (this.chargeStart >= 0) {
      this.charge = Math.min(1, (time - this.chargeStart) / t.chargeTime);
      this.shotTeammate ||= input.isHeld('teammate');
      if (!input.isHeld('shoot')) {
        const chip = this.shotTeammate;
        const to = towards(s.ball, goalX, spot);
        this.buffered = {
          kind: 'shoot', style: chip ? 'chip' : 'normal', power: Math.max(this.charge, this.shooting.minPower), aim: new Vec2(to.x, to.z),
          spot: chip ? { z: 0, y: goalHeight * 0.62 } : { z: spot.z, y: spot.y },
        };
        this.chargeStart = -1;
      }
    }
    // Let go: the aim is set, and he runs up and strikes it.
    if (!this.buffered) return cmd;
    if (atTheBall(self, s.ball)) cmd.action = this.buffered;
    else {
      cmd.move.set(s.ball.x - self.x, s.ball.z - self.z).normalize();
      cmd.precise = true; // a measured run, his body to the goal
    }
    return cmd;
  }

  /** On the line: a direction and D (or A or S), in either order, is a dive that way. */
  private facePenalty(cmd: PlayerCommand, s: MatchSnapshot, self: PlayerSnapshot, sx: number): PlayerCommand {
    const { input } = this;
    const t = PenaltyTuning;
    const goalSign = -s.attackDirection[self.side] as 1 | -1;
    cmd.setFaceTarget(s.ball.x, s.ball.z);
    this.chargeStart = -1;
    this.clearBuffer();
    const asked = Math.abs(sx) > 0.3 && (input.isHeld('shoot') || input.isHeld('loftedPass') || input.isHeld('shortPass'));
    // Keys still down from the play before the whistle do not count.
    if (!asked) this.diveArmed = true;
    if (!asked || !this.diveArmed || self.action !== 'none') return cmd;
    this.diveArmed = false;
    const side = Math.sign(sx) * acrossSign('keeper', goalSign);
    cmd.action = { kind: 'dive', target: new Vec2(self.x, self.z + side * t.diveAcross), height: t.diveHeight };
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
      // At a restart with no arrow held, the open man, not whoever stands where the taker happens to look.
      aim: aim ?? (s.phase === 'inPlay' ? this.facingAim.set(Math.cos(self.facing), Math.sin(self.facing)) : null),
      style: 'ground',
      attackDirection: s.attackDirection[self.side],
      halfLength: this.pitch.halfLength,
      halfWidth: this.pitch.halfWidth,
      preferId: this.previewId,
    });
    this.previewId = plan?.receiverId ?? null;
    const mate = this.previewId !== null ? s.players[this.previewId] : undefined;
    if (mate) {
      // Picked for being open, not for a direction: he is the one, wherever he stands.
      const dir = aim ?? (s.phase === 'inPlay' ? this.facingAim : null);
      const dx = mate.x - self.x;
      const dz = mate.z - self.z;
      this.previewAlign = dir ? (dx * dir.x + dz * dir.z) / (Math.hypot(dx, dz) || 1) : 1;
    }
  }

  /**
   * A restart to a teammate with an opponent standing in the way: along the ground it would only
   * hit him, so the same key lifts it over.
   */
  private overTheWall(s: MatchSnapshot, self: PlayerSnapshot): boolean {
    const mate = this.previewId !== null ? s.players[this.previewId] : undefined;
    if (!mate || s.phase === 'inPlay' || s.phase === 'kickOff') return false;
    const { liftDistance, liftRisk } = GameplayConfig.passing;
    if (Math.hypot(mate.x - self.x, mate.z - self.z) < liftDistance) return false;
    const opponents = s.players.filter((o) => o.side !== self.side && !o.sentOff);
    return passLaneRisk(self, mate, 11, opponents, false) > liftRisk;
  }

  /** Passes to a man go to exactly the highlighted teammate (what you see is what you get). */
  private pass(style: PassStyle, aim: Vec2 | null, andRun = false, rabona = false, power?: number): ActionIntent {
    if (aim) this.aim.copy(aim);
    // Through balls also go to the highlighted runner when he is in the aimed direction;
    // otherwise they look for the best run that way.
    const targetId =
      style === 'ground' || style === 'driven' || style === 'lofted' || ((style === 'through' || style === 'loftedThrough') && this.previewAlign >= 0.3)
        ? this.previewId
        : null;
    const intent = { kind: 'pass', style, aim: aim ? Vec2.from(this.aim) : null, targetId, andRun, ...(power !== undefined ? { power } : {}) } as const;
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

type PassKey = 'shortPass' | 'throughPass' | 'loftedPass';
const PASS_KEYS: readonly PassKey[] = ['shortPass', 'throughPass', 'loftedPass'];

/** How long after a Shift move a follow-up input can still turn it into a trick (s). */
const COMBO_WINDOW = 0.32;

type Sector = 'fwd' | 'back' | 'left' | 'right';

/** Which way an input points relative to a body heading (the same split as skillFor). */
const sectorOf = (aim: Vec2 | null, facing: number): Sector | null => {
  if (!aim) return null;
  const fx = Math.cos(facing);
  const fz = Math.sin(facing);
  const along = aim.x * fx + aim.z * fz;
  if (along > 0.55) return 'fwd';
  if (along < -0.4) return 'back';
  // The body's right is (-sin, cos).
  return -aim.x * fz + aim.z * fx >= 0 ? 'right' : 'left';
};

/** Direction relative to the body picks the move: ahead = burst, back = drag-back, side = side-step. */
const skillFor = (self: PlayerSnapshot, aim: Vec2 | null): SkillMove => {
  if (!aim) return 'stepOver';
  const along = aim.x * Math.cos(self.facing) + aim.z * Math.sin(self.facing);
  if (along > 0.55) return 'burst';
  if (along < -0.4) return 'dragBack';
  return 'sideStep';
};
