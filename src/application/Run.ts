import { DIFFICULTY_ORDER, type DifficultyId } from '../config/DifficultyConfig';
import type { Weather } from '../config/WeatherConfig';
import { SeededRandom } from '../domain/math/SeededRandom';
import { CORE_TACTICS, type CoreTacticId } from '../domain/models/CoreTactic';
import { ability01, type AttributeValues } from '../domain/models/PlayerAttributes';
import { BARE, GEAR_IDS, GEAR_PLACES, gearOf, Gears, type GearId, type Outfit } from './Gear';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PerkId, Wear } from '../domain/rules/Perks';
import { teamOverall } from '../domain/rules/Overall';
import { kitsClash, repairTeam, rerated, signPlayer } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { TeamCatalogue } from './ClubRosters';
import { changeStrip } from './Career';
import { LocalTeam, properName } from './LocalTeam';
import { drawLocal } from './LocalDraw';
import { cardOf, PlayerPool, samePerson, type PoolPlayer } from './PlayerPool';
import { SeasonTeams } from './SeasonTeams';
import { SideTactics } from './SideTactics';
import { logMatch, NO_LOG, NO_REPORT, readLog, type MatchReport, type PastRun, type RunLog } from './RunLog';
import { BOARD_IDS, boardKind, MAIN_IDS, moneyOf, openClauses, PLAY_BOARDS, powerOf, SLOTS, TOP_CLAUSE, type BoardId, type Clause, type Contract, type MainId } from './Sponsors';
import type { PayRules, StyleId } from './StyleJudge';
import { teamColours, withColours } from './TeamColour';
import { tierOf, type Tier } from './Tiers';

/**
 * A run: five players drawn at the start, three hearts, and opponents who get harder and harder.
 * Goals pay coins, more the better they are made (`StyleJudge`); between matches the coins buy
 * players, training, gear, advertising boards and hearts. A defeat costs a heart, and without hearts it is over.
 * After the seventh opponent the run is won, and may go on for as long as it lasts.
 * Everything random comes from the run's seed, so reopening the game never changes what is on offer.
 */

type Key = keyof AttributeValues;
export type BossTraitId = 'press' | 'passers' | 'cannons' | 'wall' | 'ambush' | 'drama';
/** What each boss is known for, and a word on how to deal with it. */
export const BossTraits: Readonly<Record<BossTraitId, { readonly name: string; readonly text: string; readonly tip: string; readonly perks: readonly PerkId[] }>> = {
  press: { name: tr('질식 압박', 'Suffocating press'), text: tr('끊임없이 달려들고 태클이 강함', 'They never stop running at you, and tackle well'), tip: tr('한두 번 만에 패스', 'Pass within a touch or two'), perks: ['suffocate'] },
  passers: { name: tr('패스 마스터', 'Pass masters'), text: tr('패스 4번을 이으면 날카로워짐', 'After four passes they turn sharp'), tip: tr('패스가 쌓이기 전에 끊기', 'Break it up early'), perks: ['tikiTaka'] },
  cannons: { name: tr('대포 군단', 'Cannon battery'), text: tr('멀리서도 강하고 정확한 슛', 'They shoot hard and true from far out'), tip: tr('공 가진 선수에게 바로 붙기', 'Get close to the ball'), perks: ['longShot', 'nonStop'] },
  wall: { name: tr('거미손 골키퍼', 'Spider-hands keeper'), text: tr('키퍼 반응이 빠르고 선방 뒤 역습', 'A quick keeper, and saves start counters'), tip: tr('키퍼를 끌어낸 뒤 옆으로', 'Draw the keeper out, then square it'), perks: ['ironHands', 'launchPad'] },
  ambush: { name: tr('역습 사냥꾼', 'Counter hunters'), text: tr('공을 뺏으면 빨라짐', 'Faster the moment they win the ball'), tip: tr('공격할 때 한 명은 뒤에', 'Keep a man back'), perks: ['hyena', 'launchPad'] },
  drama: { name: tr('극장 전문', 'Late-show experts'), text: tr('지고 있거나 마지막 40초에 강해짐', 'Stronger when behind and in the last 40 s'), tip: tr('한 골 차에 방심 금지', 'A one-goal lead is not safe'), perks: ['comeback', 'lateHero'] },
};
const BOSS_IDS = Object.keys(BossTraits) as BossTraitId[];

/** What a boss is known for decides how his team plays, where it says anything about that. */
const TRAIT_TACTIC: Readonly<Partial<Record<BossTraitId, CoreTacticId>>> = { press: 'press', passers: 'tikiTaka', ambush: 'counter' };

export type PlanId = 'save' | 'allIn' | 'lockUp' | 'star' | 'wager';

interface Plan {
  readonly name: string;
  readonly good: string;
  readonly bad: string;
  /** × what the match takes out of the players. */
  readonly tiring?: number;
  /** × what goals pay. */
  readonly pay?: number;
}
/**
 * The plan for one match: every one gives something and costs something, and one has to be chosen.
 * How the team plays is not among them: that is its core tactic (`Run.tactic`).
 */
export const Plans: Readonly<Record<PlanId, Plan>> = {
  save: { name: tr('체력 안배', 'Save the legs'), good: tr('체력 소모 -45%', 'Tires 45% less'), bad: tr('전원 -4', 'Everybody -4'), tiring: 0.55 },
  allIn: { name: tr('닥공', 'All-out attack'), good: tr('골 코인 ×1.4', 'Goals pay ×1.4'), bad: tr('상대 +5', 'Opponent +5'), pay: 1.4 },
  lockUp: { name: tr('빗장 수비', 'Bolt the door'), good: tr('DEF +12, 키퍼 +9', 'DEF +12, keeper +9'), bad: tr('골 코인 ×0.6', 'Goals pay ×0.6'), pay: 0.6 },
  star: { name: tr('에이스 몰빵', 'Give it to the star'), good: tr('주장 +14', 'Captain +14'), bad: tr('주장 체력 소모 +60%, 나머지 -3', 'Captain tires 60% more, others -3') },
  wager: { name: tr('저녁 내기', 'Dinner bet'), good: tr('이기면 +300코인', 'Win: +300 coins'), bad: tr('지면 코인 절반', 'Lose: half your coins') },
};
const PLAN_IDS = Object.keys(Plans) as PlanId[];

/** What a match takes out of a player and what gives it back (condition runs from 0 to 100). */
export const Condition = {
  /** Playing at all, and on top of it by how much he ran. */
  match: 14, running: 32, keeper: 11,
  /** A match on the bench. */
  rest: 40,
  /** One treatment in the shop. */
  physio: 45,
  /** Below this he is tired: this much less on the main ratings for every point. */
  tired: 60, perPoint: 0.3,
  /** Below this he cannot start, as long as somebody else can. */
  spent: 15,
} as const;
/** Players you may have besides the five on the pitch. */
export const BENCH = 3;

