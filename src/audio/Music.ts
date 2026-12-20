/**
 * Background music, written for this game (nothing here is taken from any recording or
 * existing song): a bright, driving 124 BPM electronic-pop loop in A minor, in the
 * spirit of arcade football menus: four-on-the-floor kick, off-beat hats, a syncopated
 * bass, pumping chord stabs and a catchy lead in the second half of each loop.
 *
 * The score is plain data (`eventsAt`), the clock is a pure sequencer, and the synth
 * (`MusicPlayer`) only turns events into Web Audio nodes, so the loop is testable
 * without a browser.
 */

export const BPM = 124;
export const STEPS_PER_BAR = 16;
export const BARS = 16;
export const LOOP_STEPS = STEPS_PER_BAR * BARS;
/** Seconds per sixteenth note. */
export const STEP_SECONDS = 60 / BPM / 4;

export type MusicVoice = 'kick' | 'snare' | 'clap' | 'hat' | 'bass' | 'pad' | 'stab' | 'arp' | 'lead';

export interface NoteEvent {
  readonly voice: MusicVoice;
  /** MIDI note number for pitched voices. */
  readonly midi?: number;
  /** Length in sixteenth notes. */
  readonly len: number;
  readonly gain: number;
}

/** A natural minor, as pitch classes (A B C D E F G). */
export const SCALE = new Set([9, 11, 0, 2, 4, 5, 7]);

/** The four-chord loop: Am, F, C, G (triads, root first, around middle C) and bass roots. */
const CHORDS: ReadonlyArray<readonly number[]> = [
  [57, 60, 64],
  [53, 57, 60],
  [60, 64, 67],
  [55, 59, 62],
];
const BASS_ROOTS = [33, 29, 36, 31];

/** The lead, one bar per chord: [step, midi, length]. */
const LEAD: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [[0, 81, 3], [4, 79, 1], [6, 76, 2], [8, 79, 3], [12, 76, 2], [14, 72, 2]],
  [[0, 77, 3], [4, 76, 1], [6, 72, 2], [8, 77, 3], [12, 81, 2], [14, 77, 2]],
  [[0, 79, 3], [4, 76, 1], [6, 72, 2], [8, 76, 3], [12, 79, 2], [14, 84, 2]],
  [[0, 83, 3], [4, 81, 1], [6, 79, 2], [8, 74, 3], [12, 79, 2], [14, 83, 2]],
];

const BASS_STEPS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 2],
  [3, 0, 1],
  [6, 12, 2],
  [8, 0, 2],
  [11, 0, 1],
  [14, 12, 2],
];

/** Everything that starts on sixteenth `step` (0 .. LOOP_STEPS - 1) of the loop. */
export const eventsAt = (step: number): NoteEvent[] => {
  const s = ((step % LOOP_STEPS) + LOOP_STEPS) % LOOP_STEPS;
  const bar = Math.floor(s / STEPS_PER_BAR);
  const k = s % STEPS_PER_BAR;
  const chord = bar % 4;
  const verse = bar < 8;
  const out: NoteEvent[] = [];

  // Drums: the intro bars are sparse, then four on the floor.
  if (bar < 2 ? k === 0 || k === 8 : k % 4 === 0) out.push({ voice: 'kick', len: 1, gain: k === 0 ? 1 : 0.9 });
  if (k % 4 === 2) out.push({ voice: 'hat', len: 1, gain: 0.45 });
  if (!verse && k % 2 === 1) out.push({ voice: 'hat', len: 1, gain: 0.16 });
  if ((bar >= 4 || bar === 3) && (k === 4 || k === 12)) out.push({ voice: 'clap', len: 1, gain: verse ? 0.5 : 0.75 });
  if ((bar === 7 || bar === 15) && k >= 12) out.push({ voice: 'snare', len: 1, gain: 0.3 + 0.18 * (k - 12) });

  // Bass (from bar 1).
  if (bar >= 1) {
    for (const [at, up, len] of BASS_STEPS) {
      if (k === at) out.push({ voice: 'bass', midi: BASS_ROOTS[chord]! + up, len, gain: 0.8 });
    }
  }

  // Harmony: a soft pad in the first half, syncopated stabs in the second.
  const triad = CHORDS[chord]!;
  if (verse) {
    if (k === 0) for (const m of triad) out.push({ voice: 'pad', midi: m, len: STEPS_PER_BAR, gain: 0.2 });
    // Eighth-note arpeggio over the pad.
    if (bar >= 2 && k % 2 === 0) out.push({ voice: 'arp', midi: triad[[0, 1, 2, 1][(k / 2) % 4]!]! + 12, len: 1, gain: 0.3 });
  } else if (k === 0 || k === 6 || k === 10) {
    for (const m of triad) out.push({ voice: 'stab', midi: m + 12, len: 3, gain: 0.3 });
  }

  // The hook.
  if (!verse) {
    for (const [at, midi, len] of LEAD[chord]!) if (k === at) out.push({ voice: 'lead', midi, len, gain: 0.5 });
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
        this.burst(t, 2200, 0.12, e.gain * 0.5, 'bandpass');
        break;
      case 'clap':
        for (const d of [0, 0.011, 0.023]) this.burst(t + d, 1700, 0.07, e.gain * 0.42, 'bandpass');
        break;
      case 'hat':
        this.burst(t, 7500, 0.045, e.gain * 0.3, 'highpass');
        break;
      case 'bass':
        this.tone(t, midiToHz(e.midi!), len * 0.95, e.gain * 0.5, ['sawtooth'], 520, this.pump, 0.005);
        this.tone(t, midiToHz(e.midi!), len * 0.95, e.gain * 0.35, ['sine'], 2000, this.pump, 0.005);
        break;
      case 'pad':
        this.tone(t, midiToHz(e.midi!), len, e.gain * 0.5, ['sawtooth', 'sawtooth'], 1100, this.pump, 0.35, 8);
        break;
      case 'stab':
        this.tone(t, midiToHz(e.midi!), len * 0.8, e.gain * 0.5, ['sawtooth', 'square'], 2600, this.pump, 0.004, 6);
        break;
      case 'arp':
        this.tone(t, midiToHz(e.midi!), len * 1.4, e.gain * 0.5, ['triangle', 'square'], 3400, this.pump, 0.003, 0, this.delayIn, 0.35);
        break;
      case 'lead':
        this.tone(t, midiToHz(e.midi!), len * 0.92, e.gain * 0.55, ['sawtooth', 'square'], 3800, this.level, 0.01, 7, this.delayIn, 0.4, 5.5);
        break;
    }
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
