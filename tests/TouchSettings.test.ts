import { describe, expect, it } from 'vitest';
import { TouchSettings } from '../src/presentation/TouchSettings';

function restored(read: () => string | null) {
  const styles = new Map<string, string>();
  const ui = { style: { setProperty: (key: string, v: string) => styles.set(key, v) } };
  new TouchSettings(ui as unknown as HTMLElement, { getItem: read, setItem() {}, removeItem() {} });
  return [styles.get('--pad-scale'), styles.get('--pad-opacity')];
}

describe('mobile button appearance', () => {
  it('uses the compact translucent defaults if storage is empty, corrupted or blocked', () => {
    for (const read of [() => null, () => '{', () => { throw new Error('unavailable'); }]) {
      expect(restored(read)).toEqual(['1', '0.55']);
    }
  });

  it('restores transparency as the inverse of opacity', () => {
    expect(restored(() => '{"size":110,"transparency":15}')).toEqual(['1.1', '0.85']);
    expect(restored(() => '{"size":130,"transparency":70}')).toEqual(['1.3', '0.3']);
    expect(restored(() => '{"size":90,"transparency":0}')).toEqual(['0.9', '1']);
  });

  it('rejects invalid fields independently so the pad never disappears', () => {
    expect(restored(() => '{"size":0,"transparency":35}')).toEqual(['1', '0.65']);
    expect(restored(() => '{"size":120,"transparency":100}')).toEqual(['1.2', '0.55']);
    expect(restored(() => '{"size":"90","transparency":[]}')).toEqual(['1', '0.55']);
  });
});
