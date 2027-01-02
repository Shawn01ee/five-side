import { TacticTuning } from '../simulation/ai/TacticTuning';
import { ratePlayer } from '../domain/rules/PlayerRating';
import { DEFAULT_DIFFICULTY, isDifficultyId, type DifficultyId } from '../config/DifficultyConfig';
import { SilentAudio, type IGameAudio } from '../audio/AudioManager';
import { MatchAudio } from '../audio/MatchAudio';
import { MenuSounds } from '../audio/MenuSounds';
import { TouchSettings } from '../presentation/TouchSettings';
import type { TouchContext, TouchControls } from '../presentation/TouchControls';
import { CameraConfig, type CameraPresetId } from '../config/CameraConfig';
import { QualityPresets, RenderModes, defaultGraphicsSettings, type GraphicsSettings } from '../config/GraphicsConfig';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../domain/models/MatchSnapshot';
import type { InputManager, SystemCommand } from '../infrastructure/InputManager';
import { browserStore, type IRosterRepository, type Rosters } from '../infrastructure/LocalRosterRepository';
import { EventBus } from '../domain/events/EventBus';
import { MatchHUD } from '../presentation/MatchHUD';
import { ReplayOverlay } from '../presentation/ReplayOverlay';
import { ReplayPlayer, ReplayRecorder, type ReplayClip, type ReplayEvent } from './Replay';
import { TutorialHUD } from '../presentation/TutorialHUD';
import { TrainingHUD } from '../presentation/TrainingHUD';
import { TrainingScreen, type TrainingResult } from '../presentation/TrainingScreen';
import { addTraining, medalCount, readTraining, TrainingDirector, type DrillId, type TrainingRecords } from './Training';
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
  type ResultsData,
} from '../presentation/Screens';
import { TeamEditor } from '../presentation/TeamEditor';
import { CareerScreen } from '../presentation/CareerScreen';
import { RunScreen } from '../presentation/RunScreen';
import { ProfileScreen } from '../presentation/ProfileScreen';
import { JsonSlot } from '../infrastructure/JsonSlot';
import { CONTROL_KEY, saveControl } from '../infrastructure/ControlSettings';
import { saveSound, SOUND_KEY } from '../infrastructure/SoundSettings';
import { afterMatch, nextMatch, readCareer, seasonOver, yourPlace, type Career } from './Career';
import { sumOf, type Showing } from './Growth';
import { withColours } from './TeamColour';
import type { PerkSides } from '../simulation/PerkSystem';
import { Boards, Mains } from './Sponsors';
import { StyleJudge } from './StyleJudge';
import { WorkTally } from './WorkTally';
import { addRun, extendRun, income, pastOf, payRules, type PlanId, finishMatch, kickOff, nextOpponent, opponentPerks, opponentTeam, readRecord, readRun, runPerks, runTeam, runWear, type Run, type RunRecord } from './Run';
import { ordinal } from './Season';
import { addMatch, analyse, matchesPlayed, readProfile, type Profile } from './Profile';
import { PlayTally } from './PlayTally';
import { readPast, remember } from './RunLog';
import type { GameRenderer, ScreenPoint } from '../rendering/GameRenderer';
import { GameLoop } from './GameLoop';
import { createMatch, type MatchOptions, type MatchRuntime } from './MatchFactory';
import type { TeamSide } from '../domain/models/Types';
import { tr } from '../i18n/Language';