export type Offer =
  | { readonly kind: 'card'; readonly origin: string }
  | { readonly kind: 'board'; readonly id: BoardId }
  | { readonly kind: 'gear'; readonly id: GearId }
  | { readonly kind: 'heart' };

/** Something on the shelf. What is done for one player (training, a treatment) is always to be had and not on it. */
export interface Ware {
  readonly offer: Offer;
  readonly price: number;
  readonly sold: boolean;
}

/** What a win pays against this opponent. */
export const winPay = (o: Opponent): number => (o.boss ? Prices.bossWin : o.elite ? Prices.eliteWin : Prices.win);

/** What the last match paid. */
export interface Payslip {
  readonly goals: number;
  readonly win: number;
  readonly cleanSheet: number;
  readonly interest: number;
  /** What the main sponsor pays for it (a clean sheet); what he pays for goals is in `goals`. */
  readonly sponsor: number;
  /** The dinner bet, won or lost. */
  readonly wager: number;
}

/** How often a player has been trained, rating by rating. `all`: from when training raised them all at once. */
export type Training = Readonly<Partial<Record<Key | 'all', number>>>;

/** `contract`: a main sponsor to choose, or his contract to renew. */
export type RunPhase = 'draw' | 'captain' | 'contract' | 'route' | 'shop' | 'over' | 'won';

export interface Run {
  readonly version: 2;
  readonly seed: number;
  /** How many times something has been drawn: the next draw differs from the last. */
  readonly draws: number;
  readonly phase: RunPhase;
  /** Opponents beaten. */
  readonly stage: number;
  readonly hearts: number;
  readonly coins: number;
  /** Spins left on the starting machine. */
  readonly spins: number;
  /** The five who start. */
  readonly team: TeamSetup;
  /** The others, in their own positions. */
  readonly bench: readonly PlayerSetup[];
  /** How fresh each player is, 0 to 100, by shirt number. */
  readonly condition: Readonly<Record<string, number>>;
  /** What each player has been trained in, by shirt number. */
  readonly levels: Readonly<Record<string, Training>>;
  /** What each player wears, by shirt number. */
  readonly gear: Readonly<Record<string, Outfit>>;
  /** Shirt number of whoever wears the armband. */
  readonly captain: number | null;
  /** The main sponsor. Null before he has signed. */
  readonly main: Contract | null;
  /** Main sponsors to choose from now. */
  readonly offers: readonly MainId[];
  /** Who rents the boards beside the pitch, `SLOTS` at most. */
  readonly boards: readonly BoardId[];
  readonly shelf: readonly Ware[];
  /** Restocks bought in this shop. */
  readonly restocked: number;
  readonly pay: Payslip | null;
  /** Who comes next: drawn, not chosen, and known as soon as the shop opens. */
  readonly foe: string | null;
  /** They come as an elite side: a level harder, and better paid. */
  readonly elite: boolean;
  /** The three plans to choose from, and the one chosen for the match being played. */
  readonly plans: readonly PlanId[];
  readonly plan: PlanId | null;
  /** What your team is about, until you change it. */
  readonly tactic: CoreTacticId;
  /** Everybody met so far. */
  readonly met: readonly string[];
  /** Kicked off and not finished. */
  readonly playing: boolean;
  /** The last win was against an elite side: a better shelf. */
  readonly eliteWin: boolean;
  /** The last defeat came from walking out. */
  readonly walkedOut: boolean;
  /** Going on after the seventh opponent. */
  readonly endless: boolean;
  /** Everything that has happened so far. */
  readonly log: RunLog;
}

export const STAGES: ReadonlyArray<{ readonly difficulty: DifficultyId; readonly boss: boolean }> = [
  { difficulty: 'beginner', boss: false },
  { difficulty: 'beginner', boss: false },
  { difficulty: 'amateur', boss: true },
  { difficulty: 'amateur', boss: false },
  { difficulty: 'semiPro', boss: true },
  { difficulty: 'semiPro', boss: false },
  { difficulty: 'pro', boss: true },
];
export const HEARTS = 3;
const MAIN: readonly Key[] = ['pac', 'sho', 'pas', 'dri', 'def'];
const KEEPER: readonly Key[] = ['ref', 'han', 'pos'];
const BOSS_BONUS = 7;
/** What one training adds to the rating you choose, and what each one of the same player costs. */
export const TRAIN = { points: 10, prices: [150, 200, 260, 330, 410, 500] } as const;
/** One of the trainings there used to be, which raised everything at once, counts as so many. */
const OLD_TRAINING = 2;
export const Prices = {
  bronze: 260, silver: 420, gold: 680, legend: 1100, board: { stat: 340, money: 380, play: 420 }, heart: 650,
  physio: 200, restock: 80, win: 150, eliteWin: 250, bossWin: 350, cleanSheet: 80,
} as const;

/** The ratings that count for him, and that he can be trained in. */
export const mainKeys = (p: Pick<PlayerSetup, 'role'>): readonly Key[] => (p.role === 'GK' ? KEEPER : MAIN);

export const cardByOrigin = (origin: string): PoolPlayer => PlayerPool.find((c) => c.player.origin === origin)!;

/** Every side that can be met: the clubs and the season teams. */
export const sideOf = (id: string): { readonly team: TeamSetup; readonly season: string | null } => {
  const s = SeasonTeams.find((t) => t.id === id);
  return s ? { team: s.team, season: s.season } : { team: TeamCatalogue.find((t) => t.abbreviation === id)!, season: null };
};
const SIDES: readonly string[] = [...TeamCatalogue.map((t) => t.abbreviation), ...SeasonTeams.map((t) => t.id)];

const rngOf = (run: Pick<Run, 'seed' | 'draws'>): SeededRandom => new SeededRandom((run.seed ^ Math.imul(run.draws + 1, 0x9e3779b1)) >>> 0);
const pickOne = <T>(rng: SeededRandom, from: readonly T[]): T => from[Math.floor(rng.next() * from.length)]!;

/** Draws different cards nobody in the squad already is, by tier. The first one shares a club or a country with the squad, if it can. */
const drawCards = (rng: SeededRandom, team: { readonly players: readonly PlayerSetup[] }, chances: Readonly<Record<Tier, number>>, count: number): Offer[] => {
  const out: PoolPlayer[] = [];
  const squad = team.players.map(cardOf);
  const clubs = new Set(squad.map((c) => c?.colour).filter((x) => x && x !== LocalTeam.abbreviation));
  const nations = new Set(squad.map((c) => c?.nation).filter(Boolean));
  for (let i = 0; i < count; i++) {
    const free = PlayerPool.filter((c) => !team.players.some((p) => samePerson(p, c.player)) && !out.some((o) => samePerson(o.player, c.player)));
    const roll = rng.next();
    const tier: Tier = roll < chances.legend ? 'legend' : roll < chances.legend + chances.gold ? 'gold' : roll < chances.legend + chances.gold + chances.silver ? 'silver' : 'bronze';
    const ofTier = free.filter((c) => tierOf(c.player.origin!) === tier);
    const friends = i === 0 ? ofTier.filter((c) => (c.colour && clubs.has(c.colour)) || (c.nation && nations.has(c.nation))) : [];
    out.push(pickOne(rng, friends.length > 0 ? friends : ofTier));
  }
  return out.map((c) => ({ kind: 'card', origin: c.player.origin! }));
};

