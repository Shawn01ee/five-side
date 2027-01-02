import type { CrowdScene } from './CrowdMood';
import { courtEcho, LOOPS, type ClipId } from './CrowdClips';
import type { StereoClip } from './Dsp';
import type { SoundCue } from './SoundCues';

/** The balance of the whole mix. */
const MIX = {
  effects: 0.9,
  crowd: 0.72,
  menu: 0.8,
  /** A drizzle: behind the crowd's murmur, never over it. */
  rain: 0.1,
  music: 0.58,
  /** Everything passes a limiter, so a goal (whistle, roar and net at once) never distorts. */
  limit: { threshold: -9, knee: 5, ratio: 14, attack: 0.002, release: 0.16 },
  /** Each strike differs a little in pitch and loudness, like the real thing. */
  pitchSpread: 0.09,
  gainSpread: 0.16,
  /** Quiet sounds are dropped when this many are already sounding. */
  busy: 26,
} as const;

/** The recordings, and where in them a kind of hit is found: the first one, how many follow each other, and how long each is (s). */
export type SampleId = 'ball' | 'post' | 'turf' | 'rain';
const HITS = {
  kick: { sample: 'ball', from: 0, takes: 5, length: 0.2 },
  bounce: { sample: 'ball', from: 1, takes: 5, length: 0.2 },
  post: { sample: 'post', from: 0, takes: 3, length: 0.6 },
  step: { sample: 'turf', from: 0, takes: 8, length: 0.2 },
  brush: { sample: 'turf', from: 1.6, takes: 4, length: 0.4 },
  land: { sample: 'turf', from: 3.2, takes: 2, length: 0.3 },
} as const satisfies Record<string, { readonly sample: SampleId; readonly from: number; readonly takes: number; readonly length: number }>;

/** The recorded rain is the same again after this long (s); the file is a little longer than that at both ends. */
const RAIN_LOOP = { from: 0.08, length: 11 } as const;

/** Sounds the crowd makes way for, and by how much. */
const PIERCING: Partial<Record<SoundCue['kind'], number>> = { shot: 0.45, post: 0.4, whistle: 0.6, block: 0.7 };
const MINOR: ReadonlySet<SoundCue['kind']> = new Set<SoundCue['kind']>(['step', 'cut', 'touch', 'move']);

/** Where one sound goes: its own gain, place and share of the echo. */
interface Voice {
  readonly out: AudioNode;
  readonly t: number;
  /** Pitch factor (variation, slow motion). */
  readonly p: number;
}

/**
 * Turns sound cues into sound. The ball and the goal post are recordings (`samples/`, public domain);
 * everything else is synthesised with the Web Audio API or rendered by `CrowdClips`.
 *
 * Until the recording is there, or without it, a ball strike is a falling sine, the thump, with a
 * little of the slap of the boot. Works on a live
 * or an offline context, so the balance can be measured.
 */
