import type { ControlAction } from '../domain/interfaces/IHumanInput';
import type { SystemCommand } from '../infrastructure/InputManager';
import { el } from './dom';

/** What the touch overlay drives: the same logical input the keyboard feeds. */
export interface TouchInputSink {
  setStick(x: number, y: number): void;
  clearStick(): void;
  pressAction(action: ControlAction): void;
  releaseAction(action: ControlAction): void;
  triggerSystem(command: SystemCommand): void;
}

interface ButtonSpec {
  readonly action: ControlAction;
  readonly cls: string;
  /** Label with the ball, and while defending. */
  readonly attack: string;
  readonly defend: string;
  readonly keeper?: string;
}

const BUTTONS: readonly ButtonSpec[] = [
  { action: 'sprint', cls: 'b-dash', attack: '대시', defend: '대시' },
  { action: 'shortPass', cls: 'b-pass', attack: '패스', defend: '전환', keeper: '굴리기' },
  { action: 'shoot', cls: 'b-shoot', attack: '슛', defend: '태클', keeper: '롱킥' },
  { action: 'throughPass', cls: 'b-through', attack: '스루', defend: '키퍼', keeper: '스루' },
  { action: 'loftedPass', cls: 'b-lob', attack: '로빙', defend: '슬라이딩', keeper: '롱킥' },
  { action: 'skill', cls: 'b-skill', attack: '스킬', defend: '' },
  { action: 'trick', cls: 'b-trick', attack: '트릭', defend: '' },
  { action: 'precise', cls: 'b-ctrl', attack: '컨트롤', defend: '견제' },
];

export type TouchContext = 'attack' | 'defend' | 'keeper';

/**
 * On-screen controls for phones and tablets, in the layout of mobile football games:
 * a floating stick on the left half of the screen, action buttons on the right, and a
 * pause button. Every control drives the same logical actions as the keyboard, so the
 * game itself does not know which device is in use. Created only on touch-first devices
 * (no hover, coarse pointer); PCs never see it.
 */
export class TouchControls {
  readonly root = el('div', 'touch hidden');
  private readonly zone = el('div', 't-zone');
  private readonly base = el('div', 't-stick');
  private readonly knob = el('div', 't-knob');
  private readonly labels: Array<{ spec: ButtonSpec; label: HTMLElement; button: HTMLElement }> = [];
  private stickPointer: number | null = null;
  private originX = 0;
  private originY = 0;
  private context: TouchContext = 'attack';
  private readonly buttonPointers = new Map<number, ControlAction>();

  constructor(
    parent: HTMLElement,
    private readonly sink: TouchInputSink,
  ) {
    this.base.append(this.knob);
    this.zone.append(this.base);
    const pad = el('div', 't-pad');
    for (const spec of BUTTONS) {
      const button = el('button', `t-btn ${spec.cls}`);
      button.type = 'button';
      const label = el('span', '', spec.attack);
      button.append(label);
      this.bindButton(button, spec.action);
      pad.append(button);
      this.labels.push({ spec, label, button });
    }
    const pause = el('button', 't-pause', 'Ⅱ');
    pause.type = 'button';
    pause.setAttribute('aria-label', '일시정지');
    pause.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.sink.triggerSystem('pause');
    });
    const rotate = el('div', 't-rotate', '가로로 돌려서 플레이하세요');
    this.root.append(this.zone, pad, pause, rotate);
    parent.append(this.root);

    this.zone.addEventListener('pointerdown', this.onStickDown);
    this.zone.addEventListener('pointermove', this.onStickMove);
    this.zone.addEventListener('pointerup', this.onStickUp);
    this.zone.addEventListener('pointercancel', this.onStickUp);
  }

  /** Touch-first device (phone/tablet), as opposed to a PC with a mouse or trackpad. */
  static supported(win: Window): boolean {
    return win.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? false;
  }

  set visible(value: boolean) {
    this.root.classList.toggle('hidden', !value);
    if (!value) this.releaseAll();
  }

  /** Relabels the buttons for attacking, defending or the keeper holding the ball. */
  setContext(context: TouchContext): void {
    if (context === this.context) return;
    this.context = context;
    for (const { spec, label, button } of this.labels) {
      const text = context === 'keeper' ? (spec.keeper ?? '') : context === 'defend' ? spec.defend : spec.attack;
      label.textContent = text;
      button.classList.toggle('idle', text === '');
    }
  }

  dispose(): void {
    this.releaseAll();
    this.root.remove();
  }

  private bindButton(button: HTMLElement, action: ControlAction): void {
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      button.setPointerCapture?.(e.pointerId);
      button.classList.add('down');
      this.buttonPointers.set(e.pointerId, action);
      this.sink.pressAction(action);
    });
    const up = (e: PointerEvent): void => {
      if (this.buttonPointers.get(e.pointerId) !== action) return;
      this.buttonPointers.delete(e.pointerId);
      button.classList.remove('down');
      this.sink.releaseAction(action);
    };
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // --- Floating stick: it appears where the thumb lands on the left half. ---

  private readonly onStickDown = (e: PointerEvent): void => {
    if (this.stickPointer !== null) return;
    e.preventDefault();
    this.zone.setPointerCapture?.(e.pointerId);
    this.stickPointer = e.pointerId;
    const r = this.zone.getBoundingClientRect();
    this.originX = e.clientX;
    this.originY = e.clientY;
    this.base.style.left = `${e.clientX - r.left}px`;
    this.base.style.top = `${e.clientY - r.top}px`;
    this.base.classList.add('live');
    this.moveKnob(0, 0);
  };

  private readonly onStickMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickPointer) return;
    e.preventDefault();
    const radius = this.base.clientWidth * 0.5 || 60;
    let dx = e.clientX - this.originX;
    let dy = e.clientY - this.originY;
    const d = Math.hypot(dx, dy);
    if (d > radius) {
      // Drag the base along so a long swipe never runs out of stick.
      const pull = d - radius;
      this.originX += (dx / d) * pull;
      this.originY += (dy / d) * pull;
      const r = this.zone.getBoundingClientRect();
      this.base.style.left = `${this.originX - r.left}px`;
      this.base.style.top = `${this.originY - r.top}px`;
      dx = e.clientX - this.originX;
      dy = e.clientY - this.originY;
    }
    this.moveKnob(dx, dy);
    const dead = radius * 0.12;
    if (Math.hypot(dx, dy) < dead) this.sink.clearStick();
    else this.sink.setStick(dx / radius, -dy / radius);
  };

  private readonly onStickUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.base.classList.remove('live');
    this.moveKnob(0, 0);
    this.sink.clearStick();
  };

  private moveKnob(dx: number, dy: number): void {
    this.knob.style.transform = `translate(calc(-50% + ${Math.round(dx)}px), calc(-50% + ${Math.round(dy)}px))`;
  }

  private releaseAll(): void {
    for (const action of this.buttonPointers.values()) this.sink.releaseAction(action);
    this.buttonPointers.clear();
    for (const { button } of this.labels) button.classList.remove('down');
    this.stickPointer = null;
    this.base.classList.remove('live');
    this.sink.clearStick();
  }
}
