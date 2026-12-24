import { tr } from '../i18n/Language';
import { el } from './dom';

/**
 * What the screen shows while a goal replay plays: a REPLAY tag, a thin progress bar and the
 * skip hint. Tapping or clicking anywhere on it skips too. It owns no replay logic.
 */
export class ReplayOverlay {
  readonly root = el('div', 'replay-ov hidden');
  private readonly fill = el('i');
  private onSkip: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    const tag = el('div', 'rp-tag');
    tag.append(el('i', 'rp-dot'), el('b', '', 'REPLAY'));
    const bar = el('div', 'rp-bar');
    bar.append(this.fill);
    const skip = el('div', 'rp-skip');
    skip.append(el('kbd', '', 'SPACE'), el('span', '', tr('건너뛰기 · 화면을 눌러도 됩니다', 'Skip · or tap the screen')));
    this.root.append(el('div', 'rp-wipe'), tag, bar, skip);
    this.root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.onSkip?.();
    });
    parent.append(this.root);
  }

  show(onSkip: () => void): void {
    this.onSkip = onSkip;
    this.fill.style.width = '0%';
    // Restart the wipe animation on every showing.
    this.root.classList.add('hidden');
    void this.root.offsetWidth;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.onSkip = null;
    this.root.classList.add('hidden');
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setProgress(p: number): void {
    this.fill.style.width = `${(Math.min(1, Math.max(0, p)) * 100).toFixed(1)}%`;
  }

  dispose(): void {
    this.root.remove();
  }
}
