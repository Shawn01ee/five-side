import { GameplayConfig } from '../config/GameplayConfig';
import { tr } from '../i18n/Language';
import { PenaltyTuning, penaltySpread, type PenaltyView } from '../simulation/Penalty';
import { el } from './dom';

/** Where a point on the pitch is on the screen (CSS px). */
export type Locate = (x: number, y: number, z: number) => { readonly x: number; readonly y: number };

type Part = readonly [press: string, what: string];

/** The ring grows with how far the shot may stray (this many standard deviations of `ShootingSystem`'s error). */
const RING_SIGMAS = 1.1;

/** During a penalty: the aim in the goal, the power, and which keys do it. */
export class PenaltyHUD {
  private readonly root = el('div', 'pen hidden');
  private readonly aim = el('div', 'pen-aim');
  private readonly bar = el('div', 'pen-bar');
  private readonly fill = el('i');
  private readonly cues: Record<PenaltyView['role'], HTMLElement>;

  constructor(parent: HTMLElement) {
    const mark = el('u');
    mark.style.left = `${PenaltyTuning.hardFrom * 100}%`;
    this.bar.append(this.fill, mark);
    /** The same thing for the keyboard and for the touch buttons (one of the two is shown). */
    const cue = (keys: readonly Part[], touch: readonly Part[]): HTMLElement => {
      const box = el('div', 'pen-cue');
      for (const [cls, tag, parts] of [['on-keys', 'kbd', keys], ['on-touch', 'b', touch]] as const) {
        const row = el('span', cls);
        for (const [press, what] of parts) row.append(el(tag, '', press), what);
        box.append(row);
      }
      return box;
    };
    this.cues = {
      taker: cue([['← ↑ ↓ →', tr('조준', 'Aim')], ['D', tr('꾹 눌러 차기', 'Hold for power')]], [[tr('스틱', 'Stick'), tr('조준', 'aim')], [tr('슛', 'Shoot'), tr('꾹 누르기', 'hold for power')]]),
      keeper: cue([['← →', '+'], ['D', tr('몸 날리기', 'Dive')]], [[tr('스틱', 'Stick'), '+'], [tr('다이빙', 'Dive'), '']]),
    };
    this.root.append(this.aim, this.bar, this.cues.taker, this.cues.keeper);
    parent.append(this.root);
  }

  show(view: PenaltyView | null, halfLength: number, locate: Locate): void {
    const on = view !== null && !view.struck;
    this.root.classList.toggle('hidden', !on);
    if (!on) return;
    const taking = view.role === 'taker';
    this.cues.taker.hidden = !taking;
    this.cues.keeper.hidden = taking;
    const { spot, charge } = view;
    this.aim.hidden = !spot;
    this.bar.hidden = !spot || charge <= 0;
    if (!spot) return;
    const power = Math.max(charge, GameplayConfig.shooting.minPower);
    const stray = penaltySpread(power, spot.y, GameplayConfig.pitch.goalHeight) * 0.6 * RING_SIGMAS;
    const reach = Math.max(0.13, (halfLength - Math.abs(view.ballX)) * Math.tan((stray * Math.PI) / 180));
    const at = { ...locate(view.goalSign * halfLength, spot.y, spot.z) };
    const top = locate(view.goalSign * halfLength, spot.y + reach, spot.z);
    this.aim.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    this.aim.style.setProperty('--r', `${Math.max(12, at.y - top.y).toFixed(1)}px`);
    const hard = power > PenaltyTuning.hardFrom + 0.15;
    this.aim.classList.toggle('hard', hard);
    this.bar.classList.toggle('hard', hard);
    this.fill.style.width = `${Math.round(charge * 100)}%`;
  }
}
