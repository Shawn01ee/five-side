/**
 * Background music for the prologue, written for this game (nothing here is taken from
 * any recording or existing song): a dark, driving 148 BPM cinematic phonk-style piece
 * in E minor, built like a highlight-reel edit: an ominous intro with a rising sweep, a
 * build, a heavy drop (sliding 808 bass, cowbell hook, rolling hats), a break with the
 * choir and a plucked arpeggio, then the final drop with a heroic brass lead.
 *
 * The score is plain data (`eventsAt`), the clock is a pure sequencer, and the synth
 * (`MusicPlayer`) only turns events into Web Audio nodes, so the loop is testable
 * without a browser.
 */

export const BPM = 148;
export const STEPS_PER_BAR = 16;
export const BARS = 32;
export const LOOP_STEPS = STEPS_PER_BAR * BARS;
/** Seconds per sixteenth note. */
export const STEP_SECONDS = 60 / BPM / 4;

export type MusicVoice = 'kick' | 'snare' | 'clap' | 'hat' | 'cowbell' | 'bass' | 'pad' | 'choir' | 'pluck' | 'lead' | 'riser' | 'impact';

export interface NoteEvent {
  readonly voice: MusicVoice;
  /** MIDI note number for pitched voices. */
  readonly midi?: number;
  /** The bass slides to this note by its end. */
  readonly glideTo?: number;
  /** Length in sixteenth notes. */
  readonly len: number;
  readonly gain: number;
}

/** E natural minor, as pitch classes (E F# G A B C D). */
export const SCALE = new Set([4, 6, 7, 9, 11, 0, 2]);

/** The four-chord loop: Em, C, G, D (triads, root first) and the 808 roots. */
const CHORDS: ReadonlyArray<readonly number[]> = [
  [55, 59, 64],
  [60, 64, 67],
  [55, 59, 62],
  [57, 62, 66],
];
const BASS_ROOTS = [28, 36, 31, 38];

/** The brass hook, one bar per chord: [step, midi, length]. */
const LEAD: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [[0, 76, 3], [4, 79, 3], [8, 83, 6], [14, 81, 2]],
  [[0, 84, 3], [4, 83, 3], [8, 79, 6], [14, 76, 2]],
  [[0, 79, 3], [4, 83, 3], [8, 86, 6], [14, 83, 2]],
  [[0, 86, 3], [4, 83, 3], [8, 81, 3], [12, 78, 4]],
];

/** Where each part of the piece begins (bars). */
const INTRO = 0;
const BUILD = 4;
const DROP_A = 8;
const BREAK = 16;
const DROP_B = 20;

const KICKS_EVEN = [0, 6, 10, 14];
const KICKS_ODD = [0, 3, 8, 11];
const COWBELL = [0, 3, 6, 10, 12];

