import { DIFFICULTY_ORDER, type DifficultyId } from '../config/DifficultyConfig';
import type { Weather } from '../config/WeatherConfig';
import { SeededRandom } from '../domain/math/SeededRandom';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { kitsClash, repairTeam, signPlayer } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { TeamCatalogue } from './ClubRosters';
import { changeStrip } from './Career';
import { LocalTeam } from './LocalTeam';
import { cardOf, PlayerPool, samePerson, type PoolPlayer } from './PlayerPool';
import { SeasonTeams } from './SeasonTeams';
import { teamColours, withColours } from './TeamColour';

/**
 * A run: one team, three hearts, seven opponents, each harder than the last. A win brings a
 * choice of rewards (players, relics, training) to build the team with; a defeat costs a heart;
 * without hearts the run is over and the next one starts from nothing, with other cards.
 * Everything random comes from the run's seed, so reopening the game never changes an offer.
 */

type Key = keyof AttributeValues;
export type RelicId = 'scarf' | 'gloves' | 'boots' | 'umbrella' | 'armband' | 'coin' | 'lunchbox' | 'underdog' | 'shinpads' | 'notebook';

export const Relics: Readonly<Record<RelicId, { readonly name: string; readonly text: string }>> = {
  scarf: { name: tr('서포터 머플러', 'Supporter scarf'), text: tr('켜진 팀컬러가 한 명 더 있는 것처럼 계산됩니다.', 'Every active team colour counts one more player.') },
  gloves: { name: tr('황금 장갑', 'Golden gloves'), text: tr('골키퍼의 REF, HAN, POS +8', 'Your keeper: REF, HAN, POS +8') },
  boots: { name: tr('번개 축구화', 'Lightning boots'), text: tr('전원 PAC +6', 'Everybody: PAC +6') },
  umbrella: { name: tr('노란 장화', 'Yellow wellies'), text: tr('비 오는 경기에서 전원 주요 능력치 +6', 'In the rain, everybody: main ratings +6') },
  armband: { name: tr('주장 완장', "Captain's armband"), text: tr('주장의 주요 능력치 +8', 'Your captain: main ratings +8') },
  coin: { name: tr('행운의 동전', 'Lucky coin'), text: tr('보상 다시 뽑기 +3회', 'Three more rerolls') },
  lunchbox: { name: tr('엄마 도시락', "Mum's lunchbox"), text: tr('전원 STA +10, REA +4', 'Everybody: STA +10, REA +4') },
  underdog: { name: tr('언더독 정신', 'Underdog spirit'), text: tr('하트가 하나 남으면 전원 주요 능력치 +7', 'With one heart left, everybody: main ratings +7') },
  shinpads: { name: tr('강철 정강이받이', 'Iron shin pads'), text: tr('전원 DEF +6', 'Everybody: DEF +6') },
  notebook: { name: tr('전술 노트', 'Tactics notebook'), text: tr('전원 PAS +4, FTC +4', 'Everybody: PAS +4, FTC +4') },
};
const RELIC_IDS = Object.keys(Relics) as RelicId[];

export type Tier = 'bronze' | 'silver' | 'gold';

export type Offer =
  | { readonly kind: 'card'; readonly origin: string }
  | { readonly kind: 'relic'; readonly id: RelicId }
  | { readonly kind: 'training' }
  | { readonly kind: 'heart' };

export type RunPhase = 'captain' | 'route' | 'reward' | 'over' | 'won';

