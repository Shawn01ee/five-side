import type { TutorialInfo, TutorialView } from '../application/Tutorial';
import { el } from './dom';
import { tr } from '../i18n/Language';

/**
 * The prologue's lesson panel: which lesson, what to do, which keys, and how far along.
 * The director reports every simulation step, so the panel only touches the page when
 * something visible changed.
 */
export class TutorialHUD implements TutorialView {
  readonly root = el('div', 'tut hidden');
  private readonly count = el('span', 'tut-count');
  private readonly dots = el('div', 'tut-dots');
  private readonly title = el('b', 'tut-title');
  private readonly body = el('p', 'tut-body');
  private readonly keys = el('div', 'tut-keys');
  private readonly bar = el('i');
  private readonly notice = el('div', 'tut-notice');
  private readonly skip = el('span', 'tut-skip');
  private lastKey = '';
  private dotCount = 0;

  constructor(parent: HTMLElement, private readonly onTapNext?: () => void) {
    if (onTapNext) this.skip.addEventListener('click', onTapNext);
    const head = el('div', 'tut-head');
    head.append(el('span', 'tut-tag', 'PROLOGUE'), this.count, this.dots);
    const track = el('div', 'tut-bar');
    track.append(this.bar);
    this.root.append(head, this.title, this.body, this.keys, track, this.notice, this.skip);
    parent.append(this.root);
  }

  /** A menu is open over the match. */
  set covered(value: boolean) {
    this.root.classList.toggle('covered', value);
  }

  show(info: TutorialInfo): void {
    const key = `${info.index}|${Math.round(info.progress * 50)}|${info.done}|${info.notice ?? ''}`;
    this.root.classList.remove('hidden');
    if (key === this.lastKey) return;
    const newStep = !this.lastKey.startsWith(`${info.index}|`);
    this.lastKey = key;

    if (this.dotCount !== info.total) {
      this.dots.replaceChildren(...Array.from({ length: info.total }, () => el('i')));
      this.dotCount = info.total;
    }
    this.dots.childNodes.forEach((d, i) => {
      (d as HTMLElement).className = i < info.index ? 'on' : i === info.index ? 'now' : '';
    });
    if (newStep) {
      this.count.textContent = `${info.index + 1} / ${info.total}`;
      this.title.textContent = info.title;
      this.body.textContent = this.onTapNext ? info.touchBody : info.body;
      this.keys.replaceChildren(...info.keys.map((k) => el('kbd', '', k)));
      const hint = this.onTapNext ? '' : 'ENTER  ';
      this.skip.textContent = hint + (info.last ? tr('퀵 매치 시작', 'Start Quick Match') : tr('건너뛰기', 'Skip'));
    }
    this.bar.style.width = `${Math.round(info.progress * 100)}%`;
    this.root.classList.toggle('done', info.done);
    this.root.classList.toggle('last', info.last);
    this.notice.textContent = info.done ? tr('좋아요!', 'Nice!') : (info.notice ?? '');
    this.notice.classList.toggle('show', info.done || info.notice !== null);
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.lastKey = '';
  }
}
