import { Drills, drillById, medalFor, type DrillId, type TrainingRecords } from '../application/Training';
import { tr } from '../i18n/Language';
import { button, el } from './dom';
import { btn, header, Screen } from './Screens';
import { MEDALS } from './TrainingHUD';

/** What the last drill brought. */
export interface TrainingResult {
  readonly id: DrillId;
  readonly score: number;
  readonly record: boolean;
}

export interface TrainingContext {
  readonly records: () => TrainingRecords;
  /** The drill just finished, shown once on top. */
  readonly result: () => TrainingResult | null;
  readonly play: (id: DrillId) => void;
  readonly onBack: () => void;
}

const MEDAL_NAMES = { bronze: tr('동메달', 'Bronze'), silver: tr('은메달', 'Silver'), gold: tr('금메달', 'Gold') } as const;

/** Each drill as a few strokes on a 40 x 28 pitch: you are the yellow square. */
const PICTURES: Readonly<Record<DrillId, string>> = {
  shooting: '<path class="g" d="M34 8V20"/><rect class="y" x="33" y="8" width="4" height="4"/><path class="l" d="M13 17L31 10"/><rect class="m" x="7" y="15" width="5" height="5"/>',
  penalty: '<path class="g" d="M8 23V5H32V23"/><rect class="f" x="17" y="9" width="5" height="9"/><rect class="y" x="26" y="8" width="4" height="4"/><path class="l" d="M20 26L27 12"/>',
  solo: '<path class="g" d="M36 8V20"/><rect class="f" x="20" y="11" width="5" height="5"/><path class="l" d="M10 14C16 14 17 22 23 21L33 15"/><rect class="m" x="5" y="11" width="5" height="5"/>',
  rondo: '<path class="l" d="M8 14L20 5L32 14L20 23Z"/><rect class="f" x="16" y="12" width="4" height="4"/><rect class="f" x="22" y="12" width="4" height="4"/><rect class="m" x="5" y="11" width="5" height="5"/><rect class="w" x="18" y="2" width="5" height="5"/><rect class="w" x="30" y="11" width="5" height="5"/><rect class="w" x="18" y="21" width="5" height="5"/>',
  defending: '<path class="g" d="M4 8V20"/><rect class="m" x="13" y="11" width="5" height="5"/><path class="l r" d="M30 14H20"/><rect class="f" x="30" y="11" width="5" height="5"/>',
  slalom: '<path class="y" d="M14 5h2v8h-2zM14 17h2v8h-2z"/><path class="g" d="M29 3V10M29 14V21"/><path class="l" d="M9 15H20C25 15 25 12 32 12"/><rect class="m" x="4" y="12" width="5" height="5"/>',
  free: '<path class="g" d="M36 8V20"/><circle class="l" cx="20" cy="14" r="7"/><rect class="m" x="17" y="11" width="6" height="6"/>',
};

export class TrainingScreen extends Screen {
  private readonly body = el('div', 's-body');

  constructor(parent: HTMLElement, private readonly ctx: TrainingContext) {
    super(parent, 'fe tr-screen');
    this.root.append(el('div', 'fe-shade'), header('TRAINING', ctx.onBack), this.body);
  }

  override open(): void {
    super.open();
    this.root.scrollTop = 0;
    const result = this.ctx.result();
    const grid = el('div', 'tr-grid');
    for (const d of Drills) grid.append(this.card(d.id, result?.id === d.id));
    this.body.replaceChildren(...(result ? [this.banner(result)] : []), grid);
    this.body.querySelector<HTMLElement>(result ? '.tr-result .go' : '.tr-card')?.focus({ preventScroll: true });
  }

  override key(code: string): boolean {
    if (code === 'Escape') {
      this.ctx.onBack();
      return true;
    }
    const cards = [...this.body.querySelectorAll<HTMLElement>('.tr-result .go, .tr-card')];
    const step = code === 'ArrowRight' || code === 'ArrowDown' ? 1 : code === 'ArrowLeft' || code === 'ArrowUp' ? -1 : 0;
    if (step === 0) return false;
    const at = cards.indexOf(document.activeElement as HTMLElement);
    cards[(at + step + cards.length) % cards.length]?.focus();
    return true;
  }

  private card(id: DrillId, last: boolean): HTMLElement {
    const d = drillById(id);
    const best = this.ctx.records().best[id] ?? 0;
    const won = medalFor(id, best);
    const card = button('', () => this.ctx.play(id), `tr-card panel${last ? ' last' : ''}`);
    const art = el('span', 'tr-art');
    art.innerHTML = `<svg viewBox="0 0 40 28" aria-hidden="true">${PICTURES[id]}</svg>`;
    card.append(art, el('b', 'tr-name', d.name), el('span', 'tr-text', d.text));
    if (d.medals) {
      const row = el('span', 'tr-medals');
      MEDALS.forEach((m, i) => {
        const has = won !== null && MEDALS.indexOf(won) >= i;
        const medal = el('span', `medal ${m}${has ? ' won' : ''}`, String(d.medals![i]));
        medal.title = MEDAL_NAMES[m];
        row.append(medal);
      });
      card.append(row, el('span', 'tr-best', best > 0 ? tr(`최고 ${best}${d.unit}`, `Best ${best} ${d.unit}`) : tr('기록 없음', 'No record')));
    }
    return card;
  }

  private banner(r: TrainingResult): HTMLElement {
    const d = drillById(r.id);
    const medal = medalFor(r.id, r.score);
    const next = d.medals!.find((m) => m > r.score);
    const box = el('section', `tr-result panel${medal ? ` ${medal}` : ''}`);
    const number = el('div', 'tr-number');
    number.append(el('b', '', String(r.score)), el('small', '', d.unit));
    const text = el('div', 'tr-say');
    text.append(
      el('strong', '', medal ? MEDAL_NAMES[medal] : tr('아깝다!', 'So close!')),
      el('span', '', [r.record ? tr('신기록!', 'New best!') : '', next ? tr(`다음 메달까지 ${next - r.score}`, `${next - r.score} to the next medal`) : tr('최고 등급 달성!', 'Top medal!')].filter(Boolean).join(' · ')),
    );
    box.append(el('span', `medal big ${medal ?? 'none'}${medal ? ' won' : ''}`, medal ? '★' : ''), number, text, btn(tr('한 번 더 ▶', 'ONCE MORE ▶'), () => this.ctx.play(r.id), 'btn go'));
    return box;
  }
}
