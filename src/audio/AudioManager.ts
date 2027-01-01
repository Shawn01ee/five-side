import type { CrowdScene } from './CrowdMood';
import ballUrl from './samples/ball.wav?url';
import postUrl from './samples/post.wav?url';
import rainUrl from './samples/rain.mp3?url';
import turfUrl from './samples/turf.wav?url';
import { CLIP_ORDER, renderClip, type ClipId } from './CrowdClips';
import type { StereoClip } from './Dsp';
import { MusicPlayer } from './Music';
import type { SoundCue } from './SoundCues';
import { SoundEngine, type SampleId } from './SoundEngine';

/** What the game asks of its audio, so a silent stand-in works in tests and old browsers. */
export interface IGameAudio {
  /** `pan` from -1 (left edge of the screen) to 1; `rate` below 1 is slow motion. */
  play(cue: SoundCue, pan?: number, rate?: number): void;
  /** What the stand is doing; `muffled` while the match is paused. */
  setCrowd(scene: CrowdScene, muffled?: boolean): void;
  /** Rain on the court and the roof, 0 (dry) to 1. */
  setRain(level: number): void;
  setVolume(volume: number): void;
  /** The crowd's own volume, on top of the overall one. */
  setCrowdVolume(volume: number): void;
  setMuted(muted: boolean): void;
  /** Background music loudness 0–1. Zero fades it out and stops it. */
  setMusicLevel(level: number): void;
  readonly muted: boolean;
}

type AudioContextCtor = new () => AudioContext;

/** The crowd is rendered in slices this long (ms), with a pause between them, so no frame is lost to it. */
const SLICE_MS = 5;
const SLICE_PAUSE_MS = 14;

/**
 * The browser's side of the sound: starting it, volumes, the music, and a tab going to the
 * background. `SoundEngine` makes the sounds themselves.
 *
 * Browsers only allow audio after a user gesture, so the context is created and resumed
 * on the first key press or touch.
 */
export class AudioManager implements IGameAudio {
  private ctx: AudioContext | null = null;
  private engine: SoundEngine | null = null;
  private volume = 0.7;
  private crowdVolume = 1;
  private _muted = false;
  private rainLevel = 0;
  private rainAsked = false;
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
    this.applyVolume();
  }

  setCrowdVolume(volume: number): void {
    this.crowdVolume = Math.min(1, Math.max(0, volume));
    this.applyVolume();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.applyVolume();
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

  setCrowd(scene: CrowdScene, muffled = false): void {
    this.engine?.setCrowd(scene, muffled);
  }

  setRain(level: number): void {
    this.rainLevel = level;
    this.engine?.setRain(level);
    this.fetchRain();
  }

  play(cue: SoundCue, pan = 0, rate = 1): void {
    if (!this.engine || this._muted || this.ctx?.state !== 'running') return;
    this.engine.play(cue, pan, rate);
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
    const engine = new SoundEngine(ctx);
    this.engine = engine;
    this.applyVolume();
    engine.setRain(this.rainLevel);
    void this.fetchSample(ctx, engine, 'ball', ballUrl);
    void this.fetchSample(ctx, engine, 'post', postUrl);
    void this.fetchSample(ctx, engine, 'turf', turfUrl);
    this.fetchRain();
    this.gatherCrowd(engine);

    // Start the selected music level once the first input has unlocked audio.
    this.music = new MusicPlayer(ctx, engine.music, engine.noise);
    this.music.setLevel(this.musicLevel);
    if (this.musicLevel > 0.001) this.music.start();
  }

  /** The rain is only fetched once it rains. */
  private fetchRain(): void {
    if (this.rainAsked || this.rainLevel <= 0 || !this.ctx || !this.engine) return;
    this.rainAsked = true;
    void this.fetchSample(this.ctx, this.engine, 'rain', rainUrl);
  }

  /** A recording. Without it (offline, an old browser) the engine makes the sound itself. */
  private async fetchSample(ctx: AudioContext, engine: SoundEngine, id: SampleId, url: string): Promise<void> {
    try {
      const file = await fetch(url);
      if (file.ok) engine.addSample(id, await ctx.decodeAudioData(await file.arrayBuffer()));
    } catch {
      // The synthesised one stays.
    }
  }

  /** Renders the crowd's voices a few at a time while the menus are up; each clip is used as soon as it is ready. */
  private gatherCrowd(engine: SoundEngine): void {
    const waiting: ClipId[] = [...CLIP_ORDER];
    let job: Generator<void, StereoClip> | null = null;
    const slice = (): void => {
      const until = performance.now() + SLICE_MS;
      while (performance.now() < until) {
        const id = waiting[0];
        if (!id) return;
        job ??= renderClip(id);
        const step = job.next();
        if (!step.done) continue;
        engine.addClip(id, step.value);
        waiting.shift();
        job = null;
      }
      setTimeout(slice, SLICE_PAUSE_MS);
    };
    slice();
  }

  private applyVolume(): void {
    this.engine?.setVolume(this._muted ? 0 : this.volume);
    this.engine?.setCrowdVolume(this.crowdVolume);
  }
}

/** Silent stand-in (tests, browsers without Web Audio). */
export class SilentAudio implements IGameAudio {
  muted = false;
  play(): void {}
  setCrowd(): void {}
  setRain(): void {}
  setVolume(): void {}
  setCrowdVolume(): void {}
  setMuted(muted: boolean): void {
    this.muted = muted;
  }
  setMusicLevel(): void {}
}
