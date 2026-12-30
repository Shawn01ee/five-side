import { BandPass, bell, between, emptyClip, levelTo, panGains, seeded, type Rng, type StereoClip } from './Dsp';

/**
 * The people around the court, made from scratch: every voice is a buzzing source through
 * the resonances of a mouth, and a few dozen of them, none quite together, are a crowd.
 * Hands clapping and rain on the roof are made the same way, one small sound at a time.
 *
 * Rendering takes a moment, so each clip is a generator that stops after every few voices;
 * the caller spreads the work over several frames.
 */

/** Enough for voices (nothing here matters above 10 kHz) at half the memory of a full-rate clip. */
export const CLIP_RATE = 22050;

export type ClipId =
  /** Loop: people chatting. */
  | 'murmur'
  /** Loop: the same people on the edge of their seats. */
  | 'buzz'
  /** A goal. */
  | 'roar'
  /** So close. */
  | 'ooh'
  /** It went in at the wrong end. */
  | 'groan'
  | 'applause'
  /** Everybody's hands, once. */
  | 'clap'
  /** Loop: rain on the roof. */
  | 'rain';

/** Mouth shapes: the first three resonances (Hz) and how strong each is. */
const VOWELS = {
  a: [820, 1250, 2650],
  o: [520, 900, 2500],
  u: [360, 760, 2350],
  e: [540, 1800, 2600],
} as const;
type Vowel = keyof typeof VOWELS;
const TALKING = [1, 0.62, 0.34] as const;
/** A shout is brighter than speech: the upper resonances come forward. */
const SHOUTING = [0.9, 0.8, 0.62] as const;

interface Cry {
  /** Seconds into the clip. */
  readonly at: number;
  readonly length: number;
  /** Pitch of the voice, and what it is multiplied by along the way (u from 0 to 1). */
  readonly hz: number;
  readonly bend: (u: number) => number;
  readonly from: Vowel;
  readonly to: Vowel;
  /** Seconds to swell, and to die away. */
  readonly attack: number;
  readonly release: number;
  readonly gain: number;
  readonly pan: number;
  /** 0 = all voice, 1 = all breath. */
  readonly breath: number;
  readonly shout?: boolean;
}

/** A person: men, women and children speak at different pitches through different-sized mouths. */
const person = (rng: Rng): { hz: number; size: number } => {
  const kind = rng();
  if (kind < 0.5) return { hz: between(rng, 105, 170), size: between(rng, 0.92, 1.04) };
  if (kind < 0.88) return { hz: between(rng, 185, 260), size: between(rng, 1.06, 1.2) };
  return { hz: between(rng, 270, 360), size: between(rng, 1.22, 1.36) };
};

/** Adds one voice. In a loop, what runs past the end is written at the beginning. */
const cry = (out: StereoClip, c: Cry, size: number, rng: Rng, loop: boolean): void => {
  const { rate, left, right } = out;
  const total = left.length;
  const n = Math.round(c.length * rate);
  const start = Math.round(c.at * rate);
  const [gl, gr] = panGains(c.pan);
  const from = VOWELS[c.from];
  const to = VOWELS[c.to];
  const strength = c.shout ? SHOUTING : TALKING;
  const mouth = [0, 1, 2].map((i) => new BandPass(rate, from[i]! * size, 6));
  const wobble = between(rng, 4.2, 6.4);
  const wobblePhase = rng() * 6.28;
  const wobbleDepth = between(rng, 0.006, 0.022);
  const up = c.attack * rate;
  const down = c.release * rate;
  let phase = rng();
  let drift = 0;
  let step = 0;
  for (let i = 0; i < n; i++) {
    if (i % 64 === 0) {
      const u = i / n;
      drift += (bell(rng) * 0.012 - drift) * 0.12;
      const hz = c.hz * c.bend(u) * (1 + drift + wobbleDepth * Math.sin(wobblePhase + (i / rate) * 6.283 * wobble));
      step = hz / rate;
      if (i % 256 === 0) for (let k = 0; k < 3; k++) mouth[k]!.tune((from[k]! + (to[k]! - from[k]!) * u) * size, 6);
    }
    phase += step;
    if (phase >= 1) phase -= 1;
    // A sawtooth with its corner rounded off (polyBLEP), so high voices do not whistle.
    let saw = 2 * phase - 1;
    if (phase < step) {
      const t = phase / step;
      saw -= t + t - t * t - 1;
    } else if (phase > 1 - step) {
      const t = (phase - 1) / step;
      saw -= t * t + t + t + 1;
    }
    const x = saw * (1 - c.breath) + (rng() * 2 - 1) * c.breath;
    let y = 0;
    for (let k = 0; k < 3; k++) y += mouth[k]!.next(x) * strength[k]!;
    const env = Math.min(1, i / up, (n - i) / down);
    const v = y * env * env * (3 - 2 * env) * c.gain;
    let at = start + i;
    if (at >= total) {
      if (!loop) return;
      at -= total;
    }
    left[at]! += v * gl;
    right[at]! += v * gr;
  }
};

