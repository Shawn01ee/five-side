import { el } from './dom';
import { bindingOf, PadPress, TOUCH_PAD, type PadInput, type PadSlot, type TouchContext } from './TouchPad';
import { tr } from '../i18n/Language';

export type { TouchContext } from './TouchPad';

export interface TouchInputSink extends PadInput {
  setStick(x: number, y: number): void;
  clearStick(): void;
}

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
  private readonly buttons: HTMLButtonElement[] = [];
  private stickPointer: number | null = null;
  private originX = 0;
  private originY = 0;
  private context: TouchContext = 'attack';
  private readonly presses = new Map<number, { button: HTMLButtonElement; slot: PadSlot; press: PadPress }>();

  constructor(
    parent: HTMLElement,
    private readonly sink: TouchInputSink,
  ) {
    this.base.append(this.knob);
    this.zone.append(this.base);
    const pad = el('div', 't-pad');
    for (const slot of TOUCH_PAD) {
      const button = el('button', 't-btn ' + slot.cls);
      button.type = 'button';
      this.buttons.push(button);
      this.bindButton(button, slot);
      pad.append(button);
    }
    this.updateLabels();
    const pause = el('button', 't-pause', 'Ⅱ');
    pause.type = 'button';
    pause.setAttribute('aria-label', tr('일시정지', 'Pause'));
    // Opening the menu on primary pointerdown sends the following click
    // through to RESUME. A second finger holding the stick won't emit a click.
    pause.addEventListener('click', () => this.sink.triggerSystem('pause'));
    pause.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) return;
      e.preventDefault();
      this.sink.triggerSystem('pause');
    });
    const rotate = el('div', 't-rotate', tr('가로로 돌려서 플레이하세요', 'Rotate your phone to landscape to play'));
    this.root.append(this.zone, pad, pause, rotate);
    parent.append(this.root);

    this.zone.addEventListener('pointerdown', this.onStickDown);
    this.zone.addEventListener('pointermove', this.onStickMove);
    this.zone.addEventListener('pointerup', this.onStickUp);
    this.zone.addEventListener('pointercancel', this.onStickUp);
    this.zone.addEventListener('lostpointercapture', this.onStickUp);
    window.addEventListener('blur', this.releaseAll);
  }

  /** Touch-first device (phone/tablet), as opposed to a PC with a mouse or trackpad. */
  static supported(win: Window): boolean {
    return win.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? false;
  }

  set visible(value: boolean) {
    this.root.classList.toggle('hidden', !value);
    if (!value) this.releaseAll();
  }

  /** Relabels the buttons for attacking, defending, the keeper holding the ball, or a penalty. */
  setContext(context: TouchContext): void {
    if (context === this.context) return;
    // Don't turn a pending through ball into a keeper rush after losing the ball.
    for (const [id, { press, slot }] of this.presses) {
      if (!press.continueSprint(bindingOf(slot, context))) this.finish(id, true);
    }
    this.context = context;
    this.updateLabels();
  }

  private updateLabels(): void {
    this.buttons.forEach((button, i) => {
      const binding = bindingOf(TOUCH_PAD[i]!, this.context);
      button.classList.toggle('idle', !TOUCH_PAD[i]![this.context]);
      button.textContent = binding.label;
      button.classList.toggle('flick-up', !!binding.up);
      button.classList.toggle('flick-down', !!binding.down);
      button.classList.toggle('flick-left', !!binding.left);
    });
  }

  dispose(): void {
    window.removeEventListener('blur', this.releaseAll);
    this.releaseAll();
    this.root.remove();
  }

  private bindButton(button: HTMLButtonElement, slot: PadSlot): void {
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (button.classList.contains('down')) return;
      button.setPointerCapture(e.pointerId);
      button.classList.add('down');
      const threshold = Math.min(24, Math.max(15, button.clientWidth * 0.30));
      const press = new PadPress(this.sink, bindingOf(slot, this.context), e.clientX, e.clientY, threshold);
      this.presses.set(e.pointerId, { button, slot, press });
    });
    button.addEventListener('pointermove', (e) => {
      const active = this.presses.get(e.pointerId);
      const label = active?.press.move(e.clientX, e.clientY);
      if (label) {
        button.textContent = label;
        button.classList.add('swiped');
      }
    });
    button.addEventListener('pointerup', (e) => {
      // A quick flick can end before the browser dispatches a move.
      this.presses.get(e.pointerId)?.press.move(e.clientX, e.clientY);
      this.finish(e.pointerId, false);
    });
    const cancel = (e: PointerEvent): void => this.finish(e.pointerId, true);
    button.addEventListener('pointercancel', cancel);
    button.addEventListener('lostpointercapture', cancel);
    button.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private finish(id: number, cancelled: boolean): void {
    const active = this.presses.get(id);
    if (!active) return;
    this.presses.delete(id);
    active.press.end(cancelled);
    active.button.classList.remove('down', 'swiped');
    active.button.textContent = bindingOf(active.slot, this.context).label;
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
    this.resetStick();
  };

  private resetStick(): void {
    this.stickPointer = null;
    this.base.classList.remove('live');
    this.base.style.removeProperty('left');
    this.base.style.removeProperty('top');
    this.moveKnob(0, 0);
    this.sink.clearStick();
  }

  private moveKnob(dx: number, dy: number): void {
    this.knob.style.transform = `translate(calc(-50% + ${Math.round(dx)}px), calc(-50% + ${Math.round(dy)}px))`;
  }

  readonly releaseAll = (): void => {
    for (const id of this.presses.keys()) this.finish(id, true);
    this.resetStick();
  };
}
