import type { KeyValueStore } from '../infrastructure/LocalRosterRepository';
import { el } from './dom';
import { tr } from '../i18n/Language';

const STORAGE_KEY = 'five-side.touch-pad';
const DEFAULTS = { size: 100, transparency: 45 };
const RANGES = { size: [90, 130], transparency: [0, 70] } as const;
type Appearance = typeof DEFAULTS;
type Option = keyof Appearance;

function readAppearance(store: KeyValueStore | null): Appearance {
  const values = { ...DEFAULTS };
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (!raw) return values;
    const saved = JSON.parse(raw);
    for (const key of Object.keys(DEFAULTS) as Option[]) {
      const v = saved?.[key];
      const [min, max] = RANGES[key];
      if (Number.isFinite(v) && v >= min && v <= max) values[key] = Math.round(v / 5) * 5;
    }
  } catch {
    // Storage can be unavailable, or contain an incomplete write.
  }
  return values;
}

/** Shared by the two settings panels and the match pad. No renderer update is needed. */
export class TouchSettings {
  private readonly values: Appearance;
  private readonly syncSliders: Array<() => void> = [];

  constructor(private readonly ui: HTMLElement, private readonly store: KeyValueStore | null) {
    this.values = readAppearance(store);
    this.apply();
  }

  createPanel(): HTMLElement {
    const panel = el('section', 'pad-settings');
    const preview = el('div', 'pad-preview');
    preview.setAttribute('aria-hidden', 'true');
    preview.append(el('span', 'pad-example', tr('패스', 'Pass')));
    const heading = el('div', 'pad-heading', tr('모바일 버튼', 'Mobile buttons'));
    const reset = el('button', 'pad-reset', tr('기본값', 'Default'));
    reset.type = 'button';
    reset.setAttribute('aria-label', tr('모바일 버튼 기본값 복원', 'Restore default mobile buttons'));
    reset.addEventListener('click', () => {
      Object.assign(this.values, DEFAULTS);
      this.apply();
      this.save();
    });
    heading.append(reset);
    panel.append(heading, preview, this.slider('size', tr('버튼 크기', 'Button size')), this.slider('transparency', tr('버튼 투명도', 'Button opacity')));
    return panel;
  }

  private slider(key: Option, title: string): HTMLLabelElement {
    const label = el('label', 'pad-slider', title);
    const value = el('span');
    const input = el('input');
    input.type = 'range';
    input.setAttribute('aria-label', title);
    const [min, max] = RANGES[key];
    input.min = String(min);
    input.max = String(max);
    input.step = '5';
    const sync = () => {
      if (input.valueAsNumber !== this.values[key]) input.value = String(this.values[key]);
      input.style.setProperty('--fill', ((this.values[key] - min) / (max - min)) * 100 + '%');
      value.textContent = input.value + '%';
      input.setAttribute('aria-valuetext', value.textContent);
    };
    sync();
    this.syncSliders.push(sync);
    input.addEventListener('input', () => {
      this.values[key] = input.valueAsNumber;
      this.apply();
      this.save();
    });
    label.append(value, input);
    return label;
  }

  private apply(): void {
    this.ui.style.setProperty('--pad-scale', String(this.values.size / 100));
    this.ui.style.setProperty('--pad-opacity', String((100 - this.values.transparency) / 100));
    for (const sync of this.syncSliders) sync();
  }

  private save(): void {
    try {
      this.store?.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // Keep the current session's settings even when writes are blocked.
    }
  }
}
