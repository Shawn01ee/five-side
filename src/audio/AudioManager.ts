import { MusicPlayer } from './Music';
import type { SoundCue } from './SoundCues';

/** What the game asks of its audio, so a silent stand-in works in tests and old browsers. */
export interface IGameAudio {
  play(cue: SoundCue): void;
  /** Crowd hum level, 0–1 (eased internally). */
  setCrowd(tension: number): void;
  /** Rain on the court and the roof, 0 (dry) to 1. */
  setRain(level: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  /** Background music loudness 0–1. Zero fades it out and stops it. */
  setMusicLevel(level: number): void;
  readonly muted: boolean;
}

type AudioContextCtor = new () => AudioContext;

/**
 * Every sound is synthesised with the Web Audio API — no recorded samples, so there is
 * nothing to license. A ball strike is a falling sine "thump" plus a filtered noise slap;
 * the post rings with a few inharmonic partials; the net is a high-passed swish; the
 * referee's pea whistle is a trilled tone with breath noise; the crowd is looped
 * band-passed noise whose level follows the play, swelling into a roar for goals.
 *
 * Browsers only allow audio after a user gesture, so the context is created and resumed
 * on the first key press or touch.
 */
export class AudioManager implements IGameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private crowdGain: GainNode | null = null;
  private crowdFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private rainLevel = 0;
  private noise: AudioBuffer | null = null;
  private volume = 0.7;
  private _muted = false;
  private crowdLevel = 0.15;
  private roarUntil = 0;
  private music: MusicPlayer | null = null;
  private musicLevel = 0;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private primed = false;

  constructor(private readonly win: Window) {
    win.addEventListener('keydown', this.unlock, { capture: true });
    win.addEventListener('pointerdown', this.unlock, { capture: true });
    // iOS Safari only counts a finished touch or a click as the gesture that may start audio
    // (a pointerdown is not enough), and the controls swallow some of the others.
    for (const type of ['touchstart', 'touchend', 'pointerup', 'click'] as const) win.addEventListener(type, this.unlock, { capture: true });
    // A hidden tab is silent, and the music carries on from where it was when it returns.
    win.document.addEventListener('visibilitychange', this.onVisibility);
  }

  static supported(win: Window): boolean {
    return typeof (win as unknown as { AudioContext?: unknown }).AudioContext === 'function';
  }

  get muted(): boolean {
    return this._muted;
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.applyMaster();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.applyMaster();
  }

  setMusicLevel(level: number): void {
    this.musicLevel = Math.min(1, Math.max(0, level));
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    const music = this.music;
    if (!music) return;
    if (this.musicLevel > 0.001) {
      if (!music.running) music.start(); // always from the top of the loop
      music.setLevel(this.musicLevel);
    } else if (music.running) {
      // Fade out, then stop the clock (the notes already scheduled are inaudible by then).
      music.setLevel(0);
      this.stopTimer = setTimeout(() => {
        music.stop();
        this.stopTimer = null;
      }, 1800);
    }
  }