/** One pair of hands: a few milliseconds of hollow noise. */
const hands = (out: StereoClip, at: number, gain: number, pan: number, rng: Rng): void => {
  const { rate, left, right } = out;
  const [gl, gr] = panGains(pan);
  const hollow = new BandPass(rate, between(rng, 900, 2300), 1.6);
  const n = Math.round(0.045 * rate);
  const fade = between(rng, 0.006, 0.012) * rate;
  const start = Math.round(at * rate);
  for (let i = 0; i < n && start + i < left.length; i++) {
    const v = hollow.next(rng() * 2 - 1) * Math.exp(-i / fade) * Math.min(1, i / 8) * gain;
    left[start + i]! += v * gl;
    right[start + i]! += v * gr;
  }
};

/** A soft floor of air under a loop, with its end blended into its beginning. */
const air = (out: StereoClip, gain: number, hz: number, rng: Rng): void => {
  const n = out.left.length;
  const blend = Math.round(0.5 * out.rate);
  for (const ch of [out.left, out.right]) {
    const f = new BandPass(out.rate, hz, 0.45);
    const raw = new Float32Array(n + blend);
    for (let i = 0; i < raw.length; i++) raw[i] = f.next(rng() * 2 - 1) * gain;
    for (let i = 0; i < n; i++) {
      const k = i < blend ? i / blend : 1;
      ch[i]! += raw[i]! * Math.sqrt(k) + (i < blend ? raw[n + i]! * Math.sqrt(1 - k) : 0);
    }
  }
};

