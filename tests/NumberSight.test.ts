import { describe, expect, it } from 'vitest';
import { NumberSight } from '../src/rendering/views/ShirtNumber';

const DT = 1 / 60;
const fits = (): number => -2;

/** Follows a back for some seconds: how often its number came or went, and how much of it showed each frame. */
const follow = (facing: (t: number) => number, seconds = 6, over: (t: number) => number = fits): { changes: number; shown: number[] } => {
  const sight = new NumberSight();
  const shown: number[] = [];
  for (let t = 0; t < seconds; t += DT) {
    sight.look(facing(t), true, () => over(t), DT);
    shown.push(sight.amount);
  }
  return { changes: shown.filter((a, i) => i > 0 && a > 0.5 !== shown[i - 1]! > 0.5).length, shown };
};

describe('A back number in sight', () => {
  it('does not blink with the swing of the chest, wherever he runs', () => {
    for (let way = -0.2; way <= 1; way += 0.05) expect(follow((t) => way + 0.18 * Math.sin(t * Math.PI * 2 * 1.5)).changes, way.toFixed(2)).toBeLessThanOrEqual(1);
  });

  it('does not blink where it only just fits on him', () => {
    expect(follow(() => 0.9, 6, (t) => 1.6 + 0.4 * Math.sin(t * 9)).changes).toBeLessThanOrEqual(1);
  });

  it('is there at once on a back, and gone from a chest', () => {
    expect(follow(() => 0.9, 0.1).shown[0]).toBe(1);
    expect(follow(() => -0.9, 0.1).shown[0]).toBe(0);
  });

  it('goes when he turns round, little by little, and comes back', () => {
    const { changes, shown } = follow((t) => Math.cos((t * Math.PI) / 2), 4.4);
    expect(changes).toBe(2);
    for (let i = 1; i < shown.length; i++) expect(Math.abs(shown[i]! - shown[i - 1]!)).toBeLessThan(0.12);
    expect(shown[Math.round(2 / DT)]).toBe(0);
    expect(shown.at(-1)).toBe(1);
  });

  it('a cut decides at once', () => {
    const sight = new NumberSight();
    sight.look(0.9, false, fits, DT);
    sight.reset();
    sight.look(-0.9, false, fits, DT);
    expect(sight.amount).toBe(0);
  });
});
