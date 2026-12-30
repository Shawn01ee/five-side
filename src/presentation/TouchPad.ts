import type { ControlAction } from '../domain/interfaces/IHumanInput';
import type { SystemCommand } from '../infrastructure/InputManager';
import { tr } from '../i18n/Language';

/** `spot` and `dive`: the user takes, or faces, a penalty. */
export type TouchContext = 'attack' | 'defend' | 'keeper' | 'spot' | 'dive';

export interface PadInput {
  pressAction(action: ControlAction): void;
  releaseAction(action: ControlAction, modifier?: ControlAction): void;
  triggerSystem(command: SystemCommand): void;
}

interface Action {
  readonly action: ControlAction | 'view';
  readonly label: string;
}

export interface Binding extends Action {
  /** Wait for a tap or a flick before committing an irreversible kick or tackle. */
  readonly onRelease?: boolean;
  readonly up?: Action;
  readonly down?: Action;
  readonly left?: Action;
}

/** A button with nothing to do in a penalty is not shown there. */
export type PadSlot = { readonly cls: string } & Readonly<Record<'attack' | 'defend' | 'keeper', Binding>> & Readonly<Partial<Record<'spot' | 'dive', Binding>>>;
export const bindingOf = (slot: PadSlot, context: TouchContext): Binding => slot[context] ?? slot.attack;

// Positions never move when possession changes. The normal pass fires on contact
// so a first-time pass doesn't have to wait for the thumb to lift.
export const TOUCH_PAD: readonly PadSlot[] = [
  {
    cls: 'b-through',
    attack: { action: 'throughPass', label: tr('스루', 'Through'), onRelease: true, up: { action: 'loftedPass', label: tr('로빙', 'Lofted') } },
    defend: { action: 'precise', label: tr('견제', 'Jockey'), up: { action: 'throughPass', label: tr('키퍼', 'Keeper') } },
    keeper: { action: 'throughPass', label: tr('스루', 'Through') },
  },
  {
    cls: 'b-shoot',
    attack: { action: 'shoot', label: tr('슛', 'Shoot'), up: { action: 'modifier', label: tr('감아차기', 'Curler') } },
    defend: { action: 'shoot', label: tr('태클', 'Tackle'), onRelease: true, down: { action: 'loftedPass', label: tr('슬라이딩', 'Slide') } },
    keeper: { action: 'shoot', label: tr('롱킥', 'Long kick') },
    spot: { action: 'shoot', label: tr('슛', 'Shoot') },
    dive: { action: 'shoot', label: tr('다이빙', 'Dive') },
  },
  {
    cls: 'b-pass',
    attack: { action: 'shortPass', label: tr('패스', 'Pass') },
    defend: { action: 'shortPass', label: tr('전환', 'Switch') },
    keeper: { action: 'shortPass', label: tr('굴리기', 'Roll') },
  },
  {
    cls: 'b-dash',
    attack: {
      action: 'sprint', label: tr('대시', 'Sprint'),
      up: { action: 'skill', label: tr('스킬', 'Skill') },
      left: { action: 'precise', label: tr('컨트롤', 'Control') },
    },
    defend: { action: 'sprint', label: tr('대시', 'Sprint') },
    keeper: { action: 'view', label: tr('시야', 'View') },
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
