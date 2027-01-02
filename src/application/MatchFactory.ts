import { PerkTuning, type PerkId } from '../domain/rules/Perks';
import { PerkSystem, type PerkSides, type WearSides } from '../simulation/PerkSystem';
import { DEFAULT_DIFFICULTY, Difficulty, type DifficultyId } from '../config/DifficultyConfig';
import { GameplayConfig } from '../config/GameplayConfig';
import { PhysicsConfig } from '../config/PhysicsConfig';
import { movementFor, type Weather } from '../config/WeatherConfig';
import { Ball } from '../domain/entities/Ball';
import { Match, type MatchTiming } from '../domain/entities/Match';
import { Player } from '../domain/entities/Player';
import { Team } from '../domain/entities/Team';
import { EventBus } from '../domain/events/EventBus';
import type { IHumanInput, IScreenDirectionMapper } from '../domain/interfaces/IHumanInput';
import type { IPlayerController } from '../domain/interfaces/IPlayerController';
import { SeededRandom, type IRandom } from '../domain/math/SeededRandom';
import { formationById } from '../domain/models/Formation';
import { PitchGeometry } from '../domain/models/PitchGeometry';
import { PlayerAttributes } from '../domain/models/PlayerAttributes';
import { PlayerIdentity } from '../domain/models/PlayerIdentity';
import type { TeamSetup } from '../domain/models/TeamSetup';
import { otherSide, type TeamSide } from '../domain/models/Types';
import { KEEPER_DEFENDER_SYNERGY } from '../domain/rules/PlayStyleTraits';
import { FutsalRules } from '../domain/rules/FutsalRules';
import { ActionResolver } from '../simulation/actions/ActionResolver';
import { BallControlSystem } from '../simulation/actions/BallControlSystem';
import { DribblingSystem } from '../simulation/actions/DribblingSystem';
import { GoalkeeperSaveSystem } from '../simulation/actions/GoalkeeperSaveSystem';
import { PassingSystem, type PassingTuning } from '../simulation/actions/PassingSystem';
import { PossessionManager } from '../simulation/actions/PossessionManager';
import { ShootingSystem } from '../simulation/actions/ShootingSystem';
import { TacklingSystem } from '../simulation/actions/TacklingSystem';
import { DisciplineSystem } from '../simulation/DisciplineSystem';
import { FormationSystem } from '../simulation/ai/FormationSystem';
import type { TacticsOverride } from '../simulation/ai/TacticTuning';
import { TeamTactics } from '../simulation/ai/TeamTactics';
import { AIController, type AiTuning } from '../simulation/controllers/AIController';
import { GoalkeeperAIController, type KeeperTuning } from '../simulation/controllers/GoalkeeperAIController';
import { HumanController } from '../simulation/controllers/HumanController';
import { PlayerSwitcher } from '../simulation/controllers/PlayerSwitcher';
import { MovementSystem } from '../simulation/movement/MovementSystem';
import { BallPhysics } from '../simulation/physics/BallPhysics';
import { RestartSystem } from '../simulation/RestartSystem';
import { SimulationWorld } from '../simulation/SimulationWorld';
import { MatchCoordinator } from './MatchCoordinator';
import { MatchStats } from './MatchStats';

/** Tuning for the CPU side's controllers (empty = as configured). */
interface CpuTuning {
  readonly ai?: AiTuning;
  readonly keeper?: KeeperTuning;
  readonly passing?: PassingTuning;
}

export interface HumanControlOptions {
  readonly side: TeamSide;
  readonly input: IHumanInput;
  readonly directionMapper: IScreenDirectionMapper;
}

export interface MatchOptions {
  readonly home: TeamSetup;
  readonly away: TeamSetup;
  /** Omit for CPU vs CPU (tests, attract mode). */
  readonly human?: HumanControlOptions;
  readonly seed?: number;
  readonly halfDurationSeconds?: number;
  /** A match that is level after the second half goes to extra time (two shorter halves). Off for tests and self-play. */
  readonly extraTime?: boolean;
  /** Rain: a skidding ball and slippery footing, the same for both teams. Default clear. */
  readonly weather?: Weather;
  /** How sharp the CPU side is (default semi-pro: as tuned). */
  readonly difficulty?: DifficultyId;
  /** The side the difficulty applies to; by default the one the user does not control. */
  readonly difficultySide?: TeamSide;
  /** Team perks (the boards of a rogue run, and boss specialities). */
  readonly perks?: PerkSides;
  /** What single players wear (the gear of a rogue run). */
  readonly wear?: WearSides;
  /** What a team is about: a core tactic (`TacticTuning`), or a candidate in self-play. Left out, it plays as tuned. */
  readonly tactics?: Partial<Record<TeamSide, TacticsOverride>>;
}