const RECIPES: Record<ClipId, (rng: Rng) => Generator<void, StereoClip>> = {
  *murmur(rng) {
    const out = emptyClip(CLIP_RATE, 8);
    const words: Vowel[] = ['a', 'o', 'u', 'e'];
    // Thirty people talking: a few syllables, a pause, a few more.
    for (let who = 0; who < 30; who++) {
      const p = person(rng);
      const pan = between(rng, -0.95, 0.95);
      const gain = between(rng, 0.35, 1);
      let at = between(rng, 0, 1.5);
      while (at < 7.4) {
        for (let k = Math.floor(between(rng, 3, 9)); k > 0 && at < 8; k--) {
          const length = between(rng, 0.11, 0.26);
          const tone = between(rng, 0.88, 1.18);
          const from = words[Math.floor(rng() * 4)]!;
          cry(out, { at, length, hz: p.hz * tone, bend: (u) => 1.06 - 0.12 * u, from, to: words[Math.floor(rng() * 4)]!, attack: 0.03, release: 0.06, gain, pan, breath: 0.3 }, p.size, rng, true);
          at += length * between(rng, 0.9, 1.25);
        }
        at += between(rng, 0.4, 2);
      }
      yield;
    }
    air(out, 0.16, 520, rng);
    return levelTo(out, 0.1, 1);
  },

  *buzz(rng) {
    const out = emptyClip(CLIP_RATE, 8);
    for (let i = 0; i < 130; i++) {
      const p = person(rng);
      const lift = between(rng, 1.25, 1.8);
      const from: Vowel = rng() < 0.5 ? 'o' : 'a';
      cry(
        out,
        { at: between(rng, 0, 7.99), length: between(rng, 0.45, 1.5), hz: p.hz * lift, bend: (u) => 0.9 + 0.22 * Math.sin(u * 2.4), from, to: rng() < 0.6 ? 'a' : 'e', attack: 0.14, release: 0.3, gain: between(rng, 0.4, 1), pan: between(rng, -0.95, 0.95), breath: 0.26, shout: true },
        p.size,
        rng,
        true,
      );
      if (i % 3 === 2) yield;
    }
    air(out, 0.3, 800, rng);
    return levelTo(out, 0.12, 1);
  },

  *roar(rng) {
    const out = emptyClip(CLIP_RATE, 4.6);
    // Everyone jumps up within a third of a second, and shouts for as long as the breath lasts.
    for (let i = 0; i < 64; i++) {
      const p = person(rng);
      const lift = between(rng, 1.5, 2.3);
      const at = 0.02 + 0.36 * rng() ** 1.6;
      cry(
        out,
        { at, length: Math.min(4.5 - at, between(rng, 1.5, 4)), hz: p.hz * lift, bend: (u) => (u < 0.12 ? 0.72 + 2.6 * u : 1.03 - 0.26 * u), from: rng() < 0.7 ? 'a' : 'e', to: rng() < 0.75 ? 'a' : 'o', attack: between(rng, 0.05, 0.16), release: between(rng, 0.7, 1.3), gain: between(rng, 0.4, 1), pan: between(rng, -1, 1), breath: 0.24, shout: true },
        p.size,
        rng,
        false,
      );
      if (i % 2 === 1) yield;
    }
    for (let i = 0; i < 230; i++) hands(out, 0.7 + 3.4 * rng() ** 1.3, between(rng, 0.25, 0.8), between(rng, -1, 1), rng);
    return levelTo(out, 0.24);
  },

  *ooh(rng) {
    const out = emptyClip(CLIP_RATE, 1.8);
    for (let i = 0; i < 38; i++) {
      const p = person(rng);
      const lift = between(rng, 1.2, 1.6);
      cry(
        out,
        { at: 0.02 + 0.13 * rng(), length: between(rng, 0.85, 1.5), hz: p.hz * lift, bend: (u) => (u < 0.25 ? 0.85 + u * 1.1 : 1.2 - 0.42 * u), from: 'u', to: 'o', attack: 0.11, release: 0.55, gain: between(rng, 0.4, 1), pan: between(rng, -0.95, 0.95), breath: 0.16 },
        p.size,
        rng,
        false,
      );
      if (i % 3 === 2) yield;
    }
    return levelTo(out, 0.2);
  },

  *groan(rng) {
    const out = emptyClip(CLIP_RATE, 2.3);
    for (let i = 0; i < 36; i++) {
      const p = person(rng);
      cry(
        out,
        { at: 0.03 + 0.26 * rng(), length: between(rng, 1.1, 1.9), hz: p.hz * between(rng, 1.05, 1.3), bend: (u) => 1.12 - 0.42 * u, from: rng() < 0.6 ? 'a' : 'o', to: 'u', attack: 0.14, release: 0.8, gain: between(rng, 0.4, 1), pan: between(rng, -0.95, 0.95), breath: 0.2 },
        p.size,
        rng,
        false,
      );
      if (i % 3 === 2) yield;
    }
    return levelTo(out, 0.18);
  },

  *applause(rng) {
    const out = emptyClip(CLIP_RATE, 3);
    for (let who = 0; who < 34; who++) {
      const pan = between(rng, -1, 1);
      const gain = between(rng, 0.3, 1);
      const pace = between(rng, 0.17, 0.27);
      const stop = between(rng, 1.3, 2.9);
      for (let at = between(rng, 0, 0.35); at < stop; at += pace * between(rng, 0.88, 1.12)) hands(out, at, gain * Math.min(1, (stop - at) / 0.9), pan, rng);
      if (who % 6 === 5) yield;
    }
    return levelTo(out, 0.11);
  },

  *clap(rng) {
    const out = emptyClip(CLIP_RATE, 0.24);
    for (let i = 0; i < 46; i++) hands(out, Math.max(0, 0.05 + bell(rng) * 0.013), between(rng, 0.4, 1), between(rng, -1, 1), rng);
    return levelTo(out, 0.2, 0.05);
  },

  *rain(rng) {
    const out = emptyClip(CLIP_RATE, 5);
    const n = out.left.length;
    for (let i = 0; i < 1500; i++) {
      // A drop is a tiny ping; a few are close, most are far away.
      const near = rng() ** 5;
      const [gl, gr] = panGains(between(rng, -1, 1));
      const hz = between(rng, 1100, 5200) * (1 - 0.5 * near);
      const fade = between(rng, 0.0015, 0.006) * (1 + 2 * near) * CLIP_RATE;
      const gain = 0.05 + 0.5 * near;
      const start = Math.floor(rng() * n);
      const w = (2 * Math.PI * hz) / CLIP_RATE;
      for (let k = 0; k < fade * 5; k++) {
        const v = Math.sin(w * k) * Math.exp(-k / fade) * gain;
        const at = (start + k) % n;
        out.left[at]! += v * gl;
        out.right[at]! += v * gr;
      }
      if (i % 300 === 299) yield;
    }
    air(out, 0.09, 3000, rng);
    air(out, 0.05, 420, rng);
    return levelTo(out, 0.09, 1);
  },
};