const REELS: ReadonlyArray<'GK' | 'FIX' | 'ALA_L' | 'ALA_R' | 'PIV'> = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];
export const SPINS = 2;
/**
 * A reel stops on the neighbourhood; once in a long while on a bronze card. With both spare spins
 * about one run in four starts with one, and never with two: the team is made in the shop.
 */
const REEL_LUCK = 0.02;
const isLocal = (p: PlayerSetup): boolean => p.origin?.startsWith(`${LocalTeam.abbreviation}-`) ?? false;

/** One player for each reel that is not held. */
const spin = (rng: SeededRandom, team: TeamSetup, held: ReadonlySet<number>, again: boolean): TeamSetup => {
  let players: readonly PlayerSetup[] = team.players;
  // Whoever is held stays; the others count once their reel has stopped.
  let real = players.some((p, i) => held.has(i) && !isLocal(p));
  REELS.forEach((role, i) => {
    if (held.has(i)) return;
    const others = players.filter((_, j) => j !== i);
    const roll = rng.next();
    const tier = roll < REEL_LUCK && !real ? 'bronze' : null;
    real ||= tier !== null;
    // On another spin somebody new, and nobody twice.
    const drawn = tier
      ? pickOne(rng, PlayerPool.filter((c) => c.player.role === role && tierOf(c.player.origin!) === tier && !(again && samePerson(c.player, players[i]!)) && !others.some((p) => samePerson(p, c.player)))).player
      : drawLocal(rng, role, { origins: again ? [players[i]!.origin] : [], names: [...players, ...team.players].map((p) => p.name) });
    players = players.map((p, j) => (j === i ? signPlayer(players, i, drawn) : p));
  });
  return { ...team, players };
};

/** What the armband gives whoever wears it, on each main rating. */
export const CAPTAIN = 6;

/** Pull the lever: every reel turns. */
export const newRun = (seed: number): Run => {
  const base: Run = {
    version: 2, seed: seed >>> 0, draws: 0, phase: 'draw', stage: 0, hearts: HEARTS, coins: 0, spins: SPINS, team: LocalTeam, bench: [], condition: {}, levels: {}, gear: {}, captain: null,
    main: null, offers: [], boards: [], shelf: [], restocked: 0, pay: null, foe: null, elite: false, plans: [], plan: null, tactic: 'oneTwo', met: [], playing: false, eliteWin: false, walkedOut: false, endless: false, log: NO_LOG,
  };
  return { ...base, draws: 1, team: spin(rngOf(base), LocalTeam, new Set(), false) };
};

/** Turn the reels that are not held once more. */
export const respin = (run: Run, held: ReadonlySet<number>): Run =>
  run.phase !== 'draw' || run.spins <= 0 || held.size >= REELS.length ? run : { ...run, draws: run.draws + 1, spins: run.spins - 1, team: spin(rngOf(run), run.team, held, true) };

/** Happy with the five: one of them will be captain. */
export const keepFive = (run: Run): Run => (run.phase !== 'draw' ? run : { ...run, phase: 'captain' });

/** Every side from the weakest to the strongest, as it takes the pitch. */
const LADDER = [...SIDES].map((id): [string, number] => [id, teamOverall(withColours(sideOf(id).team))]).sort((a, b) => a[1] - b[1]).map(([id]) => id);
/** Opponents are drawn from this many neighbours on that ladder, further up with every stage. */
const REACH = 12;
/** What the ratings of the first opponents lack (bosses get theirs back with BOSS_BONUS): a run starts among equals. */
const EASED: readonly number[] = [15, 12, 13, 8, 12, 6, 1];
const ELITE_EASED = 4;
const easedAt = (stage: number, elite: boolean): number => {
  const points = EASED[stage] ?? 0;
  return elite && points > 0 ? Math.max(0, points - ELITE_EASED) : points;
};

/** How often an opponent comes as an elite side: not before the first win, and never where a boss is waiting. */
const ELITE_LUCK = 1 / 3;

/** An opponent nobody has met this run, and three plans against him. */
const drawOpponent = (run: Run): Run => {
  const rng = rngOf(run);
  // Far into an endless run everybody has been met: then they come again.
  const unmet = SIDES.filter((id) => !run.met.includes(id));
  const open = unmet.length >= 6 ? unmet : SIDES.filter((id) => !run.met.slice(-6).includes(id));
  const from = Math.round((Math.min(1, run.stage / (STAGES.length - 1))) * (LADDER.length - REACH));
  const near = open.filter((id) => LADDER.indexOf(id) >= from && LADDER.indexOf(id) < from + REACH);
  const foe = pickOne(rng, near.length > 0 ? near : open);
  const elite = run.stage > 0 && !stageAt(run.stage).boss && rng.next() < ELITE_LUCK;
  const plans: PlanId[] = [];
  while (plans.length < 3) plans.push(pickOne(rng, PLAN_IDS.filter((id) => !plans.includes(id))));
  return { ...run, draws: run.draws + 1, foe, elite, plans, plan: null };
};

/** On to the opponent, the shop closed behind you. */
const toRoute = (run: Run): Run => ({ ...run, phase: 'route', shelf: [], restocked: 0 });

/** Everybody you have: the five who start, then the bench. Places count through both. */
export const squadOf = (run: Run): readonly PlayerSetup[] => [...run.team.players, ...run.bench];

const withSquad = (run: Run, squad: readonly PlayerSetup[]): Run => ({ ...run, team: { ...run.team, players: squad.slice(0, 5) }, bench: squad.slice(5) });

export const conditionOf = (run: Run, p: PlayerSetup): number => run.condition[p.shirtNumber] ?? 100;

const isKeeper = (p: PlayerSetup): boolean => (cardOf(p)?.player.role ?? p.role) === 'GK';

/** A new man for the bench, with a shirt number nobody else has. */
const enlist = (squad: readonly PlayerSetup[], origin: string): PlayerSetup => {
  const { player } = cardByOrigin(origin);
  const taken = new Set(squad.map((p) => p.shirtNumber));
  let shirtNumber = player.shirtNumber;
  while (taken.has(shirtNumber)) shirtNumber = (shirtNumber % 99) + 1;
  return { ...player, attributes: { ...player.attributes }, shirtNumber };
};

/** Two players change places: on the pitch they swap positions, from the bench one comes on in the other's. A keeper only for a keeper. */
export const swap = (run: Run, a: number, b: number): Run => {
  const squad = [...squadOf(run)];
  const [x, y] = [squad[a], squad[b]];
  if (!x || !y || a === b || isKeeper(x) !== isKeeper(y)) return run;
  const place = (p: PlayerSetup, at: number, other: PlayerSetup): PlayerSetup => ({ ...p, role: at < 5 ? other.role : (cardOf(p)?.player.role ?? p.role) });
  squad[a] = place(y, a, x);
  squad[b] = place(x, b, y);
  return withSquad(run, squad);
};

