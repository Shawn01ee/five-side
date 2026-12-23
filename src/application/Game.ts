import { ratePlayer } from '../domain/rules/PlayerRating';
import { DEFAULT_DIFFICULTY, isDifficultyId, type DifficultyId } from '../config/DifficultyConfig';
import type { GameEventMap } from '../domain/events/GameEvents';
import { cuesForEvent, crowdTension, SnapshotSoundTracker, type SoundCue } from '../audio/SoundCues';
import type { IGameAudio } from '../audio/AudioManager';
import { TouchSettings } from '../presentation/TouchSettings';
import type { TouchContext, TouchControls } from '../presentation/TouchControls';
import { CameraConfig, type CameraPresetId } from '../config/CameraConfig';
import { QualityPresets, RenderModes, defaultGraphicsSettings, type GraphicsSettings } from '../config/GraphicsConfig';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../domain/models/MatchSnapshot';
import type { InputManager, SystemCommand } from '../infrastructure/InputManager';
import { browserStore, type IRosterRepository, type Rosters } from '../infrastructure/LocalRosterRepository';
import { MatchHUD } from '../presentation/MatchHUD';
import { TutorialHUD } from '../presentation/TutorialHUD';
import { TutorialDirector } from './Tutorial';
import {
  DebugOverlay,
  HowToPlayScreen,
  PrologueScreen,
  MainMenu,
  PauseMenu,
  ResultsScreen,
  type PlayerRatingRow,
  SettingsPanel,
  SettingsScreen,
  SetupScreen,
  TitleScreen,
  type MatchChoice,
  type MenuItemId,
  type Screen,
} from '../presentation/Screens';
import { TeamEditor } from '../presentation/TeamEditor';
import type { GameRenderer, ScreenPoint } from '../rendering/GameRenderer';
import { GameLoop } from './GameLoop';
import { createMatch, type MatchRuntime } from './MatchFactory';
import { tr } from '../i18n/Language';

type Mode = 'title' | 'menu' | 'setup' | 'teams' | 'settings' | 'howto' | 'prologue' | 'playing' | 'paused' | 'results';

/** The same track moves from the front end to the prologue without restarting. */
const MUSIC_LEVEL = { off: 0, menu: 0.42, story: 1, lesson: 0.6 } as const;

export interface GameDependencies {
  readonly window: Window;
  readonly document: Document;
  readonly uiRoot: HTMLElement;
  readonly renderer: GameRenderer;
  readonly input: InputManager;
  readonly rosters: IRosterRepository;
  readonly settings?: GraphicsSettings;
  /** On-screen controls on phones and tablets (absent on PCs). */
  readonly touch?: TouchControls | null;
  /** Synthesised sound effects (silent when unavailable). */
  readonly audio?: IGameAudio;
}

/** Which labels the touch buttons show for the user's current situation. */
const touchContext = (s: MatchSnapshot): TouchContext => {
  const id = s.controlledPlayerId;
  if (id !== null && s.possession.state === 'gkHeld' && s.possession.ownerId === id) return 'keeper';
  return s.possession.teamInPossession === s.humanSide || s.possession.teamInPossession === null ? 'attack' : 'defend';
};

/** Seconds between the final whistle and the results screen. */
const RESULTS_DELAY = 2.6;

/**
 * Game lifecycle: title, menus, team editor, quick matches, pause and results, plus the
 * frame loop. It wires user choices to the match and the renderer but owns no football
 * rules itself. Behind every menu a CPU-vs-CPU match plays in the floodlit stadium, seen
 * as a diorama, using the same simulation and rendering code as a real match.
 */
