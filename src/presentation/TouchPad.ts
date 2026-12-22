import type { ControlAction } from '../domain/interfaces/IHumanInput';
import type { SystemCommand } from '../infrastructure/InputManager';

export type TouchContext = 'attack' | 'defend' | 'keeper';

export interface PadInput {
  pressAction(action: ControlAction): void;
  releaseAction(action: ControlAction, modifier?: ControlAction): void;
  triggerSystem(command: SystemCommand): void;
}

interface Action {
  readonly action: ControlAction | 'view';
  readonly label: string;
}

interface Binding extends Action {
  /** Wait for a tap or a flick before committing an irreversible kick or tackle. */
  readonly onRelease?: boolean;
  readonly up?: Action;
  readonly down?: Action;
  readonly left?: Action;
}

export type PadSlot = { readonly cls: string } & Readonly<Record<TouchContext, Binding>>;

// Positions never move when possession changes. The normal pass fires on contact
// so a first-time pass doesn't have to wait for the thumb to lift.
export const TOUCH_PAD: readonly PadSlot[] = [
  {
    cls: 'b-through',
    attack: { action: 'throughPass', label: '스루', onRelease: true, up: { action: 'loftedPass', label: '로빙' } },
    defend: { action: 'precise', label: '견제', up: { action: 'throughPass', label: '키퍼' } },
    keeper: { action: 'throughPass', label: '스루' },
  },
  {
    cls: 'b-shoot',
    attack: { action: 'shoot', label: '슛', up: { action: 'modifier', label: '감아차기' } },
    defend: { action: 'shoot', label: '태클', onRelease: true, down: { action: 'loftedPass', label: '슬라이딩' } },
    keeper: { action: 'shoot', label: '롱킥' },
  },
  {
    cls: 'b-pass',
    attack: { action: 'shortPass', label: '패스' },
    defend: { action: 'shortPass', label: '전환' },
    keeper: { action: 'shortPass', label: '굴리기' },
  },
  {
    cls: 'b-dash',
    attack: {
      action: 'sprint', label: '대시',
      up: { action: 'skill', label: '스킬' },
      left: { action: 'precise', label: '컨트롤' },
    },
    defend: { action: 'sprint', label: '대시' },
    keeper: { action: 'view', label: '시야' },
  },
];

/** One captured pointer, locked to the first deliberate swipe. */
export class PadPress {
  private held: Action['action'] | null = null;
  private swipe?: Action;

  constructor(
    private readonly sink: PadInput,
    private binding: Binding,
    private readonly x: number,
    private readonly y: number,
    private readonly threshold: number,
  ) {
    if (!binding.onRelease) this.press(binding.action);
  }

  /** Keep a sprint across turnovers, using the new side's swipe options. */
  continueSprint(binding: Binding): boolean {
    if (this.held !== 'sprint' || binding.action !== 'sprint') return false;
    this.binding = binding;
    return true;
  }

  move(x: number, y: number): string | undefined {
    if (this.swipe) return;
    const dx = x - this.x;
    const dy = y - this.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < this.threshold) return;
    const swipe = Math.abs(dy) >= Math.abs(dx)
      ? (dy < 0 ? this.binding.up : this.binding.down)
      : (dx < 0 ? this.binding.left : undefined);
    if (!swipe) return;
    this.swipe = swipe;
    // A curl keeps the original charge going until the user lets go.
    if (swipe.action !== 'modifier') {
      this.release();
      this.press(swipe.action);
    }
    return swipe.label;
  }

  end(cancelled: boolean): void {
    if (!cancelled && this.binding.onRelease && !this.swipe) this.press(this.binding.action);
    this.release(!cancelled && this.swipe?.action === 'modifier' ? 'modifier' : undefined);
  }

  private press(action: Action['action']): void {
    this.held = action;
    if (action === 'view') this.sink.triggerSystem('tacticalOn');
    else this.sink.pressAction(action);
  }

  private release(modifier?: ControlAction): void {
    if (this.held === 'view') this.sink.triggerSystem('tacticalOff');
    else if (this.held) this.sink.releaseAction(this.held, modifier);
    this.held = null;
  }
}