export class SoundEngine {
  /** Where the music goes in. */
  readonly music: GainNode;
  /** What leaves the mixer (for meters). */
  readonly output: AudioNode;
  private readonly master: GainNode;
  private readonly effects: GainNode;
  private readonly menu: GainNode;
  private readonly rain: GainNode;
  private readonly echo: ConvolverNode;
  private readonly crowdVolume: GainNode;
  private readonly crowdFilter: BiquadFilterNode;
  private readonly crowdDuck: GainNode;
  private readonly murmur: GainNode;
  private readonly buzz: GainNode;
  readonly noise: AudioBuffer;
  private readonly clips = new Map<ClipId, AudioBuffer>();
  private readonly lastClip = new Map<ClipId, number>();
  private readonly samples = new Map<SampleId, AudioBuffer>();
  /** The take of each kind that was heard last. */
  private readonly lastTake: Record<keyof typeof HITS, number> = { kick: 0, bounce: 0, post: 0, step: 0, brush: 0, land: 0 };
  private sounding = 0;
  private whistleFree = 0;
  private sceneAt = -1;
  private rainLevel = 0;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly random: () => number = Math.random,
  ) {
    const gain = (value: number, to: AudioNode): GainNode => {
      const g = ctx.createGain();
      g.gain.value = value;
      g.connect(to);
      return g;
    };
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = MIX.limit.threshold;
    limiter.knee.value = MIX.limit.knee;
    limiter.ratio.value = MIX.limit.ratio;
    limiter.attack.value = MIX.limit.attack;
    limiter.release.value = MIX.limit.release;
    limiter.connect(ctx.destination);
    this.output = limiter;
    this.master = gain(1, limiter);
    this.effects = gain(MIX.effects, this.master);
    this.menu = gain(MIX.menu, this.master);
    this.rain = gain(0, this.master);
    this.music = gain(MIX.music, this.master);

    this.echo = ctx.createConvolver();
    this.echo.normalize = false;
    this.echo.buffer = this.toBuffer(courtEcho(ctx.sampleRate));
    this.echo.connect(gain(0.5, this.master));

    this.crowdVolume = gain(MIX.crowd, this.master);
    this.crowdFilter = ctx.createBiquadFilter();
    this.crowdFilter.type = 'lowpass';
    this.crowdFilter.frequency.value = 12000;
    this.crowdFilter.connect(this.crowdVolume);
    this.crowdDuck = gain(1, this.crowdFilter);
    this.murmur = gain(0, this.crowdDuck);
    this.buzz = gain(0, this.crowdDuck);

    // Two seconds of white noise, shared by every noisy sound.
    const n = Math.floor(ctx.sampleRate * 2);
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
  }

  /** A clip is ready: loops start at once (their level decides whether they are heard). */
  addClip(id: ClipId, clip: StereoClip): void {
    const buffer = this.toBuffer(clip);
    this.clips.set(id, buffer);
    if (!LOOPS.has(id)) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.connect(id === 'murmur' ? this.murmur : this.buzz);
    src.start();
  }

  /** A recording, laid out as `HITS` says. */
  addSample(id: SampleId, buffer: AudioBuffer): void {
    this.samples.set(id, buffer);
    if (id !== 'rain') return;
    // It goes round and round; its level decides whether it is heard. Without the recording rain is silent.
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = RAIN_LOOP.from;
    src.loopEnd = RAIN_LOOP.from + RAIN_LOOP.length;
    src.connect(this.rain);
    src.start(0, RAIN_LOOP.from);
  }

  setVolume(volume: number): void {
    this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.05);
  }

  setCrowdVolume(volume: number): void {
    this.crowdVolume.gain.setTargetAtTime(MIX.crowd * volume, this.ctx.currentTime, 0.05);
  }

  /** How the stand sounds now. `muffled` puts it behind a wall (a paused match). Call as often as you like. */
  setCrowd(scene: CrowdScene, muffled = false): void {
    const now = this.ctx.currentTime;
    if (this.sceneAt >= 0 && now - this.sceneAt < 0.1) return;
    this.sceneAt = now;
    const { level, heat } = scene;
    this.murmur.gain.setTargetAtTime(level * (0.34 - 0.2 * heat), now, 0.2);
    this.buzz.gain.setTargetAtTime(level * heat * 0.42, now, 0.2);
    this.crowdFilter.frequency.setTargetAtTime(muffled ? 520 : 12000, now, 0.12);
  }

  setRain(level: number): void {
    if (level === this.rainLevel) return;
    this.rainLevel = level;
    this.rain.gain.setTargetAtTime(MIX.rain * level, this.ctx.currentTime, 0.4);
  }

  /** `pan` from -1 (left edge of the screen) to 1; `rate` below 1 is slow motion. */
  play(cue: SoundCue, pan = 0, rate = 1): void {
    if (this.sounding >= MIX.busy && MINOR.has(cue.kind)) return;
    const t = this.ctx.currentTime + 0.005 + (cue.delay ?? 0);
    const k = cue.intensity;
    const p = rate * (1 + (this.random() - 0.5) * MIX.pitchSpread);
    const loud = 1 + (this.random() - 0.5) * MIX.gainSpread;
    const duck = PIERCING[cue.kind];
    if (duck !== undefined && k > 0.5) this.duck(t, duck);
    /** A place for this sound: `gain` overall, `echo` its share of the court's echo. */
    const voice = (echo: number, gain = 1): Voice => ({ out: this.place(gain * loud, pan, echo), t, p });
    /** The ball's own place: no echo, the same every time but for slow motion, and as loud as without a place (the panner takes 3 dB). */
    const plain = (): Voice => ({ out: this.place(Math.SQRT2 / MIX.effects, pan, 0), t, p: rate });

    switch (cue.kind) {
      // The ball: a recorded hit, lower and duller the softer it is struck. Dry, and close.
      case 'shot': {
        const v = plain();
        if (this.hit(v, 'kick', 0.5 + 0.62 * k, 1.04 - 0.1 * k, 5000 + 9000 * k)) break;
        this.thump(v, 150, 45, 0.16, 0.55 + 0.45 * k);
        this.slap(v, 1400, 0.035, 0.35 + 0.4 * k);
        break;
      }
      case 'pass': {
        const v = plain();
        if (this.hit(v, 'kick', 0.2 + 0.28 * k, 1.2 - 0.08 * k, 1700 + 1900 * k)) break;
        this.thump(v, 200, 80, 0.09, 0.25 + 0.25 * k);
        this.slap(v, 1800, 0.02, 0.15 + 0.15 * k);
        break;
      }
      case 'lob': {
        const v = plain();
        if (this.hit(v, 'kick', 0.42 + 0.34 * k, 1.02, 2600 + 2400 * k)) break;
        this.thump(v, 170, 60, 0.12, 0.35 + 0.3 * k);
        this.slap(v, 1200, 0.03, 0.2);
        break;
      }
      case 'throw':
        this.slap(plain(), 900, 0.05, 0.2 + 0.1 * k);
        break;
      case 'head': {
        const v = plain();
        if (!this.hit(v, 'bounce', 0.26 + 0.24 * k, 1.12, 1500)) this.thump(v, 230, 120, 0.07, 0.22 + 0.18 * k);
        break;
      }
      case 'touch': {
        // A dribble: the same leather, stroked. Short, so that quick feet stay apart.
        const v = plain();
        if (!this.hit(v, 'bounce', 0.09 + 0.1 * k, 1.3 + 0.12 * k, 1500, 0.07)) this.thump(v, 260, 140, 0.05, 0.08 + 0.06 * k);
        break;
      }
      case 'trap': {
        const v = plain();
        if (!this.hit(v, 'kick', 0.09 + 0.16 * k, 1.12, 1100, 0.1)) this.thump(v, 190, 90, 0.07, 0.1 + 0.14 * k);
        break;
      }
      case 'block': {
        const v = plain();
        if (this.hit(v, 'kick', 0.32 + 0.3 * k, 0.94, 1600)) break;
        this.thump(v, 140, 65, 0.1, 0.28 + 0.24 * k);
        this.slap(v, 620, 0.05, 0.2);
        break;
      }
      case 'bounce': {
        const v = plain();
        if (!this.hit(v, 'bounce', 0.07 + 0.36 * k, 1, 2200 + 3000 * k)) this.thump(v, 120, 70, 0.08, 0.08 + 0.25 * k);
        break;
      }
      case 'post': {
        // The ball against a steel tube: the thud of the leather, and the tube humming after it. Harder is brighter and longer.
        const v = plain();
        if (!this.hit(v, 'kick', 0.3 + 0.4 * k, 0.92, 1500 + 1500 * k)) this.thump(v, 170, 70, 0.1, 0.3 + 0.2 * k);
        if (this.hit(v, 'post', 0.34 + 0.46 * k, 0.8, 1500 + 2300 * k, 0.32 + 0.24 * k)) break;
        for (const [hz, g, length] of [[289, 0.05, 0.3], [514, 0.16, 0.5], [690, 0.13, 0.45], [836, 0.05, 0.3], [1316, 0.03, 0.18]] as const) this.ring(v, hz, length, g * (0.6 + 0.6 * k));
        break;
      }
      case 'net': {
        const v = voice(0.1);
        this.sweep(v, 4600, 1500, 0.34, 0.5 + 0.5 * k, 0.7);
        this.thump(v, 120, 70, 0.12, 0.1 + 0.14 * k);
        // The mesh rattling against its frame as it settles.
        for (let i = 0; i < 6; i++) this.slap({ ...v, t: t + 0.07 + i * 0.045 + this.random() * 0.025 }, 2300 + this.random() * 1700, 0.012, (0.34 * k + 0.08) * (1 - i / 7));
        break;
      }
      case 'catch': {
        const v = plain();
        this.thump(v, 110, 60, 0.1, 0.35 + 0.2 * k);
        this.slap(v, 600, 0.06, 0.25);
        break;
      }
      case 'parry': {
        const v = plain();
        this.slap(v, 1600, 0.05, 0.35 + 0.2 * k);
        this.thump(v, 160, 80, 0.07, 0.25);
        break;
      }
      case 'tackle':
        // The ball is poked away, and a boot goes through the grass. Nobody is hit.
        if (this.hit(plain(), 'kick', 0.16 + 0.14 * k, 1.22, 1500) && this.hit(plain(), 'brush', 0.35 + 0.4 * k, 1.1, 3200, 0.26)) break;
        this.sweep(plain(), 500, 300, 0.16, 0.18 * k + 0.08);
        break;
      case 'slide':
        // Kit and skin over turf: one long brush running into another.
        if (this.hit(voice(0.02), 'brush', 0.95 * k, 0.86, 3000)) {
          const on = voice(0.02);
          this.hit({ ...on, t: on.t + 0.24 }, 'brush', 0.6 * k, 0.78, 2200);
          break;
        }
        for (let i = 0; i < 5; i++) this.sweep({ out: this.place(1 - i * 0.16, pan, 0.05), t: t + i * 0.075, p }, 1500 - i * 150, 700, 0.13, 0.75 * k);
        break;
      case 'step': {
        const v = voice(0.02);
        // His weight on the turf, a little lower and fuller the harder he runs. Left and right are not quite alike.
        const foot = cue.foot === 1 ? 0.95 : 1.03;
        if (this.hit(v, 'step', 0.22 * k, (1.04 - 0.08 * k) * foot, 2400 + 2600 * k)) break;
        this.slap(v, 520, 0.036, 0.62 * k, 0.7);
        this.slap(v, 2100, 0.02, 0.26 * k, 0.8);
        break;
      }
      case 'cut':
        if (this.hit(voice(0.03), 'brush', 0.5 * k, 1.16, 3400, 0.22)) break;
        this.sweep(voice(0.03), 1900, 800, 0.12, 0.6 * k);
        break;
      case 'fall': {
        const v = voice(0.03);
        if (this.hit(v, 'land', 0.6 * k, 0.9, 900)) {
          this.hit({ ...v, t: v.t + 0.03 }, 'brush', 0.72 * k, 0.9, 2600);
          break;
        }
        this.thump(v, 110, 52, 0.13, 0.42 * k);
        this.slap(v, 420, 0.11, 1.3 * k, 0.7);
        this.sweep({ ...v, t: t + 0.05 }, 1200, 600, 0.2, 0.35 * k);
        break;
      }
      case 'whistle': {
        // Two decisions at once (a foul and a card) are whistled one after the other.
        let at = Math.max(t, Math.min(this.whistleFree, t + 1.2));
        for (const length of cue.blasts) {
          this.whistle(at, length, 0.17 * k);
          at += length + 0.14;
        }
        this.whistleFree = at;
        break;
      }
      case 'roar':
        this.clip('roar', t, 1.05 * k, 0.75);
        break;
      case 'ooh':
        this.clip('ooh', t, 0.6 * k, 0.5);
        break;
      case 'groan':
        this.clip('groan', t, 0.72 * k, 0.8);
        break;
      case 'applause':
        this.clip('applause', t, 0.85 * k, 0.6);
        break;
      case 'clap':
        this.clip('clap', t, 0.6 * k, 0);
        break;
      case 'heart':
        for (const [after, g] of [[0, 1], [0.19, 0.62]] as const) {
          const v: Voice = { out: this.place(1, 0, 0), t: t + after, p: 1 };
          this.thump(v, 78, 44, 0.15, 0.6 * k * g);
          this.knock(v, 260, 150, 0.09, 0.42 * k * g);
        }
        break;
      case 'move':
        this.blip(t, 760, 760, 0.03, 0.045);
        break;
      case 'select':
        this.blip(t, 620, 620, 0.045, 0.075);
        this.blip(t + 0.05, 930, 930, 0.08, 0.075);
        break;
      case 'back':
        this.blip(t, 620, 410, 0.09, 0.065);
        break;
      case 'tick':
        this.slap(this.inMenu(t), 2600, 0.012, 0.26 + 0.2 * k);
        break;
      case 'card':
        this.slap(this.inMenu(t), 1500, 0.03, 0.36 + 0.2 * k);
        this.knock(this.inMenu(t), 260, 170, 0.04, 0.16);
        break;
      case 'coin':
        this.ring(this.inMenu(t), 1320 * (1 + 0.5 * k), 0.12, 0.08);
        this.ring(this.inMenu(t + 0.06), 1760 * (1 + 0.5 * k), 0.24, 0.08);
        break;
      case 'lucky':
        for (let i = 0; i < 5; i++) this.ring(this.inMenu(t + i * 0.07), 660 * 2 ** (i / 4), 0.38, 0.08 + 0.02 * k);
        break;
    }
  }

  // ---------------------------------------------------------------------------

  private toBuffer(clip: StereoClip): AudioBuffer {
    const b = this.ctx.createBuffer(2, clip.left.length, clip.rate);
    b.copyToChannel(clip.left, 0);
    b.copyToChannel(clip.right, 1);
    return b;
  }

  private inMenu(t: number): Voice {
    return { out: this.menu, t, p: 1 };
  }

  /** The gain and place of one sound, with its share of the echo. */
  private place(gain: number, pan: number, echo: number): AudioNode {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = gain;
    if (typeof ctx.createStereoPanner === 'function') {
      const where = ctx.createStereoPanner();
      where.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(where).connect(this.effects);
    } else g.connect(this.effects);
    if (echo > 0) {
      const send = ctx.createGain();
      send.gain.value = echo;
      g.connect(send).connect(this.echo);
    }
    return g;
  }

  /** The crowd dips for a moment, so the sound that matters cuts through. */
  private duck(t: number, to: number): void {
    const g = this.crowdDuck.gain;
    g.setTargetAtTime(to, t, 0.012);
    g.setTargetAtTime(1, t + 0.13, 0.16);
  }

  /** One of the crowd's reactions. The same one does not start again on top of itself. */
  private clip(id: ClipId, t: number, gain: number, again: number): void {
    const buffer = this.clips.get(id);
    if (!buffer || t - (this.lastClip.get(id) ?? -99) < again) return;
    this.lastClip.set(id, t);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.96 + this.random() * 0.09;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.crowdFilter);
    this.count(src);
    src.start(t);
  }

  /**
   * One of the recorded hits, never the same twice running, at a pitch and with everything above `dull` (Hz)
   * taken off. `length`: faded out by then. False while there is no recording.
   */
  private hit(v: Voice, kind: keyof typeof HITS, gain: number, pitch: number, dull: number, length: number = HITS[kind].length): boolean {
    const { sample, from, takes, length: whole } = HITS[kind];
    const buffer = this.samples.get(sample);
    if (!buffer) return false;
    const take = (this.lastTake[kind] + 1 + Math.floor(this.random() * (takes - 1))) % takes;
    this.lastTake[kind] = take;
    const rate = v.p * pitch * (1 + (this.random() - 0.5) * 0.06);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = Math.min(dull, this.ctx.sampleRate * 0.45);
    f.Q.value = 0.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, v.t);
    if (length < whole) g.gain.setTargetAtTime(0, v.t + length * 0.4, length * 0.2);
    src.connect(f).connect(g).connect(v.out);
    this.count(src);
    src.start(v.t, from + take * whole, whole);
    return true;
  }

  private count(node: AudioScheduledSourceNode): void {
    this.sounding++;
    node.onended = () => {
      this.sounding--;
    };
  }

  /** Falling sine: the weight of a strike. */
  private thump(v: Voice, from: number, to: number, length: number, gain: number): void {
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(from * v.p, v.t);
    osc.frequency.exponentialRampToValueAtTime(to * v.p, v.t + length);
    osc.connect(this.envelope(v, 0.003, length, gain));
    osc.start(v.t);
    osc.stop(v.t + length + 0.05);
  }

  /** The hollow knock of the ball: like a thump, but where small speakers can play it. */
  private knock(v: Voice, from: number, to: number, length: number, gain: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(from * v.p, v.t);
    osc.frequency.exponentialRampToValueAtTime(to * v.p, v.t + length);
    osc.connect(this.envelope(v, 0.0015, length, gain));
    osc.start(v.t);
    osc.stop(v.t + length + 0.05);
  }

  /** Short band-passed noise: leather on boot, gloves, a stud on turf. */
  private slap(v: Voice, hz: number, length: number, gain: number, q = 1.2): void {
    const src = this.noiseSource(v.t, length + 0.05);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = hz * v.p;
    f.Q.value = q;
    src.connect(f).connect(this.envelope(v, 0.0015, length, gain));
  }

  /** Noise whose filter glides: air, net, scrape. */
  private sweep(v: Voice, from: number, to: number, length: number, gain: number, q = 0.9): void {
    const src = this.noiseSource(v.t, length + 0.05);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(from * v.p, v.t);
    f.frequency.exponentialRampToValueAtTime(to * v.p, v.t + length);
    f.Q.value = q;
    src.connect(f).connect(this.envelope(v, 0.014, length, gain));
  }

  /** A decaying partial (steel, coins). */
  private ring(v: Voice, hz: number, length: number, gain: number): void {
    const osc = this.ctx.createOscillator();
    osc.frequency.value = hz * v.p;
    osc.connect(this.envelope(v, 0.002, length, gain));
    osc.start(v.t);
    osc.stop(v.t + length + 0.05);
  }

  /** A soft square-wave blip: the sound of the pixel menus. */
  private blip(t: number, from: number, to: number, length: number, gain: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2400;
    osc.connect(f).connect(this.envelope(this.inMenu(t), 0.002, length, gain));
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** Pea whistle: two close tones, chopped by the pea, over the breath that drives them. */
  private whistle(t: number, length: number, gain: number): void {
    const ctx = this.ctx;
    const out = this.place(1, 0.12, 0.35);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain, t + 0.014);
    env.gain.setValueAtTime(gain, t + Math.max(0.03, length - 0.05));
    env.gain.linearRampToValueAtTime(0, t + length);
    const chop = ctx.createGain();
    chop.gain.value = 0.68;
    const pea = ctx.createOscillator();
    pea.frequency.setValueAtTime(24, t);
    pea.frequency.linearRampToValueAtTime(37, t + 0.12);
    const depth = ctx.createGain();
    depth.gain.value = 0.32;
    pea.connect(depth).connect(chop.gain);
    const wobble = ctx.createGain();
    wobble.gain.value = 65;
    pea.connect(wobble);
    for (const [hz, g] of [[2790, 0.62], [3130, 0.5], [5760, 0.1]] as const) {
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(hz * 0.93, t);
      osc.frequency.linearRampToValueAtTime(hz, t + 0.03);
      osc.frequency.setValueAtTime(hz, t + Math.max(0.04, length - 0.05));
      osc.frequency.linearRampToValueAtTime(hz * 0.95, t + length);
      wobble.connect(osc.frequency);
      const share = ctx.createGain();
      share.gain.value = g;
      osc.connect(share).connect(chop);
      osc.start(t);
      osc.stop(t + length + 0.02);
    }
    const breath = this.noiseSource(t, length + 0.02);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 3300;
    f.Q.value = 1.4;
    const puff = ctx.createGain();
    puff.gain.value = 0.5;
    breath.connect(f).connect(puff).connect(chop);
    chop.connect(env).connect(out);
    pea.start(t);
    pea.stop(t + length + 0.02);
  }

  private noiseSource(t: number, length: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    this.count(src);
    src.start(t, this.random() * 1.5);
    src.stop(t + length);
    return src;
  }

  /** Attack and decay, into the voice's place. */
  private envelope(v: Voice, attack: number, length: number, gain: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, v.t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), v.t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, v.t + length);
    g.connect(v.out);
    return g;
  }
}
