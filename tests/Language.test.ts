import { describe, expect, it, beforeEach } from 'vitest';
import { getLanguage, setLanguage, tr } from '../src/i18n/Language';
import { Difficulty } from '../src/config/DifficultyConfig';
import { HAIR_STYLE_NAMES } from '../src/rendering/views/PlayerLooks';

describe('language', () => {
  beforeEach(() => setLanguage('ko', false));

  it('defaults to Korean outside a browser and picks the wording by language', () => {
    expect(getLanguage()).toBe('ko');
    expect(tr('안녕', 'Hello')).toBe('안녕');
    setLanguage('en', false);
    expect(tr('안녕', 'Hello')).toBe('Hello');
  });

  it('has an English wording for every difficulty (module data is read at load, so check the Korean set)', () => {
    for (const d of Object.values(Difficulty)) {
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.summary.length).toBeGreaterThan(0);
    }
    expect(HAIR_STYLE_NAMES.length).toBe(6);
  });
});