export interface Run {
  readonly version: 1;
  readonly seed: number;
  /** How many times something has been drawn: the next draw differs from the last. */
  readonly draws: number;
  readonly phase: RunPhase;
  /** Opponents beaten. */
  readonly stage: number;
  readonly hearts: number;
  readonly rerolls: number;
  readonly team: TeamSetup;
  /** Shirt number of the first player chosen. */
  readonly captain: number | null;
  readonly relics: readonly RelicId[];
  readonly offers: readonly Offer[];
  /** The two opponents to choose from; the second is the harder one. */
  readonly route: readonly string[];
  /** Everybody met so far. */
  readonly met: readonly string[];
  /** Kicked off against route[playing] and not finished. */
  readonly playing: number | null;
  /** The last win was against the harder opponent: better rewards. */
  readonly eliteWin: boolean;
  /** The last defeat came from walking out. */
  readonly walkedOut: boolean;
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
const BOSS_BONUS = 4;
const TRAINING = 3;

const mainKeys = (p: PlayerSetup): readonly Key[] => (p.role === 'GK' ? KEEPER : MAIN);

/** One number for how good a card is at his own job. */
export const cardRating = (p: PlayerSetup): number => {
  const a = p.attributes;
  const v =
    p.role === 'GK' ? (a.ref + a.han + a.pos) / 3
    : p.role === 'FIX' ? a.def * 0.55 + a.pac * 0.15 + a.pas * 0.2 + a.dri * 0.1
    : p.role === 'PIV' ? a.sho * 0.45 + a.pac * 0.2 + a.dri * 0.2 + a.pas * 0.15
    : a.dri * 0.3 + a.pas * 0.3 + a.pac * 0.2 + a.sho * 0.2;
  return Math.round(v);
};

const tiers = new Map<string, Tier>();
for (const role of ['GK', 'FIX', 'ALA', 'PIV']) {
  // Within a position: the best quarter is gold, the next two fifths silver.
  const cards = PlayerPool.filter((c) => c.player.role.startsWith(role)).sort((a, b) => cardRating(b.player) - cardRating(a.player));
  cards.forEach((c, i) => tiers.set(c.player.origin!, i < cards.length * 0.25 ? 'gold' : i < cards.length * 0.65 ? 'silver' : 'bronze'));
}
export const tierOf = (origin: string): Tier => tiers.get(origin) ?? 'bronze';
export const cardByOrigin = (origin: string): PoolPlayer => PlayerPool.find((c) => c.player.origin === origin)!;

/** Every side that can be met: the clubs and the season teams. */
export const sideOf = (id: string): { readonly team: TeamSetup; readonly season: string | null } => {
  const s = SeasonTeams.find((t) => t.id === id);
  return s ? { team: s.team, season: s.season } : { team: TeamCatalogue.find((t) => t.abbreviation === id)!, season: null };
};
const SIDES: readonly string[] = [...TeamCatalogue.map((t) => t.abbreviation), ...SeasonTeams.map((t) => t.id)];

const rngOf = (run: Pick<Run, 'seed' | 'draws'>): SeededRandom => new SeededRandom((run.seed ^ Math.imul(run.draws + 1, 0x9e3779b1)) >>> 0);
const pickOne = <T>(rng: SeededRandom, from: readonly T[]): T => from[Math.floor(rng.next() * from.length)]!;

/** Draws different cards nobody in the squad already is, by tier. `linked`: the first one shares a club or a country with the squad. */
const drawCards = (rng: SeededRandom, team: TeamSetup, chances: Readonly<Record<Tier, number>>, count: number, linked: boolean, outfield = false): Offer[] => {
  const out: PoolPlayer[] = [];
  const squad = team.players.map(cardOf);
  const clubs = new Set(squad.map((c) => c?.colour).filter((x) => x && x !== LocalTeam.abbreviation));
  const nations = new Set(squad.map((c) => c?.nation).filter(Boolean));
  for (let i = 0; i < count; i++) {
    const free = PlayerPool.filter((c) => !(outfield && c.player.role === 'GK') && !team.players.some((p) => samePerson(p, c.player)) && !out.some((o) => samePerson(o.player, c.player)));
    const roll = rng.next();
    const tier: Tier = roll < chances.gold ? 'gold' : roll < chances.gold + chances.silver ? 'silver' : 'bronze';
    const ofTier = free.filter((c) => tierOf(c.player.origin!) === tier);
    const friends = linked && i === 0 ? ofTier.filter((c) => (c.colour && clubs.has(c.colour)) || (c.nation && nations.has(c.nation))) : [];
    out.push(pickOne(rng, friends.length > 0 ? friends : ofTier));
  }
  return out.map((c) => ({ kind: 'card', origin: c.player.origin! }));
};

export const newRun = (seed: number): Run => {
  const base: Run = {
    version: 1, seed: seed >>> 0, draws: 0, phase: 'captain', stage: 0, hearts: HEARTS, rerolls: 1, team: LocalTeam, captain: null,
    relics: [], offers: [], route: [], met: [], playing: null, eliteWin: false, walkedOut: false,
  };
  return { ...base, draws: 1, offers: drawCards(rngOf(base), LocalTeam, { gold: 0.15, silver: 0.85, bronze: 0 }, 3, false, true) };
};

/** Two opponents nobody has met this run. The second is a level harder and pays better. */
const drawRoute = (run: Run): Run => {
  const rng = rngOf(run);
  const fresh = SIDES.filter((id) => !run.met.includes(id));
  const first = pickOne(rng, fresh);
  const second = pickOne(rng, fresh.filter((id) => id.slice(0, 3) !== first.slice(0, 3)));
  return { ...run, draws: run.draws + 1, phase: 'route', offers: [], route: [first, second] };
};

const join = (run: Run, origin: string, index: number): { team: TeamSetup; shirt: number } => {
  const newcomer = signPlayer(run.team.players, index, cardByOrigin(origin).player);
  return { team: { ...run.team, players: run.team.players.map((p, i) => (i === index ? newcomer : p)) }, shirt: newcomer.shirtNumber };
};

/** The first pick: he leads the team, in his own position. */
export const chooseCaptain = (run: Run, offer: number): Run => {
  const chosen = run.offers[offer];
  if (run.phase !== 'captain' || chosen?.kind !== 'card') return run;
  const role = cardByOrigin(chosen.origin).player.role;
  const { team, shirt } = join(run, chosen.origin, run.team.players.findIndex((p) => p.role === role));
  return drawRoute({ ...run, team, captain: shirt });
};

export interface Opponent {
  readonly id: string;
  readonly team: TeamSetup;
  readonly season: string | null;
  readonly difficulty: DifficultyId;
  readonly boss: boolean;
  readonly elite: boolean;
  readonly session: 'day' | 'night';
  readonly weather: Weather;
}

export const opponentAt = (run: Run, index: number): Opponent => {
  const id = run.route[index]!;
  const { team, season } = sideOf(id);
  const stage = STAGES[run.stage]!;
  // Behind the last opponent there is nothing left to win.
  const elite = index === 1 && run.stage < STAGES.length - 1;
  const level = Math.min(DIFFICULTY_ORDER.length - 1, DIFFICULTY_ORDER.indexOf(stage.difficulty) + (elite ? 1 : 0));
  const rng = new SeededRandom((run.seed ^ Math.imul(run.draws * 2 + index + 1, 0x85ebca6b)) >>> 0);
  return {
    id, season, elite, boss: stage.boss, difficulty: DIFFICULTY_ORDER[level]!,
    team: kitsClash(team, run.team) ? changeStrip(team, run.team) : team,
    session: rng.next() < 0.5 ? 'day' : 'night',
    weather: rng.next() < 0.3 ? 'rain' : 'clear',
  };
};

const raise = (team: TeamSetup, by: (p: PlayerSetup) => Readonly<Partial<Record<Key, number>>>): TeamSetup => ({
  ...team,
  players: team.players.map((p) => {
    const attributes = { ...p.attributes } as Record<Key, number>;
    for (const [k, v] of Object.entries(by(p))) attributes[k as Key] = Math.min(99, attributes[k as Key] + v);
    return { ...p, attributes };
  }),
});
const all = (keys: readonly Key[], v: number): Partial<Record<Key, number>> => Object.fromEntries(keys.map((k) => [k, v]));

export const colourExtra = (run: Run): number => (run.relics.includes('scarf') ? 1 : 0);

/** Your team as it takes the pitch: with its colours and relics. */
export const runTeam = (run: Run, weather: Weather): TeamSetup => {
  let team = withColours(run.team, colourExtra(run));
  const has = (id: RelicId): boolean => run.relics.includes(id);
  if (has('gloves')) team = raise(team, (p) => (p.role === 'GK' ? all(KEEPER, 8) : {}));
  if (has('boots')) team = raise(team, () => ({ pac: 6 }));
  if (has('umbrella') && weather === 'rain') team = raise(team, (p) => all(mainKeys(p), 6));
  if (has('armband')) team = raise(team, (p) => (p.shirtNumber === run.captain ? all(mainKeys(p), 8) : {}));
  if (has('lunchbox')) team = raise(team, () => ({ sta: 10, rea: 4 }));
  if (has('underdog') && run.hearts === 1) team = raise(team, (p) => all(mainKeys(p), 7));
  if (has('shinpads')) team = raise(team, () => ({ def: 6 }));
  if (has('notebook')) team = raise(team, () => ({ pas: 4, ftc: 4 }));
  return team;
};

export const opponentTeam = (o: Opponent): TeamSetup => {
  const team = withColours(o.team);
  return o.boss ? raise(team, (p) => all(mainKeys(p), BOSS_BONUS)) : team;
};

export const kickOff = (run: Run, index: number): Run => (run.phase === 'route' && run.route[index] ? { ...run, playing: index, walkedOut: false } : run);

const drawOffers = (run: Run, boss: boolean): Run => {
  const elite = run.eliteWin;
  const rng = rngOf(run);
  const luck = run.stage / STAGES.length;
  const chances = boss ? { gold: 0.6, silver: 0.4, bronze: 0 } : elite ? { gold: 0.35 + 0.2 * luck, silver: 0.55 - 0.1 * luck, bronze: 0.1 } : { gold: 0.1 + 0.2 * luck, silver: 0.5, bronze: 0.4 - 0.2 * luck };
  const relics = RELIC_IDS.filter((id) => !run.relics.includes(id));
  const other: Offer[] = [{ kind: 'training' }];
  if (run.hearts < HEARTS) other.push({ kind: 'heart' });
  const relic = relics.length > 0 && (boss || rng.next() < (elite ? 0.75 : 0.45));
  const third: Offer = relic ? { kind: 'relic', id: pickOne(rng, relics) } : pickOne(rng, other);
  return { ...run, draws: run.draws + 1, phase: 'reward', offers: [...drawCards(rng, run.team, chances, 2, true), third] };
};

/** The final whistle. A win: rewards. A draw: other opponents, nothing lost. A defeat: a heart. */
export const finishMatch = (run: Run, goalsFor: number, goalsAgainst: number): Run => {
  if (run.playing === null) return run;
  const played = run.playing;
  const done: Run = { ...run, playing: null, met: [...run.met, run.route[played]!] };
  if (goalsFor < goalsAgainst) {
    const hearts = run.hearts - 1;
    return hearts <= 0 ? { ...done, hearts: 0, phase: 'over', route: [], offers: [] } : drawRoute({ ...done, hearts });
  }
  if (goalsFor === goalsAgainst) return drawRoute(done);
  const stage = run.stage + 1;
  if (stage >= STAGES.length) return { ...done, stage, phase: 'won', route: [], offers: [] };
  const { boss } = STAGES[run.stage]!;
  return drawOffers({ ...done, stage, route: [], eliteWin: played === 1, hearts: boss ? Math.min(HEARTS, run.hearts + 1) : run.hearts }, boss);
};

/** A match left before the end is lost. */
export const settle = (run: Run): Run => (run.playing === null ? run : { ...finishMatch(run, 0, 1), walkedOut: true });

/** Take one of the offers. A card needs the place he takes (a keeper only a keeper's, and nobody else's). Null: nothing. */
export const takeReward = (run: Run, offer: number | null, place?: number): Run => {
  if (run.phase !== 'reward') return run;
  if (offer === null) return drawRoute(run);
  const o = run.offers[offer];
  if (!o) return run;
  if (o.kind === 'heart') return drawRoute({ ...run, hearts: Math.min(HEARTS, run.hearts + 1) });
  if (o.kind === 'training') return drawRoute({ ...run, team: raise(run.team, (p) => all(mainKeys(p), TRAINING)) });
  if (o.kind === 'relic') return drawRoute({ ...run, relics: [...run.relics, o.id], rerolls: run.rerolls + (o.id === 'coin' ? 3 : 0) });
  if (place === undefined || !placesFor(run, o.origin).includes(place)) return run;
  const leaving = run.team.players[place]!.shirtNumber;
  const { team, shirt } = join(run, o.origin, place);
  return drawRoute({ ...run, team, captain: leaving === run.captain ? shirt : run.captain });
};

/** Whose place a card can take: a keeper the keeper's, everybody else any outfield place. */
export const placesFor = (run: Run, origin: string): number[] => {
  const keeper = cardByOrigin(origin).player.role === 'GK';
  return run.team.players.map((_, i) => i).filter((i) => (run.team.players[i]!.role === 'GK') === keeper);
};

/** Other offers instead of these, of the same quality. */
export const reroll = (run: Run): Run => {
  if (run.phase !== 'reward' || run.rerolls <= 0) return run;
  const { boss } = STAGES[run.stage - 1]!;
  return { ...drawOffers(run, boss), rerolls: run.rerolls - 1 };
};

/** What the team colours would be with this card in that place. */
export const coloursWith = (run: Run, origin: string, place: number): ReturnType<typeof teamColours> => teamColours(join(run, origin, place).team.players, colourExtra(run));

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

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);

