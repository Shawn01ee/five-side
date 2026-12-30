import type { PlayStyleId } from '../rules/PlayStyleTraits';
import { ActionStateMachine, type ActionEvent, type KickIntent, type PhaseTimings, type ReadonlyActionState } from '../components/ActionStateMachine';
import { PlayerMovement, type MovementParams } from '../components/PlayerMovement';
import { Stamina } from '../components/Stamina';
import type { ControllerContext, IPlayerController } from '../interfaces/IPlayerController';
import type { ReadonlyVec2 } from '../math/Vec';
import type { KickKind } from '../models/MatchSnapshot';
import type { PlayerAttributes } from '../models/PlayerAttributes';
import type { PlayerCommand, SkillMove } from '../models/PlayerCommand';
import type { PlayerIdentity } from '../models/PlayerIdentity';
import type { CelebrationStyle, PlayerId, TeamSide } from '../models/Types';

export interface PlayerParams {
  readonly id: PlayerId;
  readonly side: TeamSide;
  readonly identity: PlayerIdentity;
  readonly attributes: PlayerAttributes;
  /** The play style (signature trait and synergies); absent = hand-edited ratings only. */
  readonly playStyle?: PlayStyleId;
  /** The AI controller this player returns to whenever the human lets go of it. */
  readonly defaultController: IPlayerController;
}

/**
 * A footballer, composed of identity, attributes, movement, stamina, an action state
 * machine and a swappable controller (composition over inheritance). Goalkeepers are
 * the same entity with a different controller and role.
 */
export class Player {
  readonly id: PlayerId;
  readonly side: TeamSide;
  readonly identity: PlayerIdentity;
  readonly attributes: PlayerAttributes;
  readonly playStyle: PlayStyleId;

  private readonly movement = new PlayerMovement();
  private readonly staminaComponent = new Stamina();
  private readonly actions = new ActionStateMachine();
  private readonly defaultController: IPlayerController;
  private activeController: IPlayerController;
  private _sprinting = false;
  private _sentOff = false;

  constructor(params: PlayerParams) {
    this.id = params.id;
    this.side = params.side;
    this.identity = params.identity;
    this.attributes = params.attributes;
    this.playStyle = params.playStyle ?? 'custom';
    this.defaultController = params.defaultController;
    this.activeController = params.defaultController;
    this.activeController.onAttach(this.id);
  }

  // --- read-only state --------------------------------------------------------
  get position(): ReadonlyVec2 {
    return this.movement.position;
  }
  get velocity(): ReadonlyVec2 {
    return this.movement.velocity;
  }
  get facing(): number {
    return this.movement.facing;
  }
  get speed(): number {
    return this.movement.speed;
  }
  get stamina(): number {
    return this.staminaComponent.level;
  }
  get sprinting(): boolean {
    return this._sprinting;
  }
  get action(): ReadonlyActionState {
    return this.actions;
  }
  get isGoalkeeper(): boolean {
    return this.identity.isGoalkeeper;
  }
  get controller(): IPlayerController {
    return this.activeController;
  }
  get isHumanControlled(): boolean {
    return this.activeController.kind === 'human';
  }

  // --- control (strategy swap) ---------------------------------------------------
  decide(context: ControllerContext): PlayerCommand {
    return this.activeController.decide(context);
  }

  /** Swaps the driving controller without touching physical or gameplay state. */
  assignController(controller: IPlayerController): void {
    if (controller === this.activeController) return;
    this.activeController.onDetach();
    this.activeController = controller;
    controller.onAttach(this.id);
  }

  restoreDefaultController(): void {
    this.assignController(this.defaultController);
  }

  // --- movement ---------------------------------------------------------------
  move(desiredVelocity: ReadonlyVec2, params: MovementParams, dt: number, sprinting: boolean): void {
    this._sprinting = sprinting;
    this.movement.steer(desiredVelocity, params, dt);
  }

  /** Imposed motion during lunges, slides, dives and stumbles. */
  drive(velocityX: number, velocityZ: number, dt: number): void {
    this._sprinting = false;
    this.movement.drive(velocityX, velocityZ, dt);
  }

  turnToward(heading: number, turnRate: number, dt: number): void {
    this.movement.turnToward(heading, turnRate, dt);
  }

  faceMovement(turnRate: number, dt: number): void {
    this.movement.faceVelocity(turnRate, dt);
  }

  displace(dx: number, dz: number): void {
    this.movement.displace(dx, dz);
  }

  confine(minX: number, maxX: number, minZ: number, maxZ: number): void {
    this.movement.clamp(minX, maxX, minZ, maxZ);
  }

  placeAt(x: number, z: number, facing: number): void {
    this.movement.teleport(x, z, facing);
    this.actions.cancel();
    this._sprinting = false;
  }

  /** Shown a red card: out of the match, waiting at (x, z) beyond the boards, in no contest. */
  get sentOff(): boolean {
    return this._sentOff;
  }

  sendOff(x: number, z: number): void {
    this._sentOff = true;
    this.placeAt(x, z, 0);
    this.restoreDefaultController();
  }

  /** Back on: no longer sent off (the caller places him on the pitch). */
  returnToPlay(): void {
    this._sentOff = false;
  }

  // --- stamina ----------------------------------------------------------------
  consumeStamina(amount: number): void {
    this.staminaComponent.consume(amount);
  }

  recoverStamina(amount: number): void {
    this.staminaComponent.recover(amount);
  }

  refillStamina(): void {
    this.staminaComponent.refill();
  }

  // --- actions ----------------------------------------------------------------
  canStartAction(): boolean {
    return !this.actions.isBusy;
  }

  startKick(intent: KickIntent, kickKind: KickKind, dirX: number, dirZ: number, windup: number, followThrough: number, rabona = false): boolean {
    if (!this.canStartAction()) return false;
    this.actions.startKick(intent, kickKind, dirX, dirZ, windup, followThrough, rabona);
    return true;
  }

  startTackle(slide: boolean, dirX: number, dirZ: number, speed: number, timings: PhaseTimings): boolean {
    if (!this.canStartAction()) return false;
    this.actions.startTackle(slide, dirX, dirZ, speed, timings);
    return true;
  }

  startDive(dirX: number, dirZ: number, speed: number, height: number, timings: PhaseTimings): boolean {
    if (!this.canStartAction()) return false;
    this.actions.startDive(dirX, dirZ, speed, height, timings);
    return true;
  }

  /** Mid-dive he adjusts to the ball (see `ActionStateMachine.steerDive`). */
  steerDive(height: number, share: number, stop: boolean): void {
    this.actions.steerDive(height, share, stop);
  }

  startSkill(move: SkillMove, dirX: number, dirZ: number, timings: PhaseTimings): boolean {
    if (!this.canStartAction()) return false;
    this.actions.startSkill(move, dirX, dirZ, timings);
    return true;
  }

  stumble(duration: number): void {
    this.actions.startStumble(duration);
  }

  celebrate(style: CelebrationStyle, dirX: number, dirZ: number, speed: number, run: number, recover: number): void {
    this.actions.startCelebrate(style, dirX, dirZ, speed, run, recover);
  }

  cancelAction(): void {
    this.actions.cancel();
  }

  updateAction(dt: number): ActionEvent {
    return this.actions.update(dt);
  }
}