/** Everything a match needs, built once and owned by the caller. */
export interface MatchRuntime {
  readonly coordinator: MatchCoordinator;
  readonly world: SimulationWorld;
  readonly pitch: PitchGeometry;
  readonly teams: Readonly<Record<TeamSide, Team>>;
  readonly setups: Readonly<Record<TeamSide, TeamSetup>>;
  readonly human: HumanController | null;
}

/**
 * Builds the complete football simulation from plain team data. No rendering or
 * browser APIs are involved, so the same factory serves the game and headless tests.
 * All dependencies are passed explicitly through constructors.
 */
export const createMatch = (options: MatchOptions): MatchRuntime => {
  const seed = options.seed ?? 20261219;
  const pitch = new PitchGeometry();
  const events = new EventBus();
  const physicsRng = new SeededRandom(seed);
  const aiRng = new SeededRandom(seed ^ 0x5bd1e995);
  const halfSeconds = options.halfDurationSeconds ?? GameplayConfig.match.halfDurationSeconds;
  const timing: MatchTiming = {
    ...GameplayConfig.match,
    halfDurationSeconds: halfSeconds,
    extraHalfDurationSeconds: options.extraTime ? Math.round(halfSeconds * GameplayConfig.match.extraHalfFactor) : 0,
  };
  const match = new Match(timing, 'home');

  const shapes: Record<TeamSide, FormationSystem> = {
    home: new FormationSystem(formationById(options.home.formationId), pitch),
    away: new FormationSystem(formationById(options.away.formationId), pitch),
  };
  const profile = Difficulty[options.difficulty ?? DEFAULT_DIFFICULTY];
  const cpuSide: TeamSide | null = options.difficultySide ?? (options.human ? otherSide(options.human.side) : null);
  /** How soon a side's outfield players read the play and its keeper reads a shot. */
  const reading = (scale: number): Required<Pick<CpuTuning, 'ai' | 'keeper'>> => ({
    ai: {
      ...GameplayConfig.ai,
      perceptionDelayMax: GameplayConfig.ai.perceptionDelayMax * scale,
      perceptionDelayMin: GameplayConfig.ai.perceptionDelayMin * scale,
    },
    keeper: {
      ...GameplayConfig.goalkeeper,
      reactionDelayMax: GameplayConfig.goalkeeper.reactionDelayMax * scale,
      reactionDelayMin: GameplayConfig.goalkeeper.reactionDelayMin * scale,
    },
  });
  const cpu = reading(profile.cpuReaction);
  const ai: AiTuning = {
    ...cpu.ai,
    decisionInterval: GameplayConfig.ai.decisionInterval * profile.cpuThinking,
    tackleCooldown: GameplayConfig.ai.tackleCooldown * profile.cpuTackleCooldown,
    tackleChance: profile.cpuTackle,
    feintBite: profile.cpuFeintBite,
    trickRate: profile.cpuTricks,
  };
  const tuningFor = (side: TeamSide): CpuTuning => {
    const base: CpuTuning = cpuSide === null ? {} : side === cpuSide ? { ai, keeper: cpu.keeper } : reading(profile.mateReaction);
    // A tactic reaches the carrier's decisions as well.
    const o = options.tactics?.[side];
    if (!o) return base;
    const { passing } = GameplayConfig;
    return {
      ...base,
      ...(o.ai ? { ai: { ...(base.ai ?? GameplayConfig.ai), ...o.ai } } : {}),
      ...(o.passing ? { passing: { ...passing, idealDistance: o.passing.idealDistance ?? passing.idealDistance, weights: { ...passing.weights, ...o.passing.weights } } } : {}),
    };
  };
  const tacticsFor = (side: TeamSide): TeamTactics => {
    const o = options.tactics?.[side];
    return new TeamTactics(
      side,
      shapes[side],
      pitch,
      aiRng,
      { ...GameplayConfig.ai, ...o?.ai },
      GameplayConfig.match,
      { ...GameplayConfig.support, ...o?.support },
      { ...GameplayConfig.offBall, ...o?.offBall },
      (id) => teams[side].getPlayers().find((p) => p.id === id)?.playStyle ?? 'custom',
      o ?? {},
    );
  };
  const tactics: Record<TeamSide, TeamTactics> = {
    home: tacticsFor('home'),
    away: tacticsFor('away'),
  };
  const teams: Record<TeamSide, Team> = {
    home: buildTeam('home', options.home, 1, 0, pitch, tactics.home, aiRng, tuningFor('home'), options.perks?.home),
    away: buildTeam('away', options.away, -1, options.home.players.length, pitch, tactics.away, aiRng, tuningFor('away'), options.perks?.away),
  };

  const playerCount = options.home.players.length + options.away.players.length;
  const possession = new PossessionManager(events, playerCount);
  const weather = options.weather ?? 'clear';
  const ball = new Ball(PhysicsConfig.ball.radius, weather === 'rain');
  const perks = options.perks || options.wear ? new PerkSystem(options.perks ?? {}, events, (side) => teams[side].getPlayers(), (id) => world.player(id), options.wear) : null;
  const world: SimulationWorld = new SimulationWorld(pitch, ball, teams.home, teams.away, possession, physicsRng, events, {
    cpuSide,
    cpuAccuracy: profile.cpuAccuracy,
    humanAccuracy: profile.humanAccuracy,
  }, perks ?? undefined);

  const dribbling = new DribblingSystem(world);
  const passing = new PassingSystem(world);
  const shooting = new ShootingSystem(world);
  const human = options.human ? new HumanController(options.human.input, options.human.directionMapper, pitch) : null;
  const switcher = new PlayerSwitcher(world, human ?? NULL_CONTROLLER, options.human?.side ?? null);

  const coordinator = new MatchCoordinator({
    world,
    celebrationRng: new SeededRandom(seed ^ 0x27d4eb2f),
    match,
    events,
    rules: new FutsalRules(pitch),
    ballPhysics: new BallPhysics(pitch),
    movement: new MovementSystem(pitch, movementFor(weather), undefined, undefined, undefined, undefined, perks ?? undefined),
    dribbling,
    ...(perks ? { perks } : {}),
    ballControl: new BallControlSystem(world, dribbling),
    tackling: new TacklingSystem(world, undefined, dribbling),
    discipline: new DisciplineSystem(world),
    goalkeeperSaves: new GoalkeeperSaveSystem(world),
    actions: new ActionResolver(world, passing, shooting, dribbling),
    tactics,
    restarts: new RestartSystem(world, match, shapes),
    switcher,
    human,
    stats: new MatchStats(events, (id) => world.player(id).side),
  });

  return { coordinator, world, pitch, teams, setups: { home: options.home, away: options.away }, human };
};