export const readRecord = (raw: unknown): RunRecord => (isRecord(raw) ? { runs: count(raw.runs, 1e6), cleared: count(raw.cleared, 1e6), best: count(raw.best, STAGES.length) } : NO_RECORD);

const readOffer = (raw: unknown): Offer | null => {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'training' || raw.kind === 'heart') return { kind: raw.kind };
  if (raw.kind === 'relic' && RELIC_IDS.includes(raw.id as RelicId)) return { kind: 'relic', id: raw.id as RelicId };
  if (raw.kind === 'card' && PlayerPool.some((c) => c.player.origin === raw.origin)) return { kind: 'card', origin: raw.origin as string };
  return null;
};

/** Reads a stored run. Anything that does not add up means there is none. */
export const readRun = (raw: unknown): Run | null => {
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.team)) return null;
  const phase = raw.phase as RunPhase;
  if (!['captain', 'route', 'reward', 'over', 'won'].includes(phase)) return null;
  const { team, repaired } = repairTeam(raw.team, LocalTeam);
  if (repaired) return null;
  const strings = (v: unknown, known: readonly string[]): string[] => (Array.isArray(v) ? v.filter((x): x is string => known.includes(x as string)) : []);
  const offers = (Array.isArray(raw.offers) ? raw.offers : []).map(readOffer);
  const route = strings(raw.route, SIDES);
  const stage = count(raw.stage, STAGES.length);
  if (offers.includes(null) || (phase === 'route' && route.length !== 2) || ((phase === 'captain' || phase === 'reward') && offers.length !== 3)) return null;
  if ((phase === 'won') !== (stage === STAGES.length) || (phase === 'reward' && stage === 0)) return null;
  const hearts = count(raw.hearts, HEARTS);
  if ((phase === 'over') !== (hearts === 0)) return null;
  return {
    version: 1, seed: count(raw.seed, 0xffffffff), draws: count(raw.draws, 1e6), phase, stage, hearts, rerolls: count(raw.rerolls, 99), team,
    captain: team.players.some((p) => p.shirtNumber === raw.captain) ? (raw.captain as number) : null,
    relics: [...new Set(strings(raw.relics, RELIC_IDS))] as RelicId[],
    offers: offers as Offer[], route, met: strings(raw.met, SIDES),
    playing: phase === 'route' && (raw.playing === 0 || raw.playing === 1) ? raw.playing : null,
    eliteWin: raw.eliteWin === true,
    walkedOut: raw.walkedOut === true,
  };
};