/** One of your five puts on the armband (`place` in the team), and three sponsors want to talk. */
export const chooseCaptain = (run: Run, place: number): Run => {
  const leader = run.team.players[place];
  return run.phase !== 'captain' || !leader ? run : offerContract({ ...run, captain: leader.shirtNumber });
};

/** How many main sponsors want the team. */
const SUITORS = 3;
/** A main sponsor to choose, or, once there is one, his contract to renew; if it cannot get any better, straight on. */
const offerContract = (run: Run): Run => {
  if (run.main) return openClauses(run.main).length > 0 ? { ...run, phase: 'contract', offers: [] } : run;
  const rng = rngOf(run);
  const offers: MainId[] = [];
  while (offers.length < SUITORS) offers.push(pickOne(rng, MAIN_IDS.filter((id) => !offers.includes(id))));
  return { ...run, draws: run.draws + 1, phase: 'contract', offers };
};
/** Signed: on to the shop if it is open already, to the opponent if he is known, or to the first one. */
const signed = (run: Run): Run =>
  run.shelf.length > 0 ? { ...run, phase: 'shop', offers: [] } : run.foe ? { ...run, phase: 'route', offers: [] } : toRoute(drawOpponent({ ...run, offers: [] }));

/** One of the three signs, for the whole run. */
export const signMain = (run: Run, id: MainId): Run =>
  run.phase === 'contract' && !run.main && run.offers.includes(id) ? signed({ ...run, main: { id, money: 0, power: 0 } }) : run;
/** After a boss: what he pays, or what he does for the team. */
export const renewMain = (run: Run, clause: Clause): Run =>
  run.phase === 'contract' && run.main && openClauses(run.main).includes(clause) ? signed({ ...run, main: { ...run.main, [clause]: run.main[clause] + 1 } }) : run;

export const outfitOf = (run: Pick<Run, 'gear'>, p: Pick<PlayerSetup, 'shirtNumber'>): Outfit => run.gear[p.shirtNumber] ?? BARE;

const raised = (p: PlayerSetup, by: Readonly<Partial<Record<Key, number>>>): PlayerSetup => raise({ ...LocalTeam, players: [p] }, () => by).players[0]!;
/** A player as he plays for you: with what he wears, and the captain a little better than he is. */
export const asHePlays = (run: Pick<Run, 'captain' | 'gear'>, p: PlayerSetup): PlayerSetup => {
  let man = p.shirtNumber === run.captain ? raised(p, all(mainKeys(p), CAPTAIN)) : p;
  for (const g of gearOf(outfitOf(run, p))) if (g.ratings) man = raised(man, g.ratings);
  return man;
};

/** Players in the five who are spent although somebody on the bench could take over: nobody kicks off like that. */
export const mustRest = (run: Run): number[] => {
  const spent = (p: PlayerSetup): boolean => conditionOf(run, p) < Condition.spent;
  return run.team.players.map((_, i) => i).filter((i) => {
    const p = run.team.players[i]!;
    return spent(p) && run.bench.some((b) => isKeeper(b) === isKeeper(p) && !spent(b));
  });
};

export interface Opponent {
  readonly id: string;
  readonly team: TeamSetup;
  readonly season: string | null;
  readonly difficulty: DifficultyId;
  readonly boss: boolean;
  /** What a boss is known for; in an endless run everybody has something, later two things. */
  readonly traits: readonly BossTraitId[];
  /** How they play. */
  readonly tactic: CoreTacticId;
  readonly elite: boolean;
  /** Points his players lack on their main ratings, early in a run. */
  readonly eased: number;
  readonly session: 'day' | 'night';
  readonly weather: Weather;
}

/** The terms of a stage; beyond the seventh, always the hardest, with a boss every third. */
export const stageAt = (stage: number): { readonly difficulty: DifficultyId; readonly boss: boolean } => STAGES[stage] ?? { difficulty: 'pro', boss: (stage - STAGES.length) % 3 === 2 };