  setCrowd(tension: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.crowdGain || !this.crowdFilter) return;
    if (ctx.currentTime < this.roarUntil) return;
    this.crowdLevel += (tension - this.crowdLevel) * 0.05;
    const now = ctx.currentTime;
    this.crowdGain.gain.setTargetAtTime(0.025 + 0.11 * this.crowdLevel, now, 0.25);
    this.crowdFilter.frequency.setTargetAtTime(650 + 900 * this.crowdLevel, now, 0.3);
  }

  setRain(level: number): void {
    if (level === this.rainLevel) return;
    this.rainLevel = level;
    if (this.ctx && this.rainGain) this.rainGain.gain.setTargetAtTime(0.05 * level, this.ctx.currentTime, 0.4);
  }

  play(cue: SoundCue): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this._muted || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.005;
    const k = cue.intensity;
    switch (cue.kind) {
      case 'shot':
        this.thump(t, 150, 45, 0.16, 0.55 + 0.45 * k);
        this.slap(t, 1400, 0.035, 0.35 + 0.4 * k);
        break;
      case 'pass':
        this.thump(t, 200, 80, 0.09, 0.25 + 0.25 * k);
        this.slap(t, 1800, 0.02, 0.15 + 0.15 * k);
        break;
      case 'lob':
        this.thump(t, 170, 60, 0.12, 0.35 + 0.3 * k);
        this.slap(t, 1200, 0.03, 0.2);
        this.sweep(t + 0.03, 500, 1600, 0.3, 0.06 + 0.05 * k);
        break;
      case 'throw':
        this.slap(t, 900, 0.05, 0.2 + 0.1 * k);
        break;
      case 'touch':
        this.thump(t, 260, 140, 0.05, 0.08 + 0.06 * k);
        break;
      case 'bounce':
        this.thump(t, 120, 70, 0.08, 0.08 + 0.25 * k);
        break;
      case 'post':
        for (const [f, g] of [
          [880, 0.22],
          [1320, 0.14],
          [2140, 0.08],
          [3170, 0.05],
        ] as const) {
          this.ring(t, f, 0.9, g * (0.5 + 0.5 * k));
        }
        this.slap(t, 2500, 0.02, 0.3);
        break;
      case 'net':
        this.sweep(t, 4000, 2500, 0.45, 0.12 + 0.18 * k, 'highpass');
        break;
      case 'catch':
        this.thump(t, 110, 60, 0.1, 0.35 + 0.2 * k);
        this.slap(t, 600, 0.06, 0.25);
        break;
      case 'parry':
        this.slap(t, 1600, 0.05, 0.35 + 0.2 * k);
        this.thump(t, 160, 80, 0.07, 0.25);
        break;
      case 'tackle':
        this.sweep(t, 500, 300, 0.16, 0.18 * k + 0.08);
        break;
      case 'whistle': {
        let at = t;
        for (const length of cue.blasts) {
          this.whistle(at, length, 0.16 * k);
          at += length + 0.16;
        }
        break;
      }
      case 'roar':
        this.roar(t, k);
        break;
      case 'ooh':
        this.swell(t, 0.35 * k, 0.9);
        break;
      case 'tick':
        this.slap(t, 2600, 0.012, 0.12 + 0.1 * k);
        break;
      case 'card':
        this.slap(t, 1500, 0.03, 0.16 + 0.1 * k);
        this.thump(t, 190, 110, 0.05, 0.14);
        break;
      case 'coin':
        this.ring(t, 1320 * (1 + 0.5 * k), 0.12, 0.07);
        this.ring(t + 0.06, 1760 * (1 + 0.5 * k), 0.2, 0.07);
        break;
      case 'lucky':
        for (let i = 0; i < 5; i++) this.ring(t + i * 0.07, 660 * 2 ** (i / 4), 0.35, 0.08 + 0.02 * k);
        break;
    }
  }

  // ---------------------------------------------------------------------------

  private readonly unlock = (): void => {
    if (!this.ctx) this.init();
    const ctx = this.ctx;
    if (!ctx) return;
    // Sound on a phone with the silent switch on: play as media, not as a ringer sound (Safari 16.4+).
    const session = (this.win.navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== 'playback') session.type = 'playback';
    // 'suspended' and Safari's 'interrupted': try again on every gesture until it runs.
    if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
    if (!this.primed) {
      // A silent buffer played inside the gesture finishes the unlock on iOS.
      const b = ctx.createBuffer(1, 1, 22050);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
      this.primed = true;
    }
  };

  private readonly onVisibility = (): void => {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.win.document.hidden) void ctx.suspend();
    else void ctx.resume();
  };

  private init(): void {
    const Ctor = (this.win as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }).AudioContext ??
      (this.win as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.applyMaster();

    // Two seconds of white noise, shared by every noisy sound.
    const len = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    this.noise = buffer;

    // Crowd bed: looped noise through a band-pass, slowly breathing.
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    this.crowdFilter = ctx.createBiquadFilter();
    this.crowdFilter.type = 'bandpass';
    this.crowdFilter.frequency.value = 800;
    this.crowdFilter.Q.value = 0.6;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0.03;
    src.connect(this.crowdFilter).connect(this.crowdGain).connect(this.master);
    src.start();

    // Rain bed: the same noise, only its hiss (high-passed), silent until it rains.
    const drops = ctx.createBufferSource();
    drops.buffer = buffer;
    drops.loop = true;
    drops.playbackRate.value = 0.83; // out of step with the crowd's loop
    const hiss = ctx.createBiquadFilter();
    hiss.type = 'highpass';
    hiss.frequency.value = 2600;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0.05 * this.rainLevel;
    drops.connect(hiss).connect(this.rainGain).connect(this.master);
    drops.start();

    // Start the selected music level once the first input has unlocked audio.
    this.music = new MusicPlayer(ctx, this.master, buffer);
    this.music.setLevel(this.musicLevel);
    if (this.musicLevel > 0.001) this.music.start();
  }

  private applyMaster(): void {
    if (!this.master || !this.ctx) return;
    this.master.gain.setTargetAtTime(this._muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  /** Falling sine: the body of a ball strike or a bounce. */
  private thump(t: number, from: number, to: number, length: number, gain: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    const g = this.envelope(t, 0.003, length, gain);
    osc.connect(g);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** Short band-passed noise: leather on boot, gloves. */
  private slap(t: number, freq: number, length: number, gain: number): void {
    const src = this.noiseSource(t, length + 0.05);
    const f = this.ctx!.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 1.2;
    src.connect(f).connect(this.envelope(t, 0.002, length, gain));
  }

  /** Noise whose filter glides: whoosh, net swish, scuff. */
  private sweep(t: number, from: number, to: number, length: number, gain: number, type: BiquadFilterType = 'bandpass'): void {
    const src = this.noiseSource(t, length + 0.05);
    const f = this.ctx!.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + length);
    f.Q.value = 0.8;
    src.connect(f).connect(this.envelope(t, 0.01, length, gain));
  }

  /** A decaying partial (the post's ring). */
  private ring(t: number, freq: number, length: number, gain: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    osc.connect(this.envelope(t, 0.002, length, gain));
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** Pea whistle: a ~2.9 kHz tone trilled by the pea, plus breath. */
  private whistle(t: number, length: number, gain: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 2900;
    const trill = ctx.createOscillator();
    trill.frequency.value = 32;
    const depth = ctx.createGain();
    depth.gain.value = 170;
    trill.connect(depth).connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.setValueAtTime(gain, t + length - 0.04);
    g.gain.linearRampToValueAtTime(0, t + length);
    osc.connect(g).connect(this.master!);
    osc.start(t);
    trill.start(t);
    osc.stop(t + length + 0.02);
    trill.stop(t + length + 0.02);
    this.slap(t, 3200, length * 0.9, gain * 0.35);
  }

  /** Goal: the crowd bed jumps up and stays loud for a few seconds. */
  private roar(t: number, k: number): void {
    if (!this.crowdGain || !this.crowdFilter) return;
    this.roarUntil = t + 3.2;
    const g = this.crowdGain.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.32 * k + 0.05, t, 0.08);
    g.setTargetAtTime(0.08, t + 2.2, 0.6);
    this.crowdFilter.frequency.cancelScheduledValues(t);
    this.crowdFilter.frequency.setTargetAtTime(1500, t, 0.1);
    this.crowdFilter.frequency.setTargetAtTime(900, t + 2.2, 0.6);
    this.crowdLevel = 0.6;
  }

  /** Near miss / save: a short swell of the crowd. */
  private swell(t: number, amount: number, length: number): void {
    if (!this.crowdGain || t < this.roarUntil) return;
    const g = this.crowdGain.gain;
    g.setTargetAtTime(0.06 + amount * 0.4, t, 0.06);
    g.setTargetAtTime(0.03 + 0.11 * this.crowdLevel, t + length, 0.35);
  }

  private noiseSource(t: number, length: number): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 1.5);
    src.stop(t + length);
    return src;
  }

  /** Attack/decay gain stage connected to the master bus. */
  private envelope(t: number, attack: number, length: number, gain: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    g.connect(this.master!);
    return g;
  }
}

/** Silent stand-in (tests, browsers without Web Audio). */
export class SilentAudio implements IGameAudio {
  muted = false;
  play(): void {}
  setCrowd(): void {}
  setRain(): void {}
  setVolume(): void {}
  setMuted(muted: boolean): void {
    this.muted = muted;
  }
  setMusicLevel(): void {}
}