export class Game {
  private readonly loop: GameLoop;
  private hud: MatchHUD;
  private readonly title: TitleScreen;
  private readonly menu: MainMenu;
  private readonly setup: SetupScreen;
  private readonly editor: TeamEditor;
  private readonly settingsScreen: SettingsScreen;
  private readonly howto: HowToPlayScreen;
  private readonly prologue: PrologueScreen;
  private readonly tutorialHud: TutorialHUD;
  private tutorial: TutorialDirector | null = null;
  private readonly pauseMenu: PauseMenu;
  private readonly results: ResultsScreen;
  private readonly debug: DebugOverlay;
  private readonly settingsPanels: SettingsPanel[] = [];
  private teams: Rosters;
  private choice: MatchChoice = { humanSide: 'home', halfMinutes: 3, session: 'night', difficulty: DEFAULT_DIFFICULTY };
  private runtime: MatchRuntime;
  private previous: MatchSnapshotState;
  private mode: Mode = 'title';
  private settings: GraphicsSettings;
  private snapCamera = true;
  private finishedAt = -1;
  private clock = 0;
  private fps = 60;
  private frameMs = 16.7;
  private unsubscribeMatch: Array<() => void> = [];
  private lastPixelMode: GraphicsSettings['renderMode'] = 'pixel';
  private readonly point: ScreenPoint = { x: 0, y: 0, visible: false };
  private readonly sounds = new SnapshotSoundTracker();
  private readonly cues: SoundCue[] = [];
  private readonly head = { x: 0, y: 0 };

  constructor(private readonly deps: GameDependencies) {
    this.settings = { ...(deps.settings ?? defaultGraphicsSettings()) };
    this.choice = { ...this.choice, difficulty: this.savedDifficulty() };
    this.teams = deps.rosters.load().rosters;
    const r = deps.renderer;
    r.setTeams(this.teams);

    const settingsCallbacks = {
      touch: deps.touch ? new TouchSettings(deps.uiRoot, browserStore()) : undefined,
      onGraphics: (s: GraphicsSettings) => this.applyGraphics(s),
      onCamera: (id: CameraPresetId) => {
        r.broadcast.setPreset(id);
        this.syncSettings();
      },
    };
    const screenSettings = new SettingsPanel(this.settings, r.broadcast.preset, settingsCallbacks, true);
    const pauseSettings = new SettingsPanel(this.settings, r.broadcast.preset, settingsCallbacks);
    this.settingsPanels.push(screenSettings, pauseSettings);

    this.runtime = this.createAttractMatch();
    this.previous = createMatchSnapshot(this.runtime.world.players.length);
    copyMatchSnapshot(this.runtime.coordinator.snapshot, this.previous);

    const ui = deps.uiRoot;
    this.hud = this.createHud();
    this.debug = new DebugOverlay(ui);
    // Only a first-time player gets the prologue by itself; everyone else goes to the menu.
    this.title = new TitleScreen(ui, () => this.go(this.prologueSeen() ? 'menu' : 'prologue'));
    this.menu = new MainMenu(ui, {
      teams: () => this.teams,
      settingsSummary: () => this.settingsSummary(),
      choose: (id) => this.chooseMenu(id),
      back: () => this.go('title'),
    });
    this.setup = new SetupScreen(
      ui,
      () => this.teams,
      () => this.choice,
      (choice, teams) => this.startMatch(choice, teams),
      () => this.go('menu'),
    );
    this.editor = new TeamEditor(ui, {
      load: () => this.teams,
      save: (rosters) => this.saveTeams(rosters),
      defaults: () => this.deps.rosters.reset(),
      onBack: () => this.go('menu'),
    });
    this.settingsScreen = new SettingsScreen(ui, screenSettings, () => this.go('menu'));
    this.howto = new HowToPlayScreen(ui, () => this.go('menu'), () => this.go('prologue'));
    this.prologue = new PrologueScreen(ui, () => this.startTutorial(), () => this.go('menu'));
    this.tutorialHud = new TutorialHUD(ui, deps.touch ? () => this.tutorial?.skip() : undefined);
    this.pauseMenu = new PauseMenu(ui, { onResume: () => this.resume(), onRestart: () => this.restart(), onQuit: () => this.toMenu() }, pauseSettings);
    // A rematch is a fresh match (new seed) with the same choices.
    this.results = new ResultsScreen(ui, {
      onRematch: () => this.startMatch(this.choice, this.runtime.setups),
      onMenu: () => this.toMenu(),
    });

    this.loop = new GameLoop({ step: (dt) => this.step(dt), render: (alpha, frame) => this.render(alpha, frame) });
    deps.input.onSystem((c) => this.onSystem(c));
    deps.input.enabled = false;
    deps.window.addEventListener('resize', this.onResize);
    // Capture phase: menus see keys before gameplay input, and keep the ones they use.
    deps.window.addEventListener('keydown', this.onMenuKey, true);
    deps.document.addEventListener('visibilitychange', this.onVisibility);
    this.bindMatch();
    this.onResize();
    this.go('title');
  }

