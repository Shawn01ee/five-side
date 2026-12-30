/**
 * Small signal-processing helpers in plain TypeScript: no Web Audio, no DOM, seeded random
 * numbers. What they render can therefore be measured in unit tests.
 */

/** A stereo sound held in memory. */
export interface StereoClip {
  readonly rate: number;
  readonly left: Float32Array<ArrayBuffer>;
  readonly right: Float32Array<ArrayBuffer>;
}

export type Rng = () => number;

/** Mulberry32: small, fast, good enough for noise and for scattering voices. */
export const seeded = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const between = (rng: Rng, a: number, b: number): number => a + (b - a) * rng();

/** Roughly normal, -3..3. */
export const bell = (rng: Rng): number => (rng() + rng() + rng() + rng() - 2) * 1.73;

/** A resonant band-pass (0 dB at its centre) whose centre can move while it runs. */
export class BandPass {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b = 0;
  private a1 = 0;
  private a2 = 0;

  constructor(
    private readonly rate: number,
    hz: number,
    q: number,
  ) {
    this.tune(hz, q);
  }

  tune(hz: number, q: number): void {
    const w = (2 * Math.PI * Math.min(hz, this.rate * 0.46)) / this.rate;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b = alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  next(x: number): number {
    const y = this.b * (x - this.x2) - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export const emptyClip = (rate: number, seconds: number): StereoClip => {
  const n = Math.round(rate * seconds);
  return { rate, left: new Float32Array(n), right: new Float32Array(n) };
};

/** Left and right gains for a place from -1 (left) to 1 (right), equal power. */
export const panGains = (pan: number): readonly [number, number] => {
  const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};

/** Loudness (RMS) of the loudest stretch of `window` seconds, both channels together. */
export const loudest = (clip: StereoClip, window: number): number => {
  const n = clip.left.length;
  const w = Math.max(1, Math.min(n, Math.round(window * clip.rate)));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    sum += clip.left[i]! ** 2 + clip.right[i]! ** 2;
    if (i >= w) sum -= clip.left[i - w]! ** 2 + clip.right[i - w]! ** 2;
    if (sum > best) best = sum;
  }
  return Math.sqrt(best / (2 * w));
};

export const peak = (clip: StereoClip): number => {
  let m = 0;
  for (let i = 0; i < clip.left.length; i++) m = Math.max(m, Math.abs(clip.left[i]!), Math.abs(clip.right[i]!));
  return m;
};

/** Scales a clip so its loudest stretch has this RMS, then rounds off the few samples that would clip. */
export const levelTo = (clip: StereoClip, rms: number, window = 0.4): StereoClip => {
  const g = rms / Math.max(1e-9, loudest(clip, window));
  for (const ch of [clip.left, clip.right]) for (let i = 0; i < ch.length; i++) ch[i] = Math.tanh(ch[i]! * g);
  return clip;
};
