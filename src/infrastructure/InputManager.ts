import type { ControlAction, IHumanInput } from '../domain/interfaces/IHumanInput';

export type SystemCommand = 'pause' | 'camera' | 'tacticalOn' | 'tacticalOff' | 'debug' | 'renderMode' | 'confirm' | 'mute';

export type KeyBindings = Readonly<Record<ControlAction, readonly string[]>>;

/** Classic football keyboard layout: arrows move, S/W/A/D are the football actions. */
export const DefaultBindings: KeyBindings = {
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  sprint: ['KeyE'],
  precise: ['KeyC'],
  shortPass: ['KeyS'],
  throughPass: ['KeyW'],
  loftedPass: ['KeyA'],
  shoot: ['KeyD'],
  teammate: ['KeyQ'],
  modifier: ['KeyZ'],
  skill: ['ShiftLeft', 'ShiftRight'],
};

const SYSTEM_KEYS: Readonly<Record<string, SystemCommand>> = {
  Escape: 'pause',
  KeyV: 'camera',
  F3: 'debug',
  F4: 'renderMode',
  Space: 'confirm',
  KeyM: 'mute',
};

const isTextField = (target: EventTarget | null): boolean => {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
};

/**
 * Keyboard input. Browser events are collected as they arrive, then handed to the
 * simulation one fixed step at a time: `beginStep()` publishes the presses/releases
 * since the previous step, so an edge is seen by exactly one step no matter how many
 * steps run per frame. Auto-repeat is ignored; focus loss releases everything.
 */
export class InputManager implements IHumanInput {
  private readonly held = new Set<ControlAction>();
  private pendingPressed = new Set<ControlAction>();
  private pendingReleased = new Set<ControlAction>();
  private stepPressed = new Set<ControlAction>();
  private stepReleased = new Set<ControlAction>();
  private readonly codeToAction = new Map<string, ControlAction>();
  private readonly pressedCodes = new Set<string>();
  private systemHandler: ((command: SystemCommand) => void) | null = null;
  private _enabled = true;
  /** Actions held by on-screen touch buttons (kept apart from keyboard key codes). */
  private readonly touchHeld = new Set<ControlAction>();
  // A flick and release can both happen between two simulation steps. Keep
  // the modifier for exactly the step that consumes the release.
  private pendingModifier: ControlAction | null = null;
  private stepModifier: ControlAction | null = null;
  private readonly stickValue = { x: 0, y: 0 };
  private stickActive = false;

  constructor(
    private readonly target: Window,
    bindings: KeyBindings = DefaultBindings,
  ) {
    this.setBindings(bindings);
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  /** Gameplay keys are ignored while menus are open. */
  set enabled(value: boolean) {
    this._enabled = value;
    if (!value) this.releaseAll();
  }

  get enabled(): boolean {
    return this._enabled;
  }

  onSystem(handler: (command: SystemCommand) => void): void {
    this.systemHandler = handler;
  }

  /** Remaps controls (e.g. from a settings screen). */
  setBindings(bindings: KeyBindings): void {
    this.codeToAction.clear();
    for (const [action, codes] of Object.entries(bindings) as Array<[ControlAction, readonly string[]]>) {
      for (const code of codes) this.codeToAction.set(code, action);
    }
    this.releaseAll();
  }

  /** Publishes input edges gathered since the previous simulation step. */
  beginStep(): void {
    this.stepModifier = this.pendingModifier;
    this.pendingModifier = null;
    const pressed = this.stepPressed;
    const released = this.stepReleased;
    pressed.clear();
    released.clear();
    this.stepPressed = this.pendingPressed;
    this.stepReleased = this.pendingReleased;
    this.pendingPressed = pressed;
    this.pendingReleased = released;
  }

  isHeld(action: ControlAction): boolean {
    return this.held.has(action) || action === this.stepModifier;
  }

  wasPressed(action: ControlAction): boolean {
    return this.stepPressed.has(action);
  }

  wasReleased(action: ControlAction): boolean {
    return this.stepReleased.has(action);
  }

  stick(): { readonly x: number; readonly y: number } | null {
    return this.stickActive ? this.stickValue : null;
  }

  // --- Touch controls feed the same logical input as the keyboard. ---

  /** Virtual stick (screen space, y up); length is clamped to 1. */
  setStick(x: number, y: number): void {
    if (!this._enabled) return;
    const len = Math.hypot(x, y);
    const k = len > 1 ? 1 / len : 1;
    this.stickValue.x = x * k;
    this.stickValue.y = y * k;
    this.stickActive = true;
  }

  clearStick(): void {
    this.stickActive = false;
    this.stickValue.x = 0;
    this.stickValue.y = 0;
  }

  pressAction(action: ControlAction): void {
    if (!this._enabled || this.touchHeld.has(action)) return;
    this.touchHeld.add(action);
    if (!this.held.has(action)) {
      this.held.add(action);
      this.pendingPressed.add(action);
    }
  }

  releaseAction(action: ControlAction, modifier?: ControlAction): void {
    if (!this.touchHeld.delete(action)) return;
    for (const code of this.pressedCodes) if (this.codeToAction.get(code) === action) return;
    if (this.held.delete(action)) {
      this.pendingReleased.add(action);
      if (modifier) this.pendingModifier = modifier;
    }
  }

  /** On-screen system buttons (pause on mobile). */
  triggerSystem(command: SystemCommand): void {
    this.systemHandler?.(command);
  }

  /** Releases every held key (focus loss, pause). */
  releaseAll(): void {
    for (const action of this.held) this.pendingReleased.add(action);
    this.held.clear();
    this.pressedCodes.clear();
    this.touchHeld.clear();
    this.pendingModifier = this.stepModifier = null;
    this.clearStick();
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (isTextField(e.target)) return;
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) this.systemHandler?.('tacticalOn');
      return;
    }
    const system = SYSTEM_KEYS[e.code];
    if (system) {
      e.preventDefault();
      if (!e.repeat) this.systemHandler?.(system);
      return;
    }
    const action = this.codeToAction.get(e.code);
    if (!action) return;
    e.preventDefault();
    if (e.repeat || !this._enabled || this.pressedCodes.has(e.code)) return;
    this.pressedCodes.add(e.code);
    if (!this.held.has(action)) {
      this.held.add(action);
      this.pendingPressed.add(action);
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      this.systemHandler?.('tacticalOff');
      return;
    }
    const action = this.codeToAction.get(e.code);
    if (!action || !this.pressedCodes.delete(e.code)) return;
    // Another key bound to the same action may still be down.
    for (const code of this.pressedCodes) if (this.codeToAction.get(code) === action) return;
    if (this.held.delete(action)) this.pendingReleased.add(action);
  };

  private readonly onBlur = (): void => {
    this.releaseAll();
    this.systemHandler?.('tacticalOff');
  };
}
