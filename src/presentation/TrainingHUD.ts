import { drillById, medalFor, type DrillId, type Medal, type TrainingState } from '../application/Training';
import { tr } from '../i18n/Language';
import { button, el } from './dom';

export const MEDALS: readonly Medal[] = ['bronze', 'silver', 'gold'];

/** During a drill: the number that counts, how far to the next medal, and what just happened. */
export class TrainingHUD {
  readonly root = el('div', 'trn hidden');
  private readonly name = el('span', 'trn-name');
  private readonly score = el('b', 'trn-score');
  private readonly clock = el('span', 'trn-clock');
  private readonly dots = el('div', 'trn-dots');
  private readonly bar = el('div', 'trn-bar');
  private readonly fill = el('i');
  private readonly notches: readonly HTMLElement[] = MEDALS.map((m) => el('u', m));
  private readonly flash = el('div', 'trn-flash');
  private readonly free = el('div', 'trn-free');
  /** What to do, until something has happened. */
  private readonly task = el('div', 'trn-task');
  private readonly counts: readonly HTMLButtonElement[];
  private shown: DrillId | null = null;
  private flashed = 0;
  private last = '';

  constructor(parent: HTMLElement, private readonly onAgain: (foes?: number) => void, touch: boolean) {
    const top = el('div', 'trn-top');
    top.append(this.name, this.score, this.clock);
    this.bar.append(this.fill, ...this.notches);
    const seg = el('div', 'seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', tr('수비 수', 'Defenders'));
    this.counts = [0, 1, 2, 3].map((n) => button(String(n), () => this.onAgain(n), ''));
    seg.append(...this.counts);
    this.free.append(el('span', '', tr('수비', 'Defenders')), seg, button(tr('공 다시', 'BALL BACK'), () => this.onAgain(), 'btn'), ...(touch ? [] : [el('kbd', '', 'ENTER')]));
    const panel = el('div', 'trn-panel');
    panel.append(top, this.bar, this.dots, this.free);
    this.flash.setAttribute('role', 'status');
    this.root.append(panel, this.task, this.flash);
    parent.append(this.root);
  }

  /** A menu is open over the pitch. */
  set covered(value: boolean) {
    this.root.classList.toggle('covered', value);
  }

  show(s: TrainingState): void {
    const drill = drillById(s.id);
    if (this.shown !== s.id) {
      this.shown = s.id;
      this.flashed = 0;
      this.last = '';
      this.root.classList.remove('hidden');
      this.name.textContent = drill.name;
      this.task.textContent = drill.text;
      // In a penalty the goal is where this would be, and the keys are shown below it.
      this.task.hidden = drill.id === 'penalty';
      const free = drill.medals === null;
      this.score.hidden = this.bar.hidden = this.clock.hidden = free;
      this.free.hidden = !free;
      this.root.classList.toggle('open-ended', free);
      if (drill.medals) this.notches.forEach((n, i) => (n.style.left = `${(drill.medals![i]! / drill.medals![2]) * 100}%`));
      this.dots.replaceChildren(...Array.from({ length: s.rounds }, () => el('i')));
      this.flash.className = 'trn-flash';
    }
    const left = s.left === null ? '' : String(Math.ceil(s.left));
    const key = `${s.score}|${left}|${s.round}|${s.streak}|${s.foes}`;
    if (key !== this.last) {
      this.last = key;
      this.score.textContent = String(s.score);
      this.clock.textContent = left;
      this.clock.classList.toggle('low', s.left !== null && s.left <= 5 && s.rounds === 0);
      if (drill.medals) this.fill.style.width = `${Math.min(100, (s.score / drill.medals[2]) * 100)}%`;
      const won = MEDALS.indexOf(medalFor(s.id, s.score) ?? 'bronze') + (medalFor(s.id, s.score) ? 1 : 0);
      this.notches.forEach((n, i) => n.classList.toggle('won', i < won));
      this.dots.childNodes.forEach((d, i) => ((d as HTMLElement).className = i < s.round - 1 ? 'on' : i === s.round - 1 ? 'now' : ''));
      this.counts.forEach((b, i) => b.setAttribute('aria-pressed', String(i === s.foes)));
    }
    if (s.flash && s.flash.id !== this.flashed) {
      this.flashed = s.flash.id;
      this.task.hidden = true;
      this.flash.textContent = s.flash.text;
      this.flash.className = 'trn-flash';
      void this.flash.offsetWidth;
      this.flash.classList.add('show', s.flash.tone);
    }
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.shown = null;
  }
}