/** Everything that starts on sixteenth `step` (0 .. LOOP_STEPS - 1) of the loop. */
export const eventsAt = (step: number): NoteEvent[] => {
  const s = ((step % LOOP_STEPS) + LOOP_STEPS) % LOOP_STEPS;
  const bar = Math.floor(s / STEPS_PER_BAR);
  const k = s % STEPS_PER_BAR;
  const chord = bar % 4;
  const triad = CHORDS[chord]!;
  const out: NoteEvent[] = [];
  const intro = bar < BUILD;
  const build = bar >= BUILD && bar < DROP_A;
  const drop = (bar >= DROP_A && bar < BREAK) || bar >= DROP_B;
  const brk = bar >= BREAK && bar < DROP_B;
  const last = bar === DROP_A - 1 || bar === DROP_B - 1 || bar === BARS - 1;

  // Drums: none in the intro or break; a half-time kick in the build; the full pattern in the drops.
  if (build && (k === 0 || k === 8)) out.push({ voice: 'kick', len: 1, gain: 0.9 });
  if (drop) {
    const pattern = bar % 2 === 0 ? KICKS_EVEN : KICKS_ODD;
    if (pattern.includes(k)) out.push({ voice: 'kick', len: 1, gain: k === 0 ? 1 : 0.85 });
    if (k === 4 || k === 12) out.push({ voice: 'clap', len: 1, gain: 0.8 });
    if (k % 2 === 0) out.push({ voice: 'hat', len: 1, gain: k % 4 === 0 ? 0.4 : 0.28 });
    // Hat roll at the end of every fourth bar.
    if (bar % 4 === 3 && k >= 12) out.push({ voice: 'hat', len: 1, gain: 0.2 + 0.05 * (k - 12) });
    if (COWBELL.includes(k)) out.push({ voice: 'cowbell', midi: k === 6 || k === 12 ? 79 : 76, len: 1, gain: 0.42 });
  }
  if (build && k % 4 === 2) out.push({ voice: 'hat', len: 1, gain: 0.3 });
  // A snare roll into each drop.
  if (last && k >= 8) out.push({ voice: 'snare', len: 1, gain: 0.25 + 0.07 * (k - 8) });

  // 808 bass in the build and the drops: root, a pushed hit and a slide up to the next chord's root.
  if (build || drop) {
    const root = BASS_ROOTS[chord]!;
    // Slide toward the next chord's root by the short way round.
    let to = BASS_ROOTS[(chord + 1) % 4]!;
    while (to - root > 7) to -= 12;
    while (root - to > 7) to += 12;
    if (k === 0) out.push({ voice: 'bass', midi: root, len: 5, gain: 0.95 });
    if (k === 6) out.push({ voice: 'bass', midi: root, len: 3, gain: 0.8 });
    if (k === 10) out.push({ voice: 'bass', midi: root, glideTo: drop ? to : root, len: 6, gain: 0.9 });
  }

  // Atmosphere: choir pad over the intro, build and break; a long pad under the drops.
  if (k === 0) {
    for (const m of triad) {
      if (intro || build || brk) out.push({ voice: 'choir', midi: m + 12, len: STEPS_PER_BAR, gain: intro ? 0.22 : 0.3 });
      else out.push({ voice: 'pad', midi: m, len: STEPS_PER_BAR, gain: 0.16 });
    }
  }
  // Riser sweeping into each part, and an impact on the downbeat of each.
  if ((bar === BUILD - 1 || bar === DROP_A - 1 || bar === DROP_B - 1) && k === 0) out.push({ voice: 'riser', len: STEPS_PER_BAR, gain: 0.5 });
  if ((bar === DROP_A || bar === BREAK || bar === DROP_B) && k === 0) out.push({ voice: 'impact', len: 8, gain: 0.9 });
  if (bar === INTRO && k === 0) out.push({ voice: 'impact', len: 8, gain: 0.5 });

  // Break: a plucked 16th arpeggio.
  if (brk && bar >= BREAK + 1) out.push({ voice: 'pluck', midi: triad[[0, 1, 2, 1][k % 4]!]! + 12, len: 1, gain: 0.32 });

  // The hook: a quiet statement in the break, then the full brass in the second drop.
  if (brk || bar >= DROP_B) {
    for (const [at, midi, len] of LEAD[chord]!) {
      if (k === at && (bar >= DROP_B || bar >= BREAK + 2)) out.push({ voice: 'lead', midi, len, gain: bar >= DROP_B ? 0.5 : 0.32 });
    }
  }
  return out;
};

/** Notes on every step in a loop, for analysis and tests. */
export const allEvents = (): NoteEvent[][] => Array.from({ length: LOOP_STEPS }, (_, i) => eventsAt(i));

/**
 * Hands out the loop's events on a steady clock, a little ahead of time. It never drops
 * a step and never restarts the loop: after a long stall (a throttled background tab) it
 * skips whole steps to catch up with the real time instead of bursting through them.
 */
export class MusicSequencer {
  private step = 0;
  private nextTime = 0;
  private started = false;

  constructor(private readonly stepSeconds = STEP_SECONDS) {}

  get isStarted(): boolean {
    return this.started;
  }

  /** The loop position (0 .. LOOP_STEPS - 1) of the next step to be scheduled. */
  get position(): number {
    return this.step;
  }

  start(now: number, lead = 0.12): void {
    this.started = true;
    this.step = 0;
    this.nextTime = now + lead;
  }

  advance(now: number, ahead: number, emit: (event: NoteEvent, time: number, step: number) => void): void {
    if (!this.started) return;
    if (this.nextTime < now - 0.25) {
      const skip = Math.ceil((now - this.nextTime) / this.stepSeconds);
      this.step = (this.step + skip) % LOOP_STEPS;
      this.nextTime += skip * this.stepSeconds;
    }
    while (this.nextTime < now + ahead) {
      for (const e of eventsAt(this.step)) emit(e, this.nextTime, this.step);
      this.nextTime += this.stepSeconds;
      this.step = (this.step + 1) % LOOP_STEPS;
    }
  }
}

const midiToHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

/** How far ahead notes are scheduled (s): long enough to ride out a throttled timer. */
const LOOKAHEAD = 1.6;
const TICK_MS = 200;

/** Plays the score through Web Audio and keeps it going without a gap. */
export class MusicPlayer {
  private readonly sequencer = new MusicSequencer();
  private readonly level: GainNode;
  private readonly pump: GainNode;
  private readonly delayIn: GainNode;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    private readonly noise: AudioBuffer,
  ) {
    this.level = ctx.createGain();
    this.level.gain.value = 0.0001;
    this.level.connect(destination);

    // Harmony and bass share a bus that ducks on every kick (the "pump").
    this.pump = ctx.createGain();
    this.pump.connect(this.level);

    // A dotted-eighth echo on the lead and arp.
    this.delayIn = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = (60 / BPM) * 0.75;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    this.delayIn.connect(delay);
    delay.connect(tone).connect(feedback).connect(delay);
    tone.connect(this.level);
  }

  get running(): boolean {
    return this.timer !== null;
  }

  start(): void {
    if (this.timer !== null) return;
    this.pump.gain.cancelScheduledValues(this.ctx.currentTime);
    this.pump.gain.setValueAtTime(1, this.ctx.currentTime);
    this.sequencer.start(this.ctx.currentTime);
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Music loudness 0..1, eased so a change is never a click. */
  setLevel(level: number): void {
    this.level.gain.setTargetAtTime(Math.max(0.0001, level) * 0.5, this.ctx.currentTime, 0.4);
  }

  private tick(): void {
    this.sequencer.advance(this.ctx.currentTime, LOOKAHEAD, (e, t) => this.play(e, t));
  }

  private play(e: NoteEvent, t: number): void {
    const len = e.len * STEP_SECONDS;
    switch (e.voice) {
      case 'kick':
        this.kick(t, e.gain);
        break;
      case 'snare':
        this.burst(t, 2200, 0.14, e.gain * 0.55, 'bandpass');
        this.burst(t, 180, 0.08, e.gain * 0.3, 'lowpass');
        break;
      case 'clap':
        for (const d of [0, 0.011, 0.024]) this.burst(t + d, 1500, 0.09, e.gain * 0.5, 'bandpass');
        break;
      case 'hat':
        this.burst(t, 8200, 0.04, e.gain * 0.3, 'highpass');
        break;
      case 'cowbell':
        this.cowbell(t, midiToHz(e.midi!), e.gain);
        break;
      case 'bass':
        this.bass808(t, midiToHz(e.midi!), e.glideTo !== undefined ? midiToHz(e.glideTo) : null, len, e.gain);
        break;
      case 'pad':
        this.tone(t, midiToHz(e.midi!), len, e.gain * 0.5, ['sawtooth', 'sawtooth'], 900, this.pump, 0.4, 9);
        break;
      case 'choir':
        // Voices: detuned saws through a vowel-like band, a slow swell and a slight wobble.
        this.tone(t, midiToHz(e.midi!), len, e.gain * 0.5, ['sawtooth', 'sawtooth', 'triangle'], 1250, this.pump, 0.9, 11, this.delayIn, 0.25, 4.8);
        break;
      case 'pluck':
        this.tone(t, midiToHz(e.midi!), len * 2.2, e.gain * 0.5, ['triangle', 'square'], 3600, this.pump, 0.002, 4, this.delayIn, 0.4);
        break;
      case 'lead':
        // Brass: two saws and a square, a quick swell, vibrato and an echo.
        this.tone(t, midiToHz(e.midi!), len * 0.95, e.gain * 0.55, ['sawtooth', 'sawtooth', 'square'], 3000, this.level, 0.05, 8, this.delayIn, 0.35, 5.5);
        break;
      case 'riser':
        this.riser(t, len, e.gain);
        break;
      case 'impact':
        this.impact(t, len, e.gain);
        break;
    }
  }

  /** The 808: a sine with a punchy pitch drop, an optional slide, and a touch of saturation. */
  private bass808(t: number, hz: number, glideHz: number | null, length: number, gain: number): void {
    const ctx = this.ctx;
    const end = t + Math.max(0.12, length);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 2.2, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.035);
    if (glideHz !== null) {
      osc.frequency.setValueAtTime(hz, t + length * 0.45);
      osc.frequency.exponentialRampToValueAtTime(glideHz, end);
    }
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(257);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 128) - 1) * 2.4);
    shaper.curve = curve;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain * 0.75, t + 0.006);
    g.gain.setValueAtTime(gain * 0.7, end - 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, end + 0.06);
    osc.connect(shaper).connect(g).connect(this.level);
    osc.start(t);
    osc.stop(end + 0.1);
  }

  /** The classic two-square cowbell, band-passed and short. */
  private cowbell(t: number, hz: number, gain: number): void {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = hz * 1.9;
    f.Q.value = 1.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain * 0.5, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    f.connect(g).connect(this.level);
    for (const ratio of [1, 1.504]) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = hz * ratio;
      osc.connect(f);
      osc.start(t);
      osc.stop(t + 0.26);
    }
  }

  /** Filtered noise rising in pitch and volume into the next part. */
  private riser(t: number, length: number, gain: number): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.6;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(7000, t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * 0.45, t + length);
    g.gain.linearRampToValueAtTime(0.0001, t + length + 0.04);
    src.connect(f).connect(g).connect(this.level);
    src.start(t, Math.random() * 1.2);
    src.stop(t + length + 0.06);
  }

  /** A sub-bass boom with a noise crash, for the first beat of a new part. */
  private impact(t: number, length: number, gain: number): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, t);
    osc.frequency.exponentialRampToValueAtTime(30, t + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain * 0.8, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(1.6, length));
    osc.connect(g).connect(this.level);
    osc.start(t);
    osc.stop(t + 1.7);
    this.burst(t, 5500, 0.9, gain * 0.28, 'highpass');
  }

  private kick(t: number, gain: number): void {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.9 * gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    osc.connect(g).connect(this.level);
    osc.start(t);
    osc.stop(t + 0.3);
    // The pump: harmony and bass duck on the kick and swell back before the next one.
    const p = this.pump.gain;
    p.setValueAtTime(0.38, t);
    p.linearRampToValueAtTime(1, t + (60 / BPM) * 0.8);
  }

  private burst(t: number, freq: number, length: number, gain: number, type: BiquadFilterType): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = type === 'bandpass' ? 0.9 : 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(f).connect(g).connect(this.level);
    src.start(t, Math.random() * 1.5);
    src.stop(t + length + 0.02);
  }

  /** A detuned oscillator stack through a low-pass with an attack/release envelope. */
  private tone(
    t: number,
    hz: number,
    length: number,
    gain: number,
    shapes: OscillatorType[],
    cutoff: number,
    out: AudioNode,
    attack: number,
    detuneCents = 0,
    send?: AudioNode,
    sendGain = 0,
    vibratoHz = 0,
  ): void {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    f.Q.value = 0.7;
    const g = ctx.createGain();
    const end = t + Math.max(0.05, length);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(attack, length * 0.5));
    g.gain.setValueAtTime(gain, Math.max(t + attack, end - 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
    f.connect(g).connect(out);
    if (send) {
      const s = ctx.createGain();
      s.gain.value = sendGain;
      g.connect(s).connect(send);
    }
    let lfo: OscillatorNode | null = null;
    let lfoGain: GainNode | null = null;
    if (vibratoHz > 0) {
      lfo = ctx.createOscillator();
      lfo.frequency.value = vibratoHz;
      lfoGain = ctx.createGain();
      lfoGain.gain.value = 9;
      lfo.connect(lfoGain);
      lfo.start(t);
      lfo.stop(end + 0.1);
    }
    shapes.forEach((shape, i) => {
      const osc = ctx.createOscillator();
      osc.type = shape;
      osc.frequency.value = hz;
      osc.detune.value = shapes.length > 1 ? (i === 0 ? -detuneCents : detuneCents) : 0;
      if (lfoGain) lfoGain.connect(osc.detune);
      osc.connect(f);
      osc.start(t);
      osc.stop(end + 0.1);
    });
  }
}
