import { describe, expect, it } from 'vitest';
import { CLIP_ORDER, courtEcho, LOOPS, renderClip, renderWhole, type ClipId } from '../src/audio/CrowdClips';
import { loudest, peak, type StereoClip } from '../src/audio/Dsp';

const clips = new Map<ClipId, StereoClip>(CLIP_ORDER.map((id) => [id, renderWhole(id)]));
const clip = (id: ClipId): StereoClip => clips.get(id)!;

/** Share of the clip's energy between two frequencies (a plain DFT over a few windows). */
const share = (c: StereoClip, from: number, to: number): number => {
  const n = 1024;
  let inside = 0;
  let all = 0;
  for (let w = 0; w < 6; w++) {
    const start = Math.floor(((c.left.length - n) * (w + 1)) / 8);
    for (let k = 2; k < n / 2; k += 3) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const x = c.left[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
        re += x * Math.cos((2 * Math.PI * k * i) / n);
        im += x * Math.sin((2 * Math.PI * k * i) / n);
      }
      const e = re * re + im * im;
      const hz = (k * c.rate) / n;
      all += e;
      if (hz >= from && hz < to) inside += e;
    }
  }
  return inside / all;
};

describe('Crowd clips', () => {
  it('every clip is clean: no gaps in the numbers, no clipping, loud enough to use', () => {
    for (const [id, c] of clips) {
      expect(c.left.every(Number.isFinite) && c.right.every(Number.isFinite), id).toBe(true);
      expect(peak(c), id).toBeLessThan(1);
      expect(loudest(c, 0.05), id).toBeGreaterThan(0.05);
    }
  });

  it('is the same crowd every time', () => {
    expect(renderWhole('ooh').left).toEqual(clip('ooh').left);
  });

  it('sounds like people, not like hiss: the energy sits where voices do', () => {
    for (const id of ['murmur', 'buzz', 'roar', 'ooh', 'groan'] as const) expect(share(clip(id), 250, 3200), id).toBeGreaterThan(0.8);
    // Hands are brighter than voices.
    expect(share(clip('applause'), 1000, 8000)).toBeGreaterThan(share(clip('roar'), 1000, 8000));
  });

  it('loops without a click', () => {
    for (const id of LOOPS) {
      const { left } = clip(id);
      let typical = 0;
      for (let i = 1; i < left.length; i++) typical = Math.max(typical, Math.abs(left[i]! - left[i - 1]!));
      expect(Math.abs(left[0]! - left[left.length - 1]!), id).toBeLessThanOrEqual(typical);
    }
  });

  it('reactions start at once and die away to nothing', () => {
    for (const id of ['roar', 'ooh', 'groan', 'applause'] as const) {
      const { left, rate } = clip(id);
      const energy = (from: number, to: number): number => left.slice(from, to).reduce((a, v) => a + v * v, 0) / (to - from);
      expect(energy(0, rate * 0.5), id).toBeGreaterThan(1e-4);
      expect(energy(left.length - rate * 0.05, left.length), id).toBeLessThan(energy(rate * 0.3, rate * 0.8) * 0.05);
    }
  });

  it('is rendered in small pieces, so the menus never stutter', () => {
    for (const id of ['murmur', 'buzz', 'roar'] as const) {
      const job = renderClip(id);
      let pieces = 0;
      while (!job.next().done) pieces++;
      expect(pieces, id).toBeGreaterThan(20);
    }
  });

  it('the echo of the court has unit energy and no long tail', () => {
    const { left, right, rate } = courtEcho(44100);
    let e = 0;
    let tail = 0;
    left.forEach((v, i) => {
      const x = v * v + right[i]! ** 2;
      e += x;
      if (i > rate * 0.5) tail += x;
    });
    expect(e / 2).toBeCloseTo(1, 3);
    expect(tail / e).toBeLessThan(0.02);
  });
});