const buildTeam = (
  side: TeamSide,
  setup: TeamSetup,
  attackDirection: 1 | -1,
  firstId: number,
  pitch: PitchGeometry,
  tactics: TeamTactics,
  rng: IRandom,
  tuning: CpuTuning,
  perks: readonly PerkId[] = [],
): Team => {
  const team = new Team({
    side,
    name: setup.name,
    abbreviation: setup.abbreviation,
    kit: setup.kit,
    formation: formationById(setup.formationId),
    attackDirection,
  });
  // Synergy: a keeper with a defender (철벽) in front of him reads shots a little quicker.
  const withDefender = setup.players.some((p) => p.playStyle === 'defender');
  const keeperConfig = tuning.keeper ?? GameplayConfig.goalkeeper;
  const hands = perks.includes('ironHands') ? PerkTuning.ironHands : 1;
  const baseKeeper = hands === 1 ? keeperConfig : { ...keeperConfig, reactionDelayMax: keeperConfig.reactionDelayMax * hands, reactionDelayMin: keeperConfig.reactionDelayMin * hands };
  const keeperTuning: KeeperTuning = withDefender
    ? { ...baseKeeper, reactionDelayMax: baseKeeper.reactionDelayMax * KEEPER_DEFENDER_SYNERGY, reactionDelayMin: baseKeeper.reactionDelayMin * KEEPER_DEFENDER_SYNERGY }
    : baseKeeper;
  setup.players.forEach((data, i) => {
    const attributes = new PlayerAttributes(data.attributes);
    const identity = new PlayerIdentity({
      name: data.name,
      nickname: data.nickname,
      shirtNumber: data.shirtNumber,
      role: data.role,
      height: data.height,
      skinTone: data.skinTone,
      hairStyle: data.hairStyle,
      hairColor: data.hairColor,
      preferredFoot: data.preferredFoot,
    });
    const controller: IPlayerController =
      data.role === 'GK'
        ? new GoalkeeperAIController({ attributes, pitch, rng, board: tactics, tuning: keeperTuning })
        : new AIController({ attributes, board: tactics, pitch, rng, ...(tuning.ai ? { tuning: tuning.ai } : {}), ...(tuning.passing ? { passing: tuning.passing } : {}) });
    team.addPlayer(new Player({ id: firstId + i, side, identity, attributes, ...(data.playStyle ? { playStyle: data.playStyle } : {}), defaultController: controller }));
  });
  return team;
};

/** Placeholder used when nobody is controlling a team (CPU vs CPU). Never attached. */
const NULL_CONTROLLER: IPlayerController = {
  kind: 'human',
  decide: () => {
    throw new Error('No human controller in this match');
  },
  onAttach: () => undefined,
  onDetach: () => undefined,
};
