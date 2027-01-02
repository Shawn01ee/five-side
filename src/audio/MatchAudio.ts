import type { GameEventMap } from '../domain/events/GameEvents';
import type { IEventSubscriber } from '../domain/events/EventBus';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { IGameAudio } from './AudioManager';
import { CrowdMood } from './CrowdMood';
import { cuesForEvent, FootSounds, SnapshotSoundTracker, type Landing, type Loyalty, type SoundCue, type SoundKind } from './SoundCues';

/** Everything the match announces that can be heard. */
const HEARD = [
  'BallKicked',
  'BallDeflected',
  'BallHitPost',
  'NetImpact',
  'ShotSaved',
  'TackleWon',
  'TechniqueUsed',
  'FoulCalled',
  'CardShown',
  'GoalScored',
  'KickOffTaken',
  'HalfTimeReached',
  'ExtraTimeReached',
  'MatchFinished',
] as const satisfies ReadonlyArray<keyof GameEventMap>;

/** What a goal replay plays again: the ball. The crowd has already had its say. */
const REPLAYED = ['BallKicked', 'BallHitPost', 'NetImpact', 'ShotSaved'] as const satisfies ReadonlyArray<keyof GameEventMap>;

const CROWD: ReadonlySet<SoundKind> = new Set<SoundKind>(['roar', 'ooh', 'groan', 'applause', 'clap']);
/** Sounds without a place: they do not lean to either side of the screen. */
const EVERYWHERE: ReadonlySet<SoundKind> = new Set<SoundKind>([...CROWD, 'whistle', 'heart', 'card']);

export interface MatchAudioScene {
  readonly mode: 'playing' | 'paused' | 'results' | 'menu';
  readonly snapshot: MatchSnapshot;
  readonly halfLength: number;
  readonly secondsLeft: number;
  /** A drill or a lesson: the stand is quieter and does not clap along. */
  readonly practice: boolean;
  /** The user's penalty, while it is being taken or faced. */
  readonly penalty: { readonly charge: number; readonly struck: boolean } | null;
  /** By player: the foot he put down in this frame (0 left, 1 right). */
  readonly landed?: readonly Landing[];
}

/**
 * The sound of a match: listens to its events, watches its snapshots, and places what it
 * hears on the screen. A goal replay goes through the same ears at its own speed.
 */
export class MatchAudio {
  private readonly ball = new SnapshotSoundTracker();
  private readonly feet = new FootSounds();
  private readonly mood = new CrowdMood();
  private readonly cues: SoundCue[] = [];
  private off: Array<() => void> = [];
  private replayOff: Array<() => void> = [];
  private live = false;
  private practice = false;

  constructor(
    private readonly audio: IGameAudio,
    /** Where a point of the pitch is on the screen, from -1 (left edge) to 1. */
    private readonly panOf: (x: number, z: number) => number,
  ) {}

  /** A new match is on the pitch; `snapshot` is the live one it keeps writing to. */
  bind(events: IEventSubscriber, snapshot: MatchSnapshot): void {
    this.dispose();
    this.resetEars();
    this.mood.reset();
    this.off = HEARD.map((name) =>
      events.on(name, (payload) => {
        if (!this.live) return;
        const who: Loyalty = { ours: snapshot.humanSide, sideOf: (id) => snapshot.players[id]?.side ?? null };
        this.emit(cuesForEvent({ name, payload } as Parameters<typeof cuesForEvent>[0], who), snapshot, 1);
      }),
    );
  }

  startReplay(events: IEventSubscriber, view: () => MatchSnapshot, speed: () => number): void {
    this.endReplay();
    this.replayOff = REPLAYED.map((name) =>
      events.on(name, (payload) => {
        const cues = cuesForEvent({ name, payload } as Parameters<typeof cuesForEvent>[0]);
        this.emit(cues.filter((c) => !CROWD.has(c.kind)), view(), speed());
      }),
    );
  }

  /** One frame of a goal replay. Slow motion sounds slow, too. */
  updateReplay(frame: MatchSnapshot, speed: number, landed: readonly Landing[] = []): void {
    this.audio.setCrowd({ level: 0.4, heat: 0.25 });
    this.listen(frame, speed, landed);
  }

  endReplay(): void {
    for (const off of this.replayOff) off();
    this.replayOff = [];
    this.resetEars();
  }

  /** One frame of the match, or of whatever is behind the menus. */
  update(scene: MatchAudioScene, dt: number): void {
    const { audio } = this;
    const { mode, snapshot } = scene;
    this.live = mode === 'playing';
    this.practice = scene.practice;
    audio.setRain(!snapshot.ball.wet ? 0 : mode === 'paused' ? 0.3 : mode === 'menu' ? 0.5 : 1);
    if (mode !== 'playing') {
      // Behind a menu the stand only hums; paused, it is on the other side of a wall.
      audio.setCrowd({ level: mode === 'menu' ? 0.22 : 0.45, heat: 0 }, mode === 'paused');
      this.resetEars();
      return;
    }
    this.listen(snapshot, 1, scene.landed ?? []);
    this.cues.length = 0;
    const waiting = scene.penalty && !scene.penalty.struck ? { charge: scene.penalty.charge } : null;
    const crowd = this.mood.update(snapshot, { halfLength: scene.halfLength, ours: this.practice ? null : snapshot.humanSide, secondsLeft: scene.secondsLeft, penalty: waiting }, dt, this.cues);
    this.emit(this.cues, snapshot, 1);
    audio.setCrowd(this.practice ? { level: crowd.level * 0.6, heat: crowd.heat * 0.5 } : crowd);
  }

  dispose(): void {
    for (const off of this.off) off();
    this.off = [];
    this.endReplay();
    this.live = false;
  }

  private listen(frame: MatchSnapshot, speed: number, landed: readonly Landing[]): void {
    this.cues.length = 0;
    this.ball.update(frame, this.cues);
    this.feet.update(frame, landed, this.cues);
    this.emit(this.cues, frame, speed);
  }

  private resetEars(): void {
    this.ball.reset();
    this.feet.reset();
  }

  private emit(cues: readonly SoundCue[], frame: MatchSnapshot, speed: number): void {
    for (const cue of cues) {
      const at = cue.at ?? frame.ball;
      const pan = EVERYWHERE.has(cue.kind) ? 0 : this.panOf(at.x, at.z);
      const quieter = this.practice && CROWD.has(cue.kind);
      this.audio.play(quieter ? { ...cue, intensity: cue.intensity * 0.5 } : cue, pan, speed);
    }
  }
}