/** Clips in the order they are needed: first the ones a match opens with. */
export const CLIP_ORDER: readonly ClipId[] = ['murmur', 'buzz', 'roar', 'ooh', 'groan', 'applause', 'clap', 'rain'];
export const LOOPS: ReadonlySet<ClipId> = new Set<ClipId>(['murmur', 'buzz', 'rain']);

export const renderClip = (id: ClipId, seed = 7): Generator<void, StereoClip> => RECIPES[id](seeded(seed * 7919 + CLIP_ORDER.indexOf(id)));

/** The whole clip at once (tests and tools). */
export const renderWhole = (id: ClipId, seed?: number): StereoClip => {
  const job = renderClip(id, seed);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
};

/**
 * The echo of a small covered court: a few early reflections off the stand and the roof,
 * then a short tail that loses its brightness as it fades.
 */
export const courtEcho = (rate: number, seconds = 0.9, seed = 3): StereoClip => {
  const rng = seeded(seed);
  const out = emptyClip(rate, seconds);
  const n = out.left.length;
  for (const ch of [out.left, out.right]) {
    let low = 0;
    for (let i = Math.round(0.014 * rate); i < n; i++) {
      const t = i / rate;
      const dull = Math.min(0.9, 0.35 + t * 0.9);
      low += ((rng() * 2 - 1) - low) * (1 - dull);
      ch[i] = low * Math.exp(-t * 7.5) * 0.6;
    }
    for (const at of [0.019, 0.031, 0.047, 0.068]) {
      const i = Math.round((at + rng() * 0.006) * rate);
      if (i < n) ch[i]! += (rng() < 0.5 ? -1 : 1) * 0.5 * Math.exp(-at * 9);
    }
  }
  // Unit energy, so the send level alone decides how much of it is heard.
  let e = 0;
  for (let i = 0; i < n; i++) e += out.left[i]! ** 2 + out.right[i]! ** 2;
  const g = 1 / Math.sqrt(e / 2);
  for (let i = 0; i < n; i++) {
    out.left[i]! *= g;
    out.right[i]! *= g;
  }
  return out;
};