  start(): void {
    this.loop.start();
  }

  dispose(): void {
    this.loop.stop();
    for (const off of this.unsubscribeMatch) off();
    this.deps.window.removeEventListener('resize', this.onResize);
    this.deps.window.removeEventListener('keydown', this.onMenuKey, true);
    this.deps.document.removeEventListener('visibilitychange', this.onVisibility);
    this.deps.touch?.dispose();
    this.deps.input.dispose();
    this.hud.dispose();
    this.deps.renderer.dispose();
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  private screenFor(mode: Mode): Screen | null {
    switch (mode) {
      case 'title':
        return this.title;
      case 'menu':
        return this.menu;
      case 'setup':
        return this.setup;
      case 'teams':
        return this.editor;
      case 'settings':
        return this.settingsScreen;
      case 'howto':
        return this.howto;
      case 'prologue':
        return this.prologue;
      case 'paused':
        return this.pauseMenu;
      case 'results':
        return this.results;
      default:
        return null;
    }
  }

  /** Front-end screens (everything outside a match). */
  private go(mode: Exclude<Mode, 'playing' | 'paused' | 'results'>): void {
    for (const s of [this.title, this.menu, this.setup, this.editor, this.settingsScreen, this.howto, this.prologue]) s.close();
    this.endTutorial();
    this.mode = mode;
    if (mode === 'prologue') this.markPrologueSeen();
    this.deps.audio?.setMusicLevel(mode === 'prologue' ? MUSIC_LEVEL.story : MUSIC_LEVEL.menu);
    if (mode === 'settings') this.syncSettings();
    this.screenFor(mode)?.open();
    this.deps.renderer.setView('diorama');
    this.deps.input.enabled = false;
    this.loop.simulating = true;
  }

  private static readonly PROLOGUE_KEY = 'five-side.prologue-seen';
  private static readonly DIFFICULTY_KEY = 'five-side.difficulty';

  /** The difficulty chosen last time in this browser (default semi-pro). */
  private savedDifficulty(): DifficultyId {
    try {
      const v = this.deps.window.localStorage.getItem(Game.DIFFICULTY_KEY);
      return isDifficultyId(v) ? v : DEFAULT_DIFFICULTY;
    } catch {
      return DEFAULT_DIFFICULTY;
    }
  }

  private rememberDifficulty(id: DifficultyId): void {
    try {
      this.deps.window.localStorage.setItem(Game.DIFFICULTY_KEY, id);
    } catch {
      /* private mode: nothing to remember */
    }
  }

  /** Has this browser shown the prologue before? (Storage may be unavailable: then it shows every time.) */
  private prologueSeen(): boolean {
    try {
      return this.deps.window.localStorage.getItem(Game.PROLOGUE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private markPrologueSeen(): void {
    try {
      this.deps.window.localStorage.setItem(Game.PROLOGUE_KEY, '1');
    } catch {
      /* private mode: nothing to remember */
    }
  }

  private chooseMenu(id: MenuItemId): void {
    this.go(id === 'play' ? 'setup' : id === 'teams' ? 'teams' : id === 'settings' ? 'settings' : 'howto');
  }

  private readonly onMenuKey = (e: KeyboardEvent): void => {
    if (this.mode === 'playing' && this.tutorial && e.code === 'Enter' && !e.repeat) {
      this.tutorial.skip();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (this.mode === 'playing' || e.repeat) return;
    const t = e.target;
    // Let the browser focus and activate individual formation and lineup controls.
    const activatingButton = t instanceof HTMLButtonElement && (e.code === 'Enter' || e.code === 'Space');
    if (this.mode === 'setup' && (e.code === 'Tab' || activatingButton)) {
      e.stopPropagation();
      return;
    }
    const typing = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
    if (typing && e.code !== 'Escape') return;
    const screen = this.screenFor(this.mode);
    if (screen?.key(e.code)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // ---------------------------------------------------------------------------
  // Teams
  // ---------------------------------------------------------------------------

  private saveTeams(rosters: Rosters): boolean {
    const stored = this.deps.rosters.save(rosters);
    this.teams = rosters;
    this.hud.dispose();
    this.hud = this.createHud();
    this.replaceRuntime(this.createAttractMatch());
    return stored;
  }

  /** The teams the scoreboard, banners and minimap currently show. */
  private hudTeams: Rosters | null = null;

  /** The HUD for the teams of the match on the pitch (default: the saved teams). */
  private createHud(t: Rosters = this.teams): MatchHUD {
    this.hudTeams = t;
    const players = [...t.home.players, ...t.away.players];
    const hud = new MatchHUD(this.deps.uiRoot, {
      pitch: this.runtime.pitch,
      teams: {
        home: { name: t.home.name, abbreviation: t.home.abbreviation, color: t.home.kit.primary },
        away: { name: t.away.name, abbreviation: t.away.abbreviation, color: t.away.kit.primary },
      },
      playerNames: players.map((p) => p.nickname || p.name),
      playerSides: players.map((_, i) => (i < t.home.players.length ? 'home' : 'away')),
      clock: () => this.clockText(),
      locateHead: (id) => this.locateHead(id),
    });
    hud.visible = this.mode === 'playing' || this.mode === 'paused' || this.mode === 'results';
    hud.covered = this.mode === 'paused' || this.mode === 'results';
    hud.bind(this.runtime.coordinator.events);
    return hud;
  }

  // ---------------------------------------------------------------------------
  // Matches
  // ---------------------------------------------------------------------------

  private createAttractMatch(): MatchRuntime {
    this.deps.renderer.setSession('night');
    return createMatch({ home: this.teams.home, away: this.teams.away, seed: 99 });
  }

  private startMatch(choice: MatchChoice, teams: Rosters = this.teams): void {
    this.choice = choice;
    this.rememberDifficulty(choice.difficulty);
    this.endTutorial();
    this.replaceRuntime(
      createMatch({
        home: teams.home,
        away: teams.away,
        human: { side: choice.humanSide, input: this.deps.input, directionMapper: this.deps.renderer.broadcast },
        seed: (Date.now() & 0xffffff) | 1,
        halfDurationSeconds: choice.halfMinutes * 60,
        difficulty: choice.difficulty,
      }),
    );
    this.deps.renderer.setSession(choice.session);
    for (const s of [this.title, this.menu, this.setup, this.editor, this.settingsScreen, this.howto, this.prologue]) s.close();
    this.results.close();
    this.pauseMenu.close();
    this.hud.visible = true;
    this.deps.renderer.setView('broadcast');
    this.setMode('playing');
  }

  /** The prologue's lessons: a live match with everybody standing still but you. */
  private startTutorial(): void {
    this.endTutorial();
    const runtime = createMatch({
      home: this.teams.home,
      away: this.teams.away,
      human: { side: 'home', input: this.deps.input, directionMapper: this.deps.renderer.broadcast },
      seed: 2024,
      halfDurationSeconds: 3600,
    });
    this.replaceRuntime(runtime);
    this.deps.renderer.setSession('night');
    for (const s of [this.title, this.menu, this.setup, this.editor, this.settingsScreen, this.howto, this.prologue]) s.close();
    this.results.close();
    this.pauseMenu.close();
    this.hud.visible = true;
    this.deps.renderer.setView('broadcast');
    this.tutorial = new TutorialDirector(runtime, this.deps.input, this.tutorialHud, () => this.startMatch(this.choice));
    this.setMode('playing');
  }

  private endTutorial(): void {
    this.tutorial?.dispose();
    this.tutorial = null;
  }

  private toMenu(): void {
    this.replaceRuntime(this.createAttractMatch());
    this.pauseMenu.close();
    this.results.close();
    this.hud.visible = false;
    this.go('menu');
  }

  private restart(): void {
    if (this.tutorial) {
      this.pauseMenu.close();
      this.startTutorial();
      return;
    }
    this.runtime.coordinator.restartMatch();
    this.runtime.coordinator.resume();
    copyMatchSnapshot(this.runtime.coordinator.snapshot, this.previous);
    this.finishedAt = -1;
    this.snapCamera = true;
    this.pauseMenu.close();
    this.results.close();
    this.hud.visible = true;
    this.setMode('playing');
  }

  private pause(): void {
    if (this.mode !== 'playing') return;
    this.runtime.coordinator.pause();
    this.setMode('paused');
    this.syncSettings();
    this.pauseMenu.open();
  }

  private resume(): void {
    if (this.mode !== 'paused') return;
    this.pauseMenu.close();
    this.runtime.coordinator.resume();
    this.setMode('playing');
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    this.syncPlayState();
    this.hud.covered = mode === 'paused' || mode === 'results';
    this.tutorialHud.covered = mode !== 'playing';
    if (mode === 'playing' || mode === 'paused' || mode === 'results') {
      this.deps.audio?.setMusicLevel(this.tutorial ? MUSIC_LEVEL.lesson : MUSIC_LEVEL.off);
    }
    if (this.deps.touch) this.deps.touch.visible = mode === 'playing';
  }

  private replaceRuntime(runtime: MatchRuntime): void {
    const old = this.runtime.setups;
    const next = runtime.setups;
    // A quick-match role swap can change who wears the goalkeeper kit.
    if (old.home.players !== next.home.players || old.away.players !== next.away.players) {
      this.deps.renderer.setTeams(next);
    }
    this.runtime.coordinator.stats.dispose();
    this.runtime = runtime;
    // A quick match can field other teams than the saved ones: the HUD names, kit colours
    // and the minimap must follow the match that is actually on the pitch.
    if (this.hud && this.hudTeams && (this.hudTeams.home !== next.home || this.hudTeams.away !== next.away)) {
      this.hud.dispose();
      this.hud = this.createHud(next);
    }
    this.previous = createMatchSnapshot(runtime.world.players.length);
    copyMatchSnapshot(runtime.coordinator.snapshot, this.previous);
    this.finishedAt = -1;
    this.snapCamera = true;
    this.bindMatch();
  }

  private bindMatch(): void {
    for (const off of this.unsubscribeMatch) off();
    const events = this.runtime.coordinator.events;
    this.deps.renderer.bindEvents(events);
    this.hud?.bind(events);
    this.sounds.reset();
    // Match sounds only while the user is playing (the menu's background match is quiet).
    const audible =
      <K extends 'BallKicked' | 'BallHitPost' | 'NetImpact' | 'ShotSaved' | 'TackleWon' | 'FoulCalled' | 'CardShown' | 'GoalScored' | 'KickOffTaken' | 'HalfTimeReached' | 'MatchFinished'>(name: K) =>
      (payload: GameEventMap[K]): void => {
        if (this.mode !== 'playing' || !this.deps.audio) return;
        for (const cue of cuesForEvent({ name, payload } as Parameters<typeof cuesForEvent>[0])) this.deps.audio.play(cue);
      };
    this.unsubscribeMatch = [
      events.on('MatchFinished', () => {
        this.finishedAt = this.clock;
      }),
      events.on('SecondHalfStarted', () => {
        this.snapCamera = true;
      }),
      events.on('BallKicked', audible('BallKicked')),
      events.on('BallHitPost', audible('BallHitPost')),
      events.on('NetImpact', audible('NetImpact')),
      events.on('ShotSaved', audible('ShotSaved')),
      events.on('TackleWon', audible('TackleWon')),
      events.on('FoulCalled', audible('FoulCalled')),
      events.on('CardShown', audible('CardShown')),
      events.on('GoalScored', audible('GoalScored')),
      events.on('KickOffTaken', audible('KickOffTaken')),
      events.on('HalfTimeReached', audible('HalfTimeReached')),
      events.on('MatchFinished', audible('MatchFinished')),
    ];
  }

  // ---------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------

  private step(dt: number): void {
    if (this.mode === 'playing') this.deps.input.beginStep();
    copyMatchSnapshot(this.runtime.coordinator.snapshot, this.previous);
    this.runtime.coordinator.step(dt);
    if (this.mode === 'playing') this.tutorial?.afterStep(dt);
    // The attract match behind the menus loops forever.
    const front = this.mode !== 'playing' && this.mode !== 'paused' && this.mode !== 'results';
    if (front && this.runtime.coordinator.match.phase === 'fullTime') this.runtime.coordinator.restartMatch();
  }

  private render(alpha: number, frameSeconds: number): void {
    this.clock += frameSeconds;
    if (frameSeconds > 0) {
      this.fps += (1 / frameSeconds - this.fps) * 0.05;
      this.frameMs += (frameSeconds * 1000 - this.frameMs) * 0.05;
    }
    const snapshot = this.runtime.coordinator.snapshot;
    this.deps.renderer.render(this.previous, snapshot, alpha, frameSeconds, this.snapCamera);
    this.snapCamera = false;
    if (this.mode === 'playing' || this.mode === 'paused' || this.mode === 'results') this.hud.update(snapshot, frameSeconds);
    if (this.deps.touch && this.mode === 'playing') this.deps.touch.setContext(touchContext(snapshot));
    this.updateAudio(snapshot);
    if (this.finishedAt >= 0 && this.mode === 'playing' && this.clock - this.finishedAt > RESULTS_DELAY) this.showResults();
    if (this.debug.visible) this.writeDebug();
  }

  private showResults(): void {
    const c = this.runtime.coordinator;
    this.setMode('results');
    this.results.show({
      teams: this.runtime.setups,
      score: { home: c.match.score.home, away: c.match.score.away },
      goals: c.match.goals,
      stats: { home: c.stats.home, away: c.stats.away },
      possession: { home: c.stats.possessionShare('home'), away: c.stats.possessionShare('away') },
      ratings: this.matchRatings(),
    });
  }

  /** Each player's rating for the finished match; the best of the match gets the star. */
  private matchRatings(): PlayerRatingRow[] {
    const { world, match, stats } = this.runtime.coordinator;
    const rows = world.players.map((p) => {
      const s = stats.playerStats(p.id);
      const gf = match.score[p.side];
      const ga = match.score[p.side === 'home' ? 'away' : 'home'];
      const notes: string[] = [];
      if (s.goals) notes.push(`⚽${s.goals}`);
      if (s.assists) notes.push(`🅰${s.assists}`);
      if (s.saves) notes.push(tr(`세이브 ${s.saves}`, `${s.saves} saves`));
      if (s.ownGoals) notes.push(tr('자책', 'OG'));
      if (s.red) notes.push('🟥');
      else if (s.yellow) notes.push('🟨');
      return {
        id: p.id,
        side: p.side,
        name: p.identity.displayName,
        number: p.identity.shirtNumber,
        role: p.identity.role,
        rating: ratePlayer(s, { role: p.identity.role, goalsFor: gf, goalsAgainst: ga }),
        mom: false,
        notes: notes.join(' '),
      };
    });
    const best = rows.reduce((a, b) => (b.rating > a.rating ? b : a), rows[0]!);
    // A star only for a clearly good showing, and not on a tie at the top.
    const clear = best.rating >= 7 && rows.filter((r) => r.rating === best.rating).length === 1;
    return rows.map((r) => ({ ...r, mom: clear && r.id === best.id })).sort((a, b) => b.rating - a.rating);
  }

  private clockText(): { half: string; time: string } {
    const m = this.runtime.coordinator.match;
    const minutes = m.displayMinutes;
    const mm = Math.floor(minutes);
    const ss = Math.floor((minutes - mm) * 60);
    const half = m.phase === 'halfTime' ? 'HALF TIME' : m.phase === 'fullTime' ? 'FULL TIME' : m.half === 1 ? '1ST HALF' : '2ND HALF';
    return { half, time: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` };
  }

  private locateHead(id: number): { x: number; y: number } | null {
    const view = this.deps.renderer.playerViews[id];
    if (!view) return null;
    this.deps.renderer.project(view.rendered.x, view.headHeight + 0.35, view.rendered.z, this.point);
    if (!this.point.visible) return null;
    this.head.x = this.point.x;
    this.head.y = this.point.y;
    return this.head;
  }

  private settingsSummary(): ReadonlyArray<readonly [string, string]> {
    return [
      ['RENDER', RenderModes[this.settings.renderMode].label],
      ['CAMERA', CameraConfig.presets[this.deps.renderer.broadcast.preset].label],
      ['PIXEL', `${this.settings.pixelSize}`],
      ['QUALITY', QualityPresets[this.settings.quality].label],
    ];
  }

  private writeDebug(): void {
    const c = this.runtime.coordinator;
    const s = c.snapshot;
    const r = this.deps.renderer.stats();
    const b = s.ball;
    const p = s.possession;
    const controlled = s.controlledPlayerId;
    const view = controlled !== null ? this.deps.renderer.playerViews[controlled] : undefined;
    this.debug.write([
      `FPS ${this.fps.toFixed(0)}  frame ${this.frameMs.toFixed(1)} ms`,
      `draw calls ${r.drawCalls}  triangles ${r.triangles}`,
      `render ${this.settings.renderMode}  internal ${r.internalWidth}x${r.internalHeight}`,
      `sim steps/frame ${this.loop.stepsLastFrame}  step ${s.step}`,
      `ball (${b.x.toFixed(2)}, ${b.y.toFixed(2)}, ${b.z.toFixed(2)})  v ${Math.hypot(b.vx, b.vy, b.vz).toFixed(1)} m/s`,
      `possession ${p.state} owner ${p.ownerId ?? '-'} team ${p.teamInPossession ?? '-'}`,
      `controlled ${controlled ?? '-'}  anim ${view?.animationState ?? '-'}`,
      `phase ${s.phase}  half ${s.half}  camera ${this.deps.renderer.broadcast.preset}`,
      `crowd ${this.deps.renderer.crowdSize}`,
    ]);
  }

  // ---------------------------------------------------------------------------
  // Settings and system keys
  // ---------------------------------------------------------------------------

  private applyGraphics(settings: GraphicsSettings): void {
    this.settings = { ...settings };
    this.deps.renderer.applySettings(this.settings);
    this.deps.audio?.setVolume(this.settings.volume);
    this.syncSettings();
  }

  private syncSettings(): void {
    for (const panel of this.settingsPanels) panel.sync(this.settings, this.deps.renderer.broadcast.preset);
  }

  /** Keys that work during play (menus have their own navigation). */
  /** Ball bounces, dribble touches and the crowd's mood, read from the latest snapshot. */
  private updateAudio(snapshot: MatchSnapshot): void {
    const audio = this.deps.audio;
    if (!audio) return;
    if (this.mode !== 'playing') {
      audio.setCrowd(this.mode === 'paused' ? 0.02 : 0.1);
      return;
    }
    this.cues.length = 0;
    this.sounds.update(snapshot, this.cues);
    for (const cue of this.cues) audio.play(cue);
    audio.setCrowd(crowdTension(snapshot, this.runtime.world.pitch.halfLength));
  }

  private onSystem(command: SystemCommand): void {
    const r = this.deps.renderer;
    switch (command) {
      case 'mute':
        this.deps.audio?.setMuted(!this.deps.audio.muted);
        break;
      case 'pause':
        if (this.mode === 'playing') this.pause();
        break;
      case 'camera':
        if (this.mode !== 'playing') return;
        r.broadcast.cyclePreset();
        this.syncSettings();
        break;
      case 'tacticalOn':
        r.broadcast.setOverride('tactical');
        break;
      case 'tacticalOff':
        r.broadcast.setOverride(null);
        break;
      case 'debug':
        this.debug.toggle();
        break;
      case 'renderMode': {
        const mode = this.settings.renderMode;
        if (mode !== 'raw') this.lastPixelMode = mode;
        this.applyGraphics({ ...this.settings, renderMode: mode === 'raw' ? this.lastPixelMode : 'raw' });
        if (this.mode === 'playing') this.hud.show({ text: mode === 'raw' ? 'PIXEL' : 'RAW 3D', seconds: 1, priority: 0 });
        break;
      }
      case 'confirm':
        break;
    }
  }

  /** Freeze the match while the portrait rotation prompt covers the controls. */
  private syncPlayState(): void {
    const { window: win, touch, input } = this.deps;
    const rotate = this.mode === 'playing' && !!touch && win.innerHeight >= win.innerWidth;
    if (rotate) touch.releaseAll();
    input.enabled = this.mode === 'playing' && !rotate;
    this.loop.simulating = this.mode !== 'paused' && !rotate;
  }

  private readonly onResize = (): void => {
    this.deps.renderer.resize(this.deps.window.innerWidth, this.deps.window.innerHeight);
    if (this.deps.touch && this.mode === 'playing') this.syncPlayState();
  };

  private readonly onVisibility = (): void => {
    if (this.deps.document.hidden) this.pause();
  };
}