type Mode = 'title' | 'menu' | 'setup' | 'run' | 'career' | 'training' | 'teams' | 'profile' | 'settings' | 'howto' | 'prologue' | 'playing' | 'replay' | 'paused' | 'results';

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
  private readonly careerScreen: CareerScreen;
  private readonly runScreen: RunScreen;
  private readonly profileScreen: ProfileScreen;
  private readonly careerSlot = new JsonSlot(browserStore(), 'five-side.career-3');
  /** Where careers were kept before the ratings were spread out, and before there were seasons. Read once, and left as they were. */
  private readonly oldCareerSlots = [new JsonSlot(browserStore(), 'five-side.career-seasons'), new JsonSlot(browserStore(), 'five-side.career')];
  private readonly profileSlot = new JsonSlot(browserStore(), 'five-side.profile');
  private career: Career | null = readCareer(this.careerSlot.read() ?? this.oldCareerSlots[0]!.read() ?? this.oldCareerSlots[1]!.read());
  private profile: Profile = readProfile(this.profileSlot.read());
  /** The match on the pitch is the career's next one. */
  private careerMatch = false;
  private readonly runSlot = new JsonSlot(browserStore(), 'five-side.run');
  private readonly runRecordSlot = new JsonSlot(browserStore(), 'five-side.run-record');
  private readonly runPastSlot = new JsonSlot(browserStore(), 'five-side.run-past');
  private run: Run | null = readRun(this.runSlot.read());
  private runRecord: RunRecord = readRecord(this.runRecordSlot.read());
  /** The teams of the last quick match as chosen, before their team colours: for a rematch. */
  private quickTeams: Rosters | null = null;
  /** The match on the pitch belongs to the run. */
  private runMatch = false;
  /** How sharp the CPU is in the match on the pitch. */
  private matchDifficulty: DifficultyId = DEFAULT_DIFFICULTY;
  /** What the user does in the current match. */
  private tally: PlayTally | null = null;
  private readonly settingsScreen: SettingsScreen;
  private readonly howto: HowToPlayScreen;
  private readonly prologue: PrologueScreen;
  private readonly tutorialHud: TutorialHUD;
  private tutorial: TutorialDirector | null = null;
  private readonly trainingScreen: TrainingScreen;
  private readonly trainingHud: TrainingHUD;
  private training: TrainingDirector | null = null;
  /** The drill is over: on to its result with the next frame, not in the middle of a step. */
  private trainingOver = false;
  private readonly soundSlot = new JsonSlot(browserStore(), SOUND_KEY);
  private readonly controlSlot = new JsonSlot(browserStore(), CONTROL_KEY);
  private readonly trainingSlot = new JsonSlot(browserStore(), 'five-side.training');
  private trainingRecords: TrainingRecords = readTraining(this.trainingSlot.read());
  private trainingResult: TrainingResult | null = null;
  private readonly pauseMenu: PauseMenu;
  private readonly results: ResultsScreen;
  private readonly debug: DebugOverlay;
  private readonly settingsPanels: SettingsPanel[] = [];
  private teams: Rosters;
  private choice: MatchChoice = { humanSide: 'home', halfMinutes: 3, session: 'night', weather: 'clear', difficulty: DEFAULT_DIFFICULTY };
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
  private readonly audio: IGameAudio;
  private readonly matchAudio: MatchAudio;
  private readonly menuSounds: MenuSounds;
  private readonly ear: ScreenPoint = { x: 0, y: 0, visible: false };
  private readonly head = { x: 0, y: 0 };
  /** The last seconds of the match, kept in RAM for the goal replay (never stored). */
  private recorder: ReplayRecorder;
  private readonly replayOverlay: ReplayOverlay;
  /** The goal replay on screen right now, if any. */
  private replay: { readonly player: ReplayPlayer; readonly bus: EventBus; readonly view: MatchSnapshotState } | null = null;
  private readonly replayEvents: ReplayEvent[] = [];

  constructor(private readonly deps: GameDependencies) {
    this.settings = { ...(deps.settings ?? defaultGraphicsSettings()) };
    this.audio = deps.audio ?? new SilentAudio();
    this.matchAudio = new MatchAudio(this.audio, this.panOf);
    this.menuSounds = new MenuSounds(deps.uiRoot, this.audio, () => this.mode !== 'playing' && this.mode !== 'replay');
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
    this.recorder = new ReplayRecorder(this.runtime.world.players.length);

    const ui = deps.uiRoot;
    this.hud = this.createHud();
    this.debug = new DebugOverlay(ui);
    this.replayOverlay = new ReplayOverlay(ui);
    // Only a first-time player gets the prologue by itself; everyone else goes to the menu.
    this.title = new TitleScreen(ui, () => this.go(this.prologueSeen() ? 'menu' : 'prologue'));
    this.menu = new MainMenu(ui, {
      teams: () => this.teams,
      settingsSummary: () => this.settingsSummary(),
      careerSummary: () => this.careerSummary(),
      trainingSummary: () => this.trainingSummary(),
      run: () => this.run,
      runRecord: () => this.runRecord,
      profileSummary: () => this.profileSummary(),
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
      defaults: () => this.deps.rosters.defaults,
      onBack: () => this.go('menu'),
    });
    this.runScreen = new RunScreen(ui, {
      load: () => this.run,
      save: (run) => this.saveRun(run),
      record: () => this.runRecord,
      play: (plan) => this.startRunMatch(plan),
      sound: (kind, intensity) => this.menuSounds.play({ kind, intensity }),
      onBack: () => this.go('menu'),
    });
    this.careerScreen = new CareerScreen(ui, {
      load: () => this.career,
      save: (career) => {
        this.career = career;
        if (!career) for (const slot of this.oldCareerSlots) slot.write(null); // given up: it must not come back
        return this.careerSlot.write(career);
      },
      myTeam: () => this.teams.home,
      play: () => this.startCareerMatch(),
      onBack: () => this.go('menu'),
    });
    this.profileScreen = new ProfileScreen(ui, {
      load: () => this.profile,
      save: (profile) => {
        this.profile = profile;
        return this.profileSlot.write(profile);
      },
      onBack: () => this.go('menu'),
    });
    this.settingsScreen = new SettingsScreen(ui, screenSettings, () => this.go('menu'));
    this.howto = new HowToPlayScreen(ui, () => this.go('menu'), () => this.go('prologue'));
    this.prologue = new PrologueScreen(ui, () => this.startTutorial(), () => this.go('menu'));
    this.tutorialHud = new TutorialHUD(ui, deps.touch ? () => this.tutorial?.skip() : undefined);
    this.trainingScreen = new TrainingScreen(ui, {
      records: () => this.trainingRecords,
      result: () => this.trainingResult,
      play: (id) => this.startTraining(id),
      onBack: () => this.go('menu'),
    });
    this.trainingHud = new TrainingHUD(ui, (foes) => this.training?.again(foes), !!deps.touch);
    this.pauseMenu = new PauseMenu(ui, { onResume: () => this.resume(), onRestart: () => this.restart(), onQuit: () => this.toMenu() }, pauseSettings);
    // A rematch is a fresh match (new seed) with the same choices.
    this.results = new ResultsScreen(ui, {
      onRematch: () => this.startMatch(this.choice, this.quickTeams ?? this.teams),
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
    this.matchAudio.dispose();
    this.menuSounds.dispose();
    this.hud.dispose();
    this.replayOverlay.dispose();
    this.deps.renderer.dispose();
  }

  // ---------------------------------------------------------------------------
  // Navigation
  // ---------------------------------------------------------------------------

  private get frontScreens(): readonly Screen[] {
    return [this.title, this.menu, this.setup, this.runScreen, this.careerScreen, this.trainingScreen, this.editor, this.profileScreen, this.settingsScreen, this.howto, this.prologue];
  }

  /** The side the user plays in the match on the pitch. */
  private get humanSide(): TeamSide {
    return this.careerMatch || this.runMatch || this.training ? 'home' : this.choice.humanSide;
  }

  private screenFor(mode: Mode): Screen | null {
    switch (mode) {
      case 'title':
        return this.title;
      case 'menu':
        return this.menu;
      case 'setup':
        return this.setup;
      case 'run':
        return this.runScreen;
      case 'career':
        return this.careerScreen;
      case 'training':
        return this.trainingScreen;
      case 'teams':
        return this.editor;
      case 'profile':
        return this.profileScreen;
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
    for (const s of this.frontScreens) s.close();
    this.endTutorial();
    this.mode = mode;
    // A drill goes straight from the pitch to its result.
    if (this.deps.touch) this.deps.touch.visible = false;
    if (mode === 'prologue') this.markPrologueSeen();
    this.audio.setMusicLevel(mode === 'prologue' ? MUSIC_LEVEL.story : MUSIC_LEVEL.menu);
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
    this.trainingResult = null;
    this.go(id === 'play' ? 'setup' : id);
  }

  private readonly onMenuKey = (e: KeyboardEvent): void => {
    if (this.mode === 'replay') {
      if (e.code === 'Enter' && !e.repeat) this.skipReplay();
      return;
    }
    if (this.mode === 'playing' && this.training && !e.repeat && (e.code === 'Enter' || /^Digit[0-3]$/.test(e.code))) {
      this.training.again(e.code === 'Enter' ? undefined : Number(e.code.slice(5)));
      e.preventDefault();
      e.stopPropagation();
      return;
    }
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
    const hasControls = this.mode === 'setup' || this.mode === 'teams' || this.mode === 'career' || this.mode === 'run' || this.mode === 'profile' || this.mode === 'training';
    if (hasControls && (e.code === 'Tab' || activatingButton)) {
      e.stopPropagation();
      return;
    }
    const typing = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
    if (typing && e.code !== 'Escape') return;
    const screen = this.screenFor(this.mode);
    if (screen?.key(e.code)) {
      this.menuSounds.key(e.code);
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
    hud.visible = this.mode === 'playing' || this.mode === 'replay' || this.mode === 'paused' || this.mode === 'results';
    hud.covered = this.mode === 'replay' || this.mode === 'paused' || this.mode === 'results';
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
    this.careerMatch = this.runMatch = false;
    this.quickTeams = teams;
    this.play(choice, { home: withColours(teams.home), away: withColours(teams.away) });
  }

  /** The next match of the career. Its terms are its own and leave the quick-match choices alone. */
  private startCareerMatch(): void {
    const career = this.career;
    const next = career && nextMatch(career);
    if (!career || !next) return;
    this.careerMatch = true;
    this.runMatch = false;
    this.play({ humanSide: 'home', halfMinutes: career.halfMinutes, session: next.session, weather: next.weather, difficulty: next.difficulty }, { home: withColours(career.team), away: withColours(next.team) });
  }

  private startRunMatch(plan: PlanId): void {
    if (!this.run || this.run.phase !== 'route') return;
    const o = nextOpponent(this.run);
    const ready = kickOff(this.run, plan);
    if (ready === this.run) return;
    const home = runTeam(ready, o.weather);
    // From the kick-off on, walking out is a defeat.
    this.saveRun(ready);
    this.runMatch = true;
    this.careerMatch = false;
    this.play({ humanSide: 'home', halfMinutes: 2, session: o.session, weather: o.weather, difficulty: o.difficulty }, { home, away: opponentTeam(o, plan) }, { home: runPerks(ready), away: opponentPerks(o) }, { home: TacticTuning[ready.tactic], away: TacticTuning[o.tactic] }, { home: runWear(ready) });
    const { coordinator, world } = this.runtime;
    const { match } = coordinator;
    this.work = new WorkTally('home');
    this.judge = new StyleJudge(
      coordinator.events, 'home', (id) => world.player(id).side, () => coordinator.simulationTime,
      () => ({ score: match.score, half: match.half, left: match.currentHalfDuration - match.clockSeconds }),
      payRules(ready),
      (t) => {
        this.hud.showTally(t);
        this.audio.play({ kind: 'coin', intensity: Math.min(1, t.total / 600) });
      },
    );
  }

  /** Prices the goals of a run match, and notes who runs how much. */
  private judge: StyleJudge | null = null;
  private work: WorkTally | null = null;

  /** Keeps the run, and counts it once it has ended. */
  private saveRun(run: Run | null): void {
    const before = this.run;
    const ended = (r: Run | null): boolean => r !== null && (r.phase === 'over' || r.phase === 'won');
    if (run && ended(run) && !ended(before)) {
      this.runRecord = run.endless ? extendRun(this.runRecord, run) : addRun(this.runRecord, run);
      this.runRecordSlot.write(this.runRecord);
      // Given up before the first match, there is nothing to remember.
      if (run.log.matches.length > 0) this.runPastSlot.write(remember(readPast(this.runPastSlot.read()), pastOf(run, Date.now())));
    }
    this.run = run;
    this.runSlot.write(run);
  }

  private play(choice: MatchChoice, teams: Rosters, perks?: PerkSides, tactics?: MatchOptions['tactics'], wear?: MatchOptions['wear']): void {
    this.judge = null;
    this.work = null;
    this.deps.renderer.setBoards(this.runMatch && this.run ? [...(this.run.main ? [Mains[this.run.main.id]] : []), ...this.run.boards.map((id) => Boards[id])].map(({ name, bg, fg }) => ({ text: name, bg, fg })) : []);
    this.matchDifficulty = choice.difficulty;
    this.endTutorial();
    this.replaceRuntime(
      createMatch({
        home: teams.home,
        away: teams.away,
        human: { side: choice.humanSide, input: this.deps.input, directionMapper: this.deps.renderer.broadcast },
        seed: (Date.now() & 0xffffff) | 1,
        halfDurationSeconds: choice.halfMinutes * 60,
        extraTime: true,
        weather: choice.weather,
        difficulty: choice.difficulty,
        ...(perks ? { perks } : {}),
        ...(wear ? { wear } : {}),
        ...(tactics ? { tactics } : {}),
      }),
    );
    this.deps.renderer.setSession(choice.session, choice.weather);
    for (const s of this.frontScreens) s.close();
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
    for (const s of this.frontScreens) s.close();
    this.results.close();
    this.pauseMenu.close();
    this.hud.visible = true;
    this.deps.renderer.setView('broadcast');
    this.tutorial = new TutorialDirector(runtime, this.deps.input, this.tutorialHud, () => this.startMatch(this.choice));
    this.setMode('playing');
  }

  /** A drill on the training ground: your team, only the players it needs, and a clock or a number of attempts. */
  private startTraining(id: DrillId): void {
    this.endTutorial();
    this.trainingResult = null;
    this.careerMatch = this.runMatch = false;
    this.judge = null;
    this.work = null;
    const runtime = createMatch({
      home: this.teams.home,
      // The shape that presses highest, so nobody waits for you to come.
      away: { ...this.teams.away, formationId: '1-3' },
      human: { side: 'home', input: this.deps.input, directionMapper: this.deps.renderer.broadcast },
      seed: (Date.now() & 0xffffff) | 1,
      halfDurationSeconds: 3600,
    });
    this.replaceRuntime(runtime);
    this.deps.renderer.setSession('day');
    for (const s of this.frontScreens) s.close();
    this.results.close();
    this.pauseMenu.close();
    this.hud.visible = true;
    this.hud.root.classList.add('training');
    this.deps.renderer.setView('broadcast');
    this.training = new TrainingDirector(runtime, id, (score) => this.finishTraining(id, score), Date.now() & 0xffffff);
    this.setMode('playing');
  }

  private finishTraining(id: DrillId, score: number): void {
    const record = score > (this.trainingRecords.best[id] ?? 0);
    this.trainingRecords = addTraining(this.trainingRecords, id, score);
    if (record) this.trainingSlot.write(this.trainingRecords);
    this.trainingResult = { id, score, record };
    this.trainingOver = true;
  }

  /** The final whistle: the match goes into the profile, and into the career if it was one of its matches. */
  private recordMatch(): void {
    const { match } = this.runtime.coordinator;
    const { setups, human } = this.runtime;
    if (this.tutorial || this.training || !human || !this.tally) return;
    const side = this.humanSide;
    const other = side === 'home' ? 'away' : 'home';
    const goalsFor = match.score[side];
    const goalsAgainst = match.score[other];
    this.profile = addMatch(this.profile, {
      at: Date.now(),
      opponent: setups[other].name,
      goalsFor,
      goalsAgainst,
      difficulty: this.matchDifficulty,
      career: this.careerMatch,
      run: this.runMatch,
      play: { ...this.tally.counts },
    });
    this.profileSlot.write(this.profile);
    // Your five are on the pitch in the order of the team.
    const showings = this.runtime.coordinator.world.players.filter((p) => p.side === side).map((p): Showing => {
      const stats = this.runtime.coordinator.stats.playerStats(p.id);
      return { stats, rating: ratePlayer(stats, { role: p.identity.role, goalsFor, goalsAgainst }) };
    });
    if (this.runMatch && this.run) {
      const styles = (this.judge?.tallies ?? []).flatMap((t) => t.styles.map((s) => s.id));
      this.saveRun(finishMatch(this.run, goalsFor, goalsAgainst, this.judge?.earned ?? 0, this.work?.shares ?? [], { showings, styles }));
    }
    if (!this.careerMatch || !this.career) return;
    this.career = afterMatch(this.career, goalsFor, goalsAgainst, showings);
    this.careerSlot.write(this.career);
  }

  /** Back to the career screen, from a career match's result. */
  private toCareer(): void {
    this.toMenu();
    this.go('career');
  }

  private careerResults(won: boolean, level: boolean): ResultsData['career'] {
    const career = this.career;
    if (!this.careerMatch || !career) return undefined;
    const place = yourPlace(career);
    const points = won ? 3 : level ? 1 : 0;
    const where = seasonOver(career)
      ? tr(`시즌 ${career.season} 종료, 최종 ${place}위!`, `Season ${career.season} is over: you finish ${ordinal(place)}!`)
      : tr(`지금 ${place}위입니다.`, `You are ${ordinal(place)}.`);
    const note = `${tr(`승점 ${points}점.`, points === 1 ? '1 point.' : `${points} points.`)} ${where}`;
    const growth = career.team.players
      .map((p) => ({ name: p.nickname || p.name, gains: career.lastGains[p.shirtNumber] ?? {} }))
      .filter((g) => sumOf(g.gains) > 0)
      .map((g) => ({ name: g.name, text: Object.entries(g.gains).map(([k, v]) => `${k.toUpperCase()} +${v}`).join('  ') }));
    const back = { label: 'MAIN MENU', run: () => this.toMenu() };
    const label = won ? tr('선수 영입 ▶', 'SIGN A PLAYER ▶') : seasonOver(career) ? tr('시즌 결산 ▶', 'SEASON REVIEW ▶') : tr('커리어로 ▶', 'CAREER ▶');
    return { note, growth, back, next: { label, run: () => this.toCareer() } };
  }

  private runResults(won: boolean, level: boolean): ResultsData['career'] {
    const run = this.run;
    if (!this.runMatch || !run) return undefined;
    const note =
      run.phase === 'won' ? tr('일곱 팀 전부 격파! 여기서 끝낼지, 더 갈지 정하세요.', 'All seven beaten! Stop here, or go on?')
      : run.phase === 'over' ? tr(`하트를 모두 잃었습니다. ${run.stage}승으로 끝났습니다.`, `No hearts left. The run ends after ${run.stage} wins.`)
      : won ? tr(`${run.stage}번째 승리! 코인 +${income(run)}`, `Win number ${run.stage}! ${income(run)} coins`)
      : level ? tr(`비겼습니다. 하트는 그대로입니다. 코인 +${income(run)}`, `A draw. No heart lost. ${income(run)} coins`)
      : tr(`졌습니다. 하트가 ${run.hearts}개 남았습니다. 코인 ${income(run) >= 0 ? '+' : ''}${income(run)}`, `Beaten. Hearts left: ${run.hearts}. Coins: ${income(run)}`);
    const label = run.phase === 'shop' ? tr('상점으로 ▶', 'TO THE SHOP ▶') : tr('결과 보기 ▶', 'THE END ▶');
    return { note, growth: [], back: { label: 'MAIN MENU', run: () => this.toMenu() }, next: { label, run: () => { this.toMenu(); this.go('run'); } } };
  }

  private careerSummary(): ReadonlyArray<readonly [string, string]> {
    const c = this.career;
    if (!c) return [[tr('시작', 'Start'), tr('동네 팀으로 클럽 여덟 곳과 리그전', 'A local team in a league with eight clubs')], [tr('성장', 'Growth'), tr('경기를 뛴 만큼 선수가 자라고, 이긴 클럽에서 한 명 영입', 'Players grow with every match; sign one from every club you beat')]];
    const next = nextMatch(c);
    return [
      [tr('팀', 'Team'), c.team.name],
      [tr('시즌', 'Season'), tr(`${c.season}번째 · ${c.results.length} / ${c.clubs.length}경기 · ${yourPlace(c)}위`, `${c.season} · match ${c.results.length} of ${c.clubs.length} · ${ordinal(yourPlace(c))}`)],
      [tr('다음 상대', 'Next'), next ? next.team.name : tr('없음 · 시즌 종료', 'None · season over')],
    ];
  }

  private profileSummary(): ReadonlyArray<readonly [string, string]> {
    const p = this.profile;
    const n = matchesPlayed(p);
    if (n === 0) return [[tr('기록', 'Record'), tr('아직 없음', 'None yet')]];
    const headline = analyse(p).find((i) => i.kind !== 'note');
    return [
      [tr('전적', 'Record'), tr(`${p.won}승 ${p.drawn}무 ${p.lost}패`, `${p.won}W ${p.drawn}D ${p.lost}L`)],
      [tr('득점 · 실점', 'Goals'), `${p.goalsFor} · ${p.goalsAgainst}`],
      ...(headline ? [[tr('분석', 'Analysis'), headline.title] as const] : []),
    ];
  }

  private trainingSummary(): ReadonlyArray<readonly [string, string]> {
    const m = medalCount(this.trainingRecords);
    return [[tr('금메달', 'Gold'), String(m.gold)], [tr('은메달', 'Silver'), String(m.silver)], [tr('동메달', 'Bronze'), String(m.bronze)]];
  }

  /** Ends whatever director runs the pitch: the prologue's lessons or a drill. */
  private endTutorial(): void {
    this.tutorial?.dispose();
    this.tutorial = null;
    this.training?.dispose();
    this.training = null;
    this.trainingOver = false;
    this.trainingHud.hide();
    this.deps.renderer.marks = [];
    this.hud.root.classList.remove('training');
  }

  private toMenu(): void {
    this.replaceRuntime(this.createAttractMatch());
    this.deps.renderer.setSession(this.choice.session); // the match behind the menu is played dry
    this.pauseMenu.close();
    this.results.close();
    this.hud.visible = false;
    this.go('menu');
  }

  private restart(): void {
    if (this.training) {
      this.pauseMenu.close();
      this.startTraining(this.training.state.id);
      return;
    }
    if (this.tutorial) {
      this.pauseMenu.close();
      this.startTutorial();
      return;
    }
    this.runtime.coordinator.restartMatch();
    this.tally?.reset();
    this.runtime.coordinator.resume();
    this.recorder.reset();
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
    this.hud.covered = mode === 'replay' || mode === 'paused' || mode === 'results';
    this.tutorialHud.covered = mode !== 'playing';
    this.trainingHud.covered = mode !== 'playing';
    if (mode === 'playing' || mode === 'replay' || mode === 'paused' || mode === 'results') {
      this.audio.setMusicLevel(this.tutorial ? MUSIC_LEVEL.lesson : MUSIC_LEVEL.off);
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
    this.endReplay();
    this.runtime = runtime;
    runtime.coordinator.followsBall = this.settings.followBall;
    if (this.recorder.capacity > 0 && runtime.world.players.length !== this.previous.players.length) {
      this.recorder = new ReplayRecorder(runtime.world.players.length);
    }
    this.recorder.reset();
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
    this.matchAudio.bind(events, this.runtime.coordinator.snapshot);
    this.tally?.dispose();
    // The cursor may already sit on the receiver when a pass is reported: go by where it was before the step.
    this.tally = this.runtime.human ? new PlayTally(events, (id) => id === this.previous.controlledPlayerId) : null;
    this.unsubscribeMatch = [
      events.on('MatchFinished', () => {
        this.finishedAt = this.clock;
        if (this.mode === 'playing') this.recordMatch();
      }),
      events.on('SecondHalfStarted', () => {
        this.snapCamera = true;
      }),
      events.on('ExtraTimeStarted', () => {
        this.snapCamera = true;
      }),
      // The goal replay shows these again, so it keeps what they looked like.
      events.on('GoalScored', (e) => this.recorder.markGoal(e.scoringSide, this.runtime.coordinator.snapshot.time)),
      events.on('GoalScored', (e) => this.recorder.note({ time: this.runtime.coordinator.snapshot.time, type: 'GoalScored', payload: e })),
      events.on('BallKicked', (e) => this.recorder.note({ time: this.runtime.coordinator.snapshot.time, type: 'BallKicked', payload: e })),
      events.on('ShotSaved', (e) => this.recorder.note({ time: this.runtime.coordinator.snapshot.time, type: 'ShotSaved', payload: e })),
      events.on('BallHitPost', (e) => this.recorder.note({ time: this.runtime.coordinator.snapshot.time, type: 'BallHitPost', payload: e })),
      events.on('NetImpact', (e) => this.recorder.note({ time: this.runtime.coordinator.snapshot.time, type: 'NetImpact', payload: e })),
    ];
  }

  // ---------------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------------

  private step(dt: number): void {
    // The replay freezes the match; nothing may advance it, whoever calls (the loop is gated too).
    if (this.mode === 'replay') return;
    if (this.mode === 'playing') this.deps.input.beginStep();
    copyMatchSnapshot(this.runtime.coordinator.snapshot, this.previous);
    this.runtime.coordinator.step(dt);
    this.work?.add(this.runtime.coordinator.snapshot, dt);
    if (this.mode === 'playing') this.tally?.afterStep(this.previous, this.runtime.coordinator.snapshot);
    if (this.mode === 'playing') this.tutorial?.afterStep(dt);
    if (this.mode === 'playing' && this.training) {
      const before = this.training.state.flash;
      this.training.afterStep(dt);
      const { flash } = this.training.state;
      if (flash && flash !== before) this.audio.play({ kind: flash.tone === 'great' ? 'lucky' : flash.tone === 'good' ? 'coin' : 'tick', intensity: 0.7 });
    }
    if (this.mode === 'playing' && !this.tutorial && !this.training && this.settings.goalReplay) this.recordReplay();
    // The attract match behind the menus loops forever.
    const front = this.mode !== 'playing' && this.mode !== 'paused' && this.mode !== 'results';
    if (front && this.runtime.coordinator.match.phase === 'fullTime') this.runtime.coordinator.restartMatch();
  }

  // ---------------------------------------------------------------------------
  // Goal replay
  // ---------------------------------------------------------------------------

  /** Keeps the recent seconds; when the goal celebration is about to end, shows the goal again. */
  private recordReplay(): void {
    const c = this.runtime.coordinator;
    const { match } = c;
    if (match.phase !== 'goal') {
      // The clip was shown, skipped or never started: forget the goal and record afresh.
      if (this.recorder.hasGoal) this.recorder.reset();
    }
    this.recorder.sample(c.snapshot);
    if (match.phase !== 'goal' || match.timeInPhase < match.goalCelebrationTime - 0.02) return;
    const clip = this.recorder.clip();
    if (clip) this.startReplay(clip);
    else this.recorder.reset();
  }

  private startReplay(clip: ReplayClip): void {
    const bus = new EventBus();
    const renderer = this.deps.renderer;
    renderer.bindEvents(bus);
    const player = new ReplayPlayer(clip);
    this.matchAudio.startReplay(bus, () => player.current, () => player.speed);
    this.replay = { player, bus, view: createMatchSnapshot(this.runtime.world.players.length) };
    this.snapCamera = true;
    this.replayOverlay.show(() => this.skipReplay());
    this.setMode('replay');
  }

  private skipReplay(): void {
    this.replay?.player.skip();
  }

  private endReplay(): void {
    const replay = this.replay;
    if (!replay) return;
    this.matchAudio.endReplay();
    this.replay = null;
    this.deps.renderer.bindEvents(this.runtime.coordinator.events);
    this.replayOverlay.hide();
    this.recorder.reset();
    copyMatchSnapshot(this.runtime.coordinator.snapshot, this.previous);
    this.snapCamera = true;
    if (this.mode === 'replay') this.setMode('playing');
  }

  /** The replayed frames with the live score, fouls and clock, for the scoreboard and minimap. */
  private replayHudView(replay: NonNullable<Game['replay']>, live: MatchSnapshot): MatchSnapshot {
    const view = replay.view;
    copyMatchSnapshot(replay.player.current, view);
    view.score.home = live.score.home;
    view.score.away = live.score.away;
    view.fouls.home = live.fouls.home;
    view.fouls.away = live.fouls.away;
    view.half = live.half;
    view.clockSeconds = live.clockSeconds;
    return view;
  }

  private render(alpha: number, frameSeconds: number): void {
    this.clock += frameSeconds;
    if (frameSeconds > 0) {
      this.fps += (1 / frameSeconds - this.fps) * 0.05;
      this.frameMs += (frameSeconds * 1000 - this.frameMs) * 0.05;
    }
    if (this.trainingOver) {
      this.toMenu();
      this.go('training');
    }
    if (this.training) {
      this.trainingHud.show(this.training.state);
      this.deps.renderer.marks = this.training.state.marks;
    }
    const snapshot = this.runtime.coordinator.snapshot;
    // From the final whistle on, the minimap would only sit on the result screen.
    this.hud.root.classList.toggle('ended', this.finishedAt >= 0 || this.mode === 'results');
    this.hud.root.classList.toggle('results', this.mode === 'results');
    this.hud.root.classList.toggle('paused', this.mode === 'paused');
    const replay = this.replay;
    const penalty = replay || this.mode === 'results' ? null : this.runtime.coordinator.penaltyView;
    this.deps.renderer.penalty = penalty;
    if (replay) {
      const p = replay.player;
      p.advance(frameSeconds);
      this.replayEvents.length = 0;
      p.takeEvents(this.replayEvents);
      this.hud.setPenalty(null, this.locate);
      for (const e of this.replayEvents) replay.bus.publish(e.type, e.payload as never);
      replay.bus.flush();
      this.deps.renderer.render(p.previous, p.current, p.alpha, frameSeconds, this.snapCamera);
      this.snapCamera = false;
      this.replayOverlay.setProgress(p.progress);
      this.hud.update(this.replayHudView(replay, snapshot), frameSeconds);
      this.matchAudio.updateReplay(p.current, p.speed, this.deps.renderer.landed);
      if (p.done) this.endReplay();
      return;
    }
    this.deps.renderer.render(this.previous, snapshot, alpha, frameSeconds, this.snapCamera);
    this.snapCamera = false;
    this.hud.setPenalty(penalty, this.locate);
    if (this.judge) this.hud.setProspect(this.mode === 'playing' && snapshot.phase === 'inPlay' ? this.judge.prospect : null);
    if (this.mode === 'playing' || this.mode === 'paused' || this.mode === 'results') this.hud.update(snapshot, frameSeconds);
    if (this.deps.touch && this.mode === 'playing') this.deps.touch.setContext(penalty ? (penalty.role === 'taker' ? 'spot' : 'dive') : touchContext(snapshot));
    const { match } = this.runtime.coordinator;
    this.matchAudio.update(
      { mode: this.mode === 'playing' || this.mode === 'paused' || this.mode === 'results' ? this.mode : 'menu', snapshot, halfLength: this.runtime.world.pitch.halfLength, secondsLeft: match.currentHalfDuration - match.clockSeconds, practice: this.training !== null || this.tutorial !== null, penalty, landed: this.deps.renderer.landed },
      frameSeconds,
    );
    if (this.finishedAt >= 0 && this.mode === 'playing' && this.clock - this.finishedAt > RESULTS_DELAY) this.showResults();
    if (this.debug.visible) this.writeDebug();
  }

  private showResults(): void {
    const c = this.runtime.coordinator;
    const mine = c.match.score[this.humanSide];
    const theirs = c.match.score[this.humanSide === 'home' ? 'away' : 'home'];
    const career = this.careerResults(mine > theirs, mine === theirs) ?? this.runResults(mine > theirs, mine === theirs);
    this.setMode('results');
    this.results.show({
      teams: this.runtime.setups,
      score: { home: c.match.score.home, away: c.match.score.away },
      goals: c.match.goals,
      stats: { home: c.stats.home, away: c.stats.away },
      possession: { home: c.stats.possessionShare('home'), away: c.stats.possessionShare('away') },
      ratings: this.matchRatings(),
      afterExtraTime: c.match.half > 2,
      ...(career ? { career } : {}),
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
    const periods = { 1: '1ST HALF', 2: '2ND HALF', 3: tr('연장 전반', 'EXTRA 1ST'), 4: tr('연장 후반', 'EXTRA 2ND') } as const;
    // The break after the second half is the one before extra time (a halfTime phase there only occurs when it is level).
    const half = m.phase === 'halfTime' ? (m.half === 2 ? tr('연장 전', 'EXTRA TIME') : 'HALF TIME') : m.phase === 'fullTime' ? 'FULL TIME' : periods[m.half];
    return { half, time: `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}${m.overTime ? ' +1' : ''}` };
  }

  private readonly locate = (x: number, y: number, z: number): { x: number; y: number } => this.deps.renderer.project(x, y, z, this.point);

  /** Where a point of the pitch is heard: its place on the screen, never quite in one ear only. */
  private readonly panOf = (x: number, z: number): number => {
    const width = this.deps.window.innerWidth || 1;
    const at = this.deps.renderer.project(x, 0.5, z, this.ear).x / width;
    return Math.max(-1, Math.min(1, at * 2 - 1)) * 0.8;
  };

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
    const heard = this.settings;
    this.settings = { ...settings };
    this.deps.renderer.applySettings(this.settings);
    this.audio.setVolume(this.settings.volume);
    this.audio.setCrowdVolume(this.settings.crowdVolume);
    if (heard.volume !== settings.volume || heard.crowdVolume !== settings.crowdVolume) {
      // Reaching for the volume means wanting to hear it.
      this.audio.setMuted(false);
      saveSound(this.soundSlot, this.settings);
    }
    if (heard.followBall !== settings.followBall) saveControl(this.controlSlot, this.settings);
    this.runtime.coordinator.followsBall = this.settings.followBall;
    this.syncSettings();
  }

  private syncSettings(): void {
    for (const panel of this.settingsPanels) panel.sync(this.settings, this.deps.renderer.broadcast.preset);
  }

  /** Keys that work during play (menus have their own navigation). */
  private onSystem(command: SystemCommand): void {
    const r = this.deps.renderer;
    switch (command) {
      case 'mute':
        this.audio.setMuted(!this.audio.muted);
        if (this.mode === 'playing') this.hud.show({ text: this.audio.muted ? 'SOUND OFF' : 'SOUND ON', seconds: 1, priority: 0 });
        break;
      case 'pause':
        if (this.mode === 'replay') this.skipReplay();
        else if (this.mode === 'playing') this.pause();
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
        if (this.mode === 'replay') this.skipReplay();
        break;
    }
  }

  /** Freeze the match while the portrait rotation prompt covers the controls. */
  private syncPlayState(): void {
    const { window: win, touch, input } = this.deps;
    const rotate = this.mode === 'playing' && !!touch && win.innerHeight >= win.innerWidth;
    if (rotate) touch.releaseAll();
    input.enabled = this.mode === 'playing' && !rotate;
    this.loop.simulating = this.mode !== 'paused' && this.mode !== 'replay' && !rotate;
  }

  private readonly onResize = (): void => {
    this.deps.renderer.resize(this.deps.window.innerWidth, this.deps.window.innerHeight);
    if (this.deps.touch && this.mode === 'playing') this.syncPlayState();
  };

  private readonly onVisibility = (): void => {
    if (this.deps.document.hidden) this.pause();
  };
}