/** The specialities are dealt out once a run: every boss has another one. */
const traitsNow = (run: Run): BossTraitId[] => {
  const { boss } = stageAt(run.stage);
  const beyond = run.stage - STAGES.length;
  if (!boss && beyond < 0) return [];
  const rng = new SeededRandom((run.seed ^ 0xb055 ^ (beyond < 0 ? 0 : Math.imul(run.met.length + 1, 0x27d4eb2f))) >>> 0);
  const deck = [...BOSS_IDS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  if (beyond >= 0) return deck.slice(0, Math.min(3, 1 + Math.floor(beyond / 3) + (boss ? 1 : 0)));
  return [deck[STAGES.slice(0, run.stage).filter((s) => s.boss).length]!];
};

/** Who comes next, in full. Only while there is somebody: between the captain's choice and the end. */
export const nextOpponent = (run: Run): Opponent => {
  const id = run.foe!;
  const { elite } = run;
  const { team, season } = sideOf(id);
  const stage = stageAt(run.stage);
  const level = Math.min(DIFFICULTY_ORDER.length - 1, DIFFICULTY_ORDER.indexOf(stage.difficulty) + (elite ? 1 : 0));
  // By the match and not by what has been drawn: a restock must not change the weather.
  const rng = new SeededRandom((run.seed ^ Math.imul(run.met.length * 2 + 1, 0x85ebca6b)) >>> 0);
  const traits = traitsNow(run);
  return {
    id, season, elite, eased: easedAt(run.stage, elite), boss: stage.boss, traits,
    tactic: traits.map((t) => TRAIT_TACTIC[t]).find((t) => t !== undefined) ?? SideTactics.get(id)!, difficulty: DIFFICULTY_ORDER[level]!,
    team: kitsClash(team, run.team) ? changeStrip(team, run.team) : team,
    session: rng.next() < 0.5 ? 'day' : 'night',
    weather: rng.next() < 0.3 ? 'rain' : 'clear',
  };
};

const raise = (team: TeamSetup, by: (p: PlayerSetup) => Readonly<Partial<Record<Key, number>>>): TeamSetup => ({
  ...team,
  players: team.players.map((p) => {
    const attributes = { ...p.attributes } as Record<Key, number>;
    for (const [k, v] of Object.entries(by(p))) attributes[k as Key] = Math.max(1, Math.min(99, attributes[k as Key] + v));
    return { ...p, attributes };
  }),
});
const all = (keys: readonly Key[], v: number): Partial<Record<Key, number>> => Object.fromEntries(keys.map((k) => [k, v]));

const rents = (run: Run, id: BoardId): boolean => run.boards.includes(id);
export const colourExtra = (run: Run): number => (rents(run, 'scarf') ? 1 : 0);

const dressed = (run: Run, p: PlayerSetup): PlayerSetup => {
  const main = outfitOf(run, p).main;
  return { ...asHePlays(run, p), ...(main ? { boots: Gears[main].colour } : {}) };
};

/** Your team as it takes the pitch: with its colours, sponsors and plan, and as tired as it is. */
export const runTeam = (run: Run, weather: Weather, plan: PlanId | null = run.plan): TeamSetup => {
  let team = withColours({ ...run.team, players: run.team.players.map((p) => dressed(run, p)) }, colourExtra(run));
  const has = (id: BoardId): boolean => rents(run, id);
  const main = powerOf(run.main);
  if (main.points > 0) team = raise(team, (p) => (main.captain ? (p.shirtNumber === run.captain ? all(mainKeys(p), main.points) : {}) : p.role === 'GK' && main.keeper ? all(KEEPER, main.points) : all(main.ratings, main.points)));
  if (has('gloves')) team = raise(team, (p) => (p.role === 'GK' ? all(KEEPER, 11) : {}));
  if (has('boots')) team = raise(team, () => ({ pac: 9 }));
  if (has('umbrella') && weather === 'rain') team = raise(team, (p) => all(mainKeys(p), 9));
  if (has('armband')) team = raise(team, (p) => (p.shirtNumber === run.captain ? all(mainKeys(p), 11) : {}));
  if (has('lunchbox')) team = raise(team, () => ({ sta: 14, rea: 6 }));
  if (has('underdog') && run.hearts === 1) team = raise(team, (p) => all(mainKeys(p), 10));
  if (has('shinpads')) team = raise(team, () => ({ def: 9 }));
  if (has('notebook')) team = raise(team, () => ({ pas: 6, ftc: 6 }));
  if (plan === 'save') team = raise(team, (p) => all(mainKeys(p), -4));
  if (plan === 'lockUp') team = raise(team, (p) => (p.role === 'GK' ? all(KEEPER, 9) : { def: 12 }));
  if (plan === 'star') team = raise(team, (p) => all(mainKeys(p), p.shirtNumber === run.captain ? 14 : -3));
  return raise(team, (p) => all(mainKeys(p), -tiredBy(run, conditionOf(run, p))));
};

/** Points a tired player lacks on each main rating. */
export const tiredBy = (run: Pick<Run, 'main'>, condition: number): number => Math.round(Math.max(0, Condition.tired - condition) * Condition.perPoint * (1 - powerOf(run.main).awake));

export const opponentTeam = (o: Opponent, plan: PlanId | null = null): TeamSetup => {
  const team = withColours(o.team);
  // At the top level an elite side is raised instead.
  const extra = (o.boss ? BOSS_BONUS : 0) + (o.elite && o.difficulty === 'pro' ? 3 : 0) + (plan === 'allIn' ? 5 : 0) - o.eased;
  return extra !== 0 ? raise(team, (p) => all(mainKeys(p), extra)) : team;
};

/** The perks your boards bring into the match. */
export const runPerks = (run: Run): PerkId[] => PLAY_BOARDS.filter((id) => rents(run, id));

/** What each of the five brings by what he wears. */
export const runWear = (run: Run): Wear[] => run.team.players.map((p) => Object.assign({}, ...gearOf(outfitOf(run, p)).map((g) => g.wear ?? {})) as Wear);

export const opponentPerks = (o: Opponent): readonly PerkId[] => [...new Set(o.traits.flatMap((t) => BossTraits[t].perks))];

/** Changing what the team is about: any time between two matches, and it costs nothing. */
export const chooseTactic = (run: Run, tactic: CoreTacticId): Run => (run.tactic === tactic ? run : { ...run, tactic });

/** Off you go, with one of the plans on the table and nobody in the five who cannot stand any more. */
export const kickOff = (run: Run, plan: PlanId): Run =>
  run.phase === 'route' && run.plans.includes(plan) && mustRest(run).length === 0 ? { ...run, playing: true, plan, walkedOut: false } : run;

/** How your sponsors change the price of a goal. */
export const payRules = (run: Run): PayRules => {
  const has = (id: BoardId): boolean => rents(run, id);
  const main = moneyOf(run.main);
  const plus: Partial<Record<StyleId, number>> = {};
  const more = (styles: readonly StyleId[], by: number): void => styles.forEach((s) => (plus[s] = (plus[s] ?? 0) + by));
  if (has('pairs')) more(['oneTwo'], 1);
  if (has('showman')) more(['nonStop', 'trick', 'aerial'], 0.5);
  more(main.styles, main.plus);
  const by = Object.fromEntries(run.team.players.flatMap((p, i) => gearOf(outfitOf(run, p)).flatMap((g) => (g.pay ? [[i, g.pay]] : []))));
  return {
    ...(Object.keys(by).length > 0 ? { by } : {}),
    perGoal: main.perGoal,
    perPass: (has('passbook') ? 15 : 0) + main.perPass,
    plus,
    all: (has('goldenBall') ? 1.3 : 1) * (run.plan ? (Plans[run.plan].pay ?? 1) : 1),
  };
};

export const boardPrice = (id: BoardId): number => Prices.board[boardKind(id)];

/** Gear nobody of yours has, `count` pieces at most; for a keeper one in the lot at most. */
const drawGear = (rng: SeededRandom, run: Run, count: number): Ware[] => {
  const worn = new Set(Object.values(run.gear).flatMap((o) => GEAR_PLACES.map((place) => o[place])));
  const out: GearId[] = [];
  while (out.length < count) {
    const free = GEAR_IDS.filter((id) => !worn.has(id) && !out.includes(id) && !(Gears[id].keeper && out.some((x) => Gears[x].keeper)));
    if (free.length === 0) break;
    out.push(pickOne(rng, free));
  }
  return out.map((id) => ({ offer: { kind: 'gear', id }, price: Gears[id].price, sold: false }));
};

/** What is on the shelf: three players, two boards (three after a boss), two pieces of gear, and a heart if you need one. */
const stock = (run: Run): Run => {
  const rng = rngOf(run);
  const boss = run.stage > 0 && stageAt(run.stage - 1).boss;
  const luck = Math.min(1, run.stage / STAGES.length);
  const better = run.eliteWin || boss ? 0.15 : 0;
  // Bronze and silver at first; gold from the first boss on, legends from the second.
  const chances = run.stage < 3 ? { legend: 0, gold: better / 3, silver: 0.25 + 0.4 * luck + better, bronze: 1 } : { legend: run.stage < 5 ? 0 : 0.06 + better / 2, gold: 0.1 + 0.25 * luck + better, silver: 0.45, bronze: 1 };
  const ware = (offer: Offer, price: number): Ware => ({ offer, price, sold: false });
  const cards = drawCards(rng, { players: squadOf(run) }, chances, 3).map((o) => ware(o, Prices[tierOf((o as { origin: string }).origin)]));
  const boards: Ware[] = [];
  for (let i = 0; i < (boss ? 3 : 2); i++) {
    const free = BOARD_IDS.filter((id) => !rents(run, id) && !boards.some((w) => (w.offer as { id: BoardId }).id === id));
    // The first one is always for how you play.
    const id = pickOne(rng, i === 0 ? free.filter((b) => boardKind(b) === 'play') : free);
    boards.push(ware({ kind: 'board', id }, boardPrice(id)));
  }
  return { ...run, draws: run.draws + 1, phase: 'shop', shelf: [...cards, ...boards, ...drawGear(rng, run, 2), ...(run.hearts < HEARTS ? [ware({ kind: 'heart' }, Prices.heart)] : [])] };
};

/** The shop opens, and who comes next is known before a coin is spent. */
const openShop = (run: Run): Run => stock(drawOpponent(run));

/** Everybody's condition once the match is over: the five have run, the others have rested. */
const after = (run: Run, work: readonly number[]): Record<string, number> => {
  const c = Condition;
  const plan = (run.plan ? (Plans[run.plan].tiring ?? 1) : 1) * (1 - powerOf(run.main).spared);
  const out: Record<string, number> = {};
  run.team.players.forEach((p, i) => {
    const legs = 1.35 - 0.7 * ability01(p.attributes.sta);
    const cost = p.role === 'GK' ? c.keeper : (c.match + c.running * Math.min(1.6, work[i] ?? 1)) * legs;
    const star = run.plan === 'star' && p.shirtNumber === run.captain ? 1.6 : 1;
    const gear = gearOf(outfitOf(run, p)).reduce((x, g) => x * (g.tiring ?? 1), 1);
    out[p.shirtNumber] = Math.max(0, Math.round(conditionOf(run, p) - cost * plan * star * gear));
  });
  for (const p of run.bench) out[p.shirtNumber] = Math.min(100, conditionOf(run, p) + c.rest);
  return out;
};

/** Everybody's condition after the next match, should it be an ordinary one. */
export const conditionAhead = (run: Run, plan: PlanId | null): Readonly<Record<string, number>> => after({ ...run, plan }, []);

/**
 * The final whistle. `earned`: what your goals paid. A win opens the next stage and pays a
 * bonus, a draw costs nothing, a defeat costs a heart. As long as there is one left the shop opens.
 * `work`: how much each of the five ran, 1 being an ordinary match. `report`: what goes into the log.
 */
export const finishMatch = (run: Run, goalsFor: number, goalsAgainst: number, earned = 0, work: readonly number[] = [], report: MatchReport = NO_REPORT): Run => {
  if (!run.playing) return run;
  const foe = run.foe!;
  const { elite } = run;
  const { boss } = stageAt(run.stage);
  const won = goalsFor > goalsAgainst;
  const hearts = goalsFor < goalsAgainst ? run.hearts - 1 : won && boss ? Math.min(HEARTS, run.hearts + 1) : run.hearts;
  const has = (id: BoardId): boolean => rents(run, id);
  const pay: Payslip = {
    goals: earned,
    win: won ? (boss ? Prices.bossWin : elite ? Prices.eliteWin : Prices.win) + (has('sponsor') ? 150 : 0) : 0,
    cleanSheet: won && goalsAgainst === 0 ? Prices.cleanSheet : 0,
    sponsor: won && goalsAgainst === 0 ? moneyOf(run.main).cleanSheet : 0,
    wager: run.plan === 'wager' ? (won ? 300 : goalsFor < goalsAgainst ? -Math.floor(run.coins / 2) : 0) : 0,
    interest: has('piggyBank') ? Math.min(200, Math.floor(run.coins * 0.15)) : 0,
  };
  const done: Run = {
    ...run, playing: false, met: [...run.met, foe], hearts, pay, foe: null, elite: false, restocked: 0, eliteWin: won && elite,
    condition: after(run, work),
    coins: run.coins + pay.goals + pay.win + pay.cleanSheet + pay.sponsor + pay.interest + pay.wager, stage: run.stage + (won ? 1 : 0),
    log: logMatch(run.log, { foe, goalsFor, goalsAgainst, boss, elite, walkedOut: false, tactic: run.tactic }, run.team.players, report),
  };
  if (hearts <= 0) return { ...done, hearts: 0, phase: 'over', shelf: [] };
  if (done.stage === STAGES.length && won) return { ...done, phase: 'won', shelf: [] };
  const shop = openShop(done);
  return won && boss ? offerContract(shop) : shop;
};

/** Everything the last match brought, the dinner bet included. */
export const income = (run: Run): number => (run.pay ? run.pay.goals + run.pay.win + run.pay.cleanSheet + run.pay.sponsor + run.pay.interest + run.pay.wager : 0);

/** A match left before the end is lost, and pays nothing. */
export const settle = (run: Run): Run => {
  if (!run.playing) return run;
  const lost = finishMatch(run, 0, 1);
  return { ...lost, walkedOut: true, log: { ...lost.log, matches: lost.log.matches.map((m, i, all) => (i === all.length - 1 ? { ...m, walkedOut: true } : m)) } };
};

/** After the seventh: on and on, until the hearts run out. */
export const goOn = (run: Run): Run => (run.phase === 'won' ? offerContract(openShop({ ...run, endless: true })) : run);

/** How often he has been trained, all together. */
export const levelOf = (run: Run, p: PlayerSetup): number => Object.values(run.levels[p.shirtNumber] ?? {}).reduce((a, n) => a + n, 0);

/** The next training of this player, or null when he has had them all. */
export const trainPrice = (run: Run, place: number): number | null => TRAIN.prices[levelOf(run, squadOf(run)[place]!)] ?? null;

/** Trains one of his main ratings, the one you choose. */
export const train = (run: Run, place: number, key: Key): Run => {
  const squad = squadOf(run);
  const man = squad[place];
  if (run.phase !== 'shop' || !man || !mainKeys(man).includes(key) || man.attributes[key] >= 99) return run;
  const price = trainPrice(run, place);
  if (price === null || price > run.coins) return run;
  const had = run.levels[man.shirtNumber] ?? {};
  return {
    ...withSquad(run, squad.map((p) => (p === man ? raised(p, { [key]: TRAIN.points }) : p))),
    coins: run.coins - price, levels: { ...run.levels, [man.shirtNumber]: { ...had, [key]: (had[key] ?? 0) + 1 } },
  };
};

/** A treatment: fresher at once. As often as you can pay for it. */
export const treat = (run: Run, place: number): Run => {
  const man = squadOf(run)[place];
  if (run.phase !== 'shop' || !man || conditionOf(run, man) >= 100 || Prices.physio > run.coins) return run;
  return { ...run, coins: run.coins - Prices.physio, condition: { ...run.condition, [man.shirtNumber]: Math.min(100, conditionOf(run, man) + Condition.physio) } };
};

/** Whom this fits. */
export const wearersOf = (run: Run, id: GearId): number[] => squadOf(run).map((_, i) => i).filter((i) => isKeeper(squadOf(run)[i]!) === Gears[id].keeper);

/** Who could leave for this card: nobody has to while there is room on the bench. */
export const placesFor = (run: Run, origin: string): number[] => {
  if (run.bench.length < BENCH) return [];
  const keeper = cardByOrigin(origin).player.role === 'GK';
  // From the five only somebody he can stand in for.
  return squadOf(run).map((_, i) => i).filter((i) => i >= 5 || isKeeper(squadOf(run)[i]!) === keeper);
};

/**
 * Buys something off the shelf. A player goes to the bench; with a full bench `place` says who
 * leaves for him, and with every board let it says which one comes down. Gear needs to know whose it
 * is: what he wore there before is gone.
 */
export const buy = (run: Run, ware: number, place?: number): Run => {
  const w = run.shelf[ware];
  if (run.phase !== 'shop' || !w || w.sold) return run;
  const o = w.offer;
  const sold = (change: (r: Run) => Run): Run =>
    w.price > run.coins ? run : { ...change(run), coins: run.coins - w.price, shelf: run.shelf.map((x, i) => (i === ware ? { ...x, sold: true } : x)) };
  if (o.kind === 'heart') return run.hearts >= HEARTS ? run : sold((r) => ({ ...r, hearts: r.hearts + 1 }));
  if (o.kind === 'board') {
    if (rents(run, o.id)) return run;
    if (run.boards.length < SLOTS) return sold((r) => ({ ...r, boards: [...r.boards, o.id] }));
    return place === undefined || !run.boards[place] ? run : sold((r) => ({ ...r, boards: r.boards.map((b, i) => (i === place ? o.id : b)) }));
  }
  const squad = squadOf(run);
  if (o.kind === 'gear') {
    const man = place === undefined || !wearersOf(run, o.id).includes(place) ? undefined : squad[place];
    return !man ? run : sold((r) => ({ ...r, gear: { ...r.gear, [man.shirtNumber]: { ...outfitOf(r, man), [Gears[o.id].place]: o.id } } }));
  }
  const newcomer = enlist(squad, o.origin);
  if (run.bench.length < BENCH) return sold((r) => ({ ...r, bench: [...r.bench, newcomer] }));
  if (place === undefined || !placesFor(run, o.origin).includes(place)) return run;
  const leaving = squad[place]!;
  const forget = <T>(of: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(of).filter(([k]) => k !== String(leaving.shirtNumber)));
  return sold((r) => ({
    ...withSquad(r, squad.map((p, i) => (i === place ? { ...newcomer, role: place < 5 ? leaving.role : newcomer.role } : p))),
    // Whatever he was given goes with him.
    levels: forget(r.levels), condition: forget(r.condition), gear: forget(r.gear),
    // Without the captain the newcomer leads.
    captain: leaving.shirtNumber === r.captain ? newcomer.shirtNumber : r.captain,
  }));
};

/** Every restock in the same shop costs more than the last. */
export const restockPrice = (run: Run): number => {
  const paid = run.restocked - (rents(run, 'coin') ? 1 : 0);
  return paid < 0 ? 0 : Prices.restock * (paid + 1);
};

export const restock = (run: Run): Run => {
  const price = restockPrice(run);
  return run.phase !== 'shop' || price > run.coins ? run : { ...stock({ ...run, coins: run.coins - price }), restocked: run.restocked + 1 };
};

export const leaveShop = (run: Run): Run => (run.phase === 'shop' ? toRoute({ ...run, walkedOut: false }) : run);

/** The team colours if this card played in the place where he brings the most. */
export const coloursWith = (run: Run, origin: string): ReturnType<typeof teamColours> => {
  const newcomer = enlist(squadOf(run), origin);
  const keeper = newcomer.role === 'GK';
  let best: ReturnType<typeof teamColours> = [];
  const worth = (c: ReturnType<typeof teamColours>): number => c.reduce((a, x) => a + x.bonus * x.members.length, 0);
  run.team.players.forEach((p, i) => {
    if (isKeeper(p) !== keeper || p.shirtNumber === run.captain) return;
    const colours = teamColours(run.team.players.map((q, j) => (j === i ? newcomer : q)), colourExtra(run));
    if (worth(colours) > worth(best)) best = colours;
  });
  return best;
};

// ---------------------------------------------------------------------------

export interface RunRecord {
  readonly runs: number;
  readonly cleared: number;
  /** Most opponents beaten in one run. */
  readonly best: number;
}
export const NO_RECORD: RunRecord = { runs: 0, cleared: 0, best: 0 };

/** A run that has just ended goes into the record. */
export const addRun = (r: RunRecord, run: Run): RunRecord => ({ runs: r.runs + 1, cleared: r.cleared + (run.phase === 'won' ? 1 : 0), best: Math.max(r.best, run.stage) });
/** An endless run counted when it was won: now only how far it got. */
export const extendRun = (r: RunRecord, run: Run): RunRecord => ({ ...r, best: Math.max(r.best, run.stage) });

/** How a run that has ended is remembered. */
export const pastOf = (run: Run, at: number): PastRun => ({
  seed: run.seed, at, stage: run.stage, cleared: run.phase === 'won' || run.endless, captain: squadOf(run).find((p) => p.shirtNumber === run.captain)?.name ?? '', log: run.log,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);

export const readRecord = (raw: unknown): RunRecord => (isRecord(raw) ? { runs: count(raw.runs, 1e6), cleared: count(raw.cleared, 1e6), best: count(raw.best, 999) } : NO_RECORD);

const readOffer = (raw: unknown): Offer | null => {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'heart') return { kind: 'heart' };
  if (raw.kind === 'gear' && GEAR_IDS.includes(raw.id as GearId)) return { kind: 'gear', id: raw.id as GearId };
  // Boards were called relics before there was a main sponsor.
  if ((raw.kind === 'board' || raw.kind === 'relic') && BOARD_IDS.includes(raw.id as BoardId)) return { kind: 'board', id: raw.id as BoardId };
  if (raw.kind === 'card' && PlayerPool.some((c) => c.player.origin === raw.origin)) return { kind: 'card', origin: raw.origin as string };
  return null;
};

/** Training was a number once: so many times everything. */
const readTraining = (raw: unknown): Training => {
  const most = TRAIN.prices.length;
  if (!isRecord(raw)) return { all: Math.min(most, count(raw, most) * OLD_TRAINING) };
  return Object.fromEntries([...MAIN, ...KEEPER, 'all'].map((k) => [k, count(raw[k], most)] as const).filter(([, n]) => n > 0));
};
const readOutfit = (raw: unknown, keeper: boolean): Outfit =>
  Object.fromEntries(GEAR_PLACES.map((place) => [place, isRecord(raw) ? raw[place] : undefined] as const).filter(([place, id]) => GEAR_IDS.includes(id as GearId) && Gears[id as GearId].place === place && Gears[id as GearId].keeper === keeper));
/** Used to be on the shelf, and are to be had without one now. */
const OFF_SHELF: readonly unknown[] = ['upgrade', 'physio'];

const COINS_FOR_OLD = 500;
/** Plans there used to be. */
const GONE: readonly string[] = ['press', 'passing', 'waiting'];

/** Reads a stored run. Anything that does not add up means there is none. */
export const readRun = (raw: unknown): Run | null => {
  if (!isRecord(raw) || (raw.version !== 1 && raw.version !== 2) || !isRecord(raw.team)) return null;
  const { team: saved, repaired } = repairTeam(raw.version === 1 ? rerated(raw.team) : raw.team, LocalTeam);
  if (repaired) return null;
  const team = { ...saved, players: saved.players.map(properName) };
  const strings = (v: unknown, known: readonly string[]): string[] => (Array.isArray(v) ? v.filter((x): x is string => known.includes(x as string)) : []);
  const old = raw.version === 1;
  const phase = (old && raw.phase === 'reward' ? 'shop' : raw.phase) as RunPhase;
  if (!['draw', 'captain', 'contract', 'route', 'shop', 'over', 'won'].includes(phase)) return null;
  // There used to be two to choose from, the second one an elite side: the match goes on against whoever it was, or else the first.
  const second = raw.playing === 1;
  const foe = strings([raw.foe], SIDES)[0] ?? strings(raw.route, SIDES)[second ? 1 : 0] ?? null;
  const stage = count(raw.stage, 999);
  const hearts = count(raw.hearts, HEARTS);
  const endless = raw.endless === true;
  // A bench player is checked the way a starter is: in the place of the starter in his position.
  const bench: PlayerSetup[] = [];
  for (const b of (Array.isArray(raw.bench) ? raw.bench : []).slice(0, BENCH)) {
    if (!isRecord(b)) return null;
    const at = team.players.findIndex((p) => p.role === b.role);
    if (at < 0) return null;
    const checked = repairTeam({ ...team, players: team.players.map((p, i) => (i === at ? b : p)) }, LocalTeam);
    if (checked.repaired) return null;
    bench.push(properName(checked.team.players[at]!));
  }
  const squad = [...team.players, ...bench];
  const numbers = new Set(squad.map((p) => String(p.shirtNumber)));
  if (numbers.size !== squad.length) return null;
  const plans = strings(raw.plans, PLAN_IDS) as PlanId[];
  // There was no limit to them once: the newest stay up, and the others are paid back.
  const rented = [...new Set(strings(raw.boards ?? raw.relics, BOARD_IDS))] as BoardId[];
  const down = rented.slice(0, Math.max(0, rented.length - SLOTS));
  const main = isRecord(raw.main) && MAIN_IDS.includes(raw.main.id as MainId) ? { id: raw.main.id as MainId, money: count(raw.main.money, TOP_CLAUSE), power: count(raw.main.power, TOP_CLAUSE) } : null;
  // Three of the plans have become core tactics: whoever had one on the table gets another.
  if (strings(raw.plans, [...PLAN_IDS, ...GONE]).length === 3) plans.push(...PLAN_IDS.filter((id) => !plans.includes(id)).slice(0, 3 - plans.length));
  const run: Run = {
    ...newRun(count(raw.seed, 0xffffffff)),
    draws: count(raw.draws, 1e6), phase, stage, hearts, team, bench, foe, elite: foe !== null && (raw.elite === true || second), endless, plans,
    plan: plans.includes(raw.plan as PlanId) ? (raw.plan as PlanId) : null,
    condition: Object.fromEntries(Object.entries(isRecord(raw.condition) ? raw.condition : {}).filter(([k]) => numbers.has(k)).map(([k, v]) => [k, count(v, 100)])),
    // Before there were coins: something to spend instead of the reward that was open.
    coins: (old ? COINS_FOR_OLD : count(raw.coins, 1e7)) + down.reduce((a, id) => a + boardPrice(id), 0),
    spins: count(raw.spins, SPINS),
    levels: Object.fromEntries(Object.entries(isRecord(raw.levels) ? raw.levels : {}).filter(([k]) => numbers.has(k)).map(([k, v]) => [k, readTraining(v)])),
    gear: Object.fromEntries(squad.map((p) => [String(p.shirtNumber), readOutfit(isRecord(raw.gear) ? raw.gear[p.shirtNumber] : undefined, isKeeper(p))] as const).filter(([, o]) => Object.keys(o).length > 0)),
    captain: numbers.has(String(raw.captain)) ? (raw.captain as number) : null,
    main, offers: main ? [] : (strings(raw.offers, MAIN_IDS) as MainId[]), boards: rented.slice(down.length),
    tactic: CORE_TACTICS.includes(raw.tactic as CoreTacticId) ? (raw.tactic as CoreTacticId) : 'oneTwo',
    met: strings(raw.met, SIDES),
    playing: phase === 'route' && (raw.playing === true || raw.playing === 0 || second),
    eliteWin: raw.eliteWin === true, walkedOut: raw.walkedOut === true, restocked: count(raw.restocked, 999),
    pay: isRecord(raw.pay) ? { goals: count(raw.pay.goals, 1e6), win: count(raw.pay.win, 1e4), cleanSheet: count(raw.pay.cleanSheet, 1e4), sponsor: count(raw.pay.sponsor, 1e4), interest: count(raw.pay.interest, 1e4), wager: typeof raw.pay.wager === 'number' && Number.isInteger(raw.pay.wager) ? raw.pay.wager : 0 } : null,
    log: readLog(raw.log),
  };
  if ((phase === 'route' && foe === null) || (phase === 'over') !== (hearts === 0)) return null;
  if (phase === 'won' ? stage !== STAGES.length : phase !== 'over' && !endless && stage >= STAGES.length) return null;
  // Before the captain came from the five, three cards were on offer here: now one of the five is chosen.
  // An old run between two matches gets a new opponent, and plans with him.
  // From before there were main sponsors: three of them come at once.
  const courted = (r: Run): Run => (r.main || r.playing || r.captain === null ? r : offerContract(r));
  if (old && phase === 'route') return courted(toRoute(drawOpponent({ ...run, playing: false })));
  if (phase === 'route' && plans.length !== 3) return null;
  if (phase === 'contract' && !main && run.offers.length !== SUITORS) return null;
  if (phase === 'route') return courted(run);
  if (phase !== 'shop' && phase !== 'contract') return run;
  if (old) return courted(openShop(run));
  const shelf = (Array.isArray(raw.shelf) ? raw.shelf : []).filter((w) => !(isRecord(w) && isRecord(w.offer) && OFF_SHELF.includes(w.offer.kind))).map((w): Ware | null => {
    const offer = isRecord(w) ? readOffer(w.offer) : null;
    return offer && isRecord(w) ? { offer, price: count(w.price, 1e4), sold: w.sold === true } : null;
  });
  if (shelf.includes(null) || (phase === 'shop' && shelf.length === 0)) return null;
  if (phase === 'contract') return { ...run, shelf: shelf as Ware[] };
  const open: Run = { ...run, shelf: shelf as Ware[] };
  // Stored in a shop that did not know yet who comes next.
  return courted(foe !== null && plans.length === 3 ? open : drawOpponent(open));
};
