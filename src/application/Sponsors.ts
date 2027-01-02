import type { AttributeValues } from '../domain/models/PlayerAttributes';
import { tr } from '../i18n/Language';
import type { StyleId } from './StyleJudge';

/**
 * Who pays for the team. One main sponsor signs after the captain is chosen, stays for the whole run
 * and renews after every boss; four small ones rent a board beside the pitch, and a fifth only comes
 * up when another is taken down. All of them are shops from round the corner, and made up.
 */

/** Boards that change how the team plays: each is a perk in the match. */
export type PlayBoardId = 'oneTwo' | 'tikiTaka' | 'comeback' | 'nonStop' | 'hyena' | 'launchPad' | 'lateHero' | 'soloist' | 'longShot' | 'daredevil';
/** Boards that make goals and wins pay more. */
export type CoinBoardId = 'pairs' | 'passbook' | 'goldenBall' | 'piggyBank' | 'sponsor' | 'showman';
/** Boards that raise ratings, or something round the team. */
export type StatBoardId = 'scarf' | 'gloves' | 'boots' | 'umbrella' | 'armband' | 'coin' | 'lunchbox' | 'underdog' | 'shinpads' | 'notebook';
export type BoardId = StatBoardId | PlayBoardId | CoinBoardId;
export type BoardKind = 'play' | 'money' | 'stat';

/** What is painted on the board. */
export interface Sign {
  readonly name: string;
  readonly bg: string;
  readonly fg: string;
}
export interface Board extends Sign {
  readonly text: string;
}

/** Boards there are room for. */
export const SLOTS = 4;

const INK = '#14161c';
const CHALK = '#f6f1e3';
const play = (name: string, text: string): Board => ({ name, text, bg: '#1f6f5c', fg: CHALK });
const money = (name: string, text: string): Board => ({ name, text, bg: '#f0c13c', fg: INK });
const stat = (name: string, text: string): Board => ({ name, text, bg: '#24407e', fg: CHALK });

export const Boards: Readonly<Record<BoardId, Board>> = {
  oneTwo: play(tr('핑퐁 탁구장', 'PING-PONG HALL'), tr('2대1 성공 → 3초간 속도·슛 ▲', 'One-two → 3 s of speed and shooting ▲')),
  tikiTaka: play(tr('한 땀 뜨개방', 'STITCH & KNIT'), tr('패스 4번 연속 → 5초간 패스·슛 ▲', '4 passes in a row → 5 s of passing and shooting ▲')),
  comeback: play(tr('역전 만화방', 'COMEBACK COMICS'), tr('지고 있으면 속도·슛 파워 ▲', 'While behind: speed and shot power ▲')),
  nonStop: play(tr('직통 버스', 'NO-STOP COACHES'), tr('논스톱 슛 정확도·파워 ▲', 'First-time shots: accuracy and power ▲')),
  hyena: play(tr('번쩍 고물상', 'QUICK SCRAPYARD'), tr('태클 성공 → 3초간 속도·패스 ▲', 'Win a tackle → 3 s of speed and passing ▲')),
  launchPad: play(tr('로켓 문구점', 'ROCKET STATIONERS'), tr('키퍼 선방 → 4초간 팀 전체 가속', 'A save → the whole team faster for 4 s')),
  lateHero: play(tr('심야 극장', 'MIDNIGHT CINEMA'), tr('마지막 40초·연장전에 안 지치고 슛 ▲', 'Last 40 s and extra time: no tiring, shooting ▲')),
  soloist: play(tr('혼자 노래방', 'SOLO KARAOKE'), tr('개인기 → 2.5초간 안 뺏기고 가속', 'A trick → 2.5 s faster and hard to tackle')),
  longShot: play(tr('천리안 안경', 'FAR-SIGHT OPTICS'), tr('9m 밖 슛 정확도·파워 ▲', 'Shots from beyond 9 m: accuracy and power ▲')),
  daredevil: play(tr('불맛 떡볶이', 'TOO HOT RICE CAKES'), tr('모든 슛 ▲, 대신 공을 잘 뺏김', 'Every shot ▲, but you lose the ball more')),
  pairs: money(tr('단짝 사진관', 'TWO FRIENDS PHOTO'), tr('2대1 골 ×2 → ×3', 'One-two goals ×2 → ×3')),
  passbook: money(tr('차곡 금고', 'STACK SAVINGS'), tr('골 정산: 패스당 10 → 25', 'Goals: 10 → 25 per pass')),
  goldenBall: money(tr('금방울 금은방', 'GOLDEN BELL GOLD'), tr('모든 골 코인 ×1.3', 'Every goal pays ×1.3')),
  piggyBank: money(tr('꿀꿀 전당포', 'OINK PAWNSHOP'), tr('경기마다 이자 15% (최대 200)', '15% interest a match (200 at most)')),
  sponsor: money(tr('만세 상회', 'HURRAH STORES'), tr('이길 때마다 +150', '+150 for every win')),
  showman: money(tr('반짝이 의상실', 'GLITTER TAILOR'), tr('논스톱·개인기·공중전 골 +0.5배', 'First-time, trick and aerial goals +0.5')),
  scarf: stat(tr('이웃 신문', 'NEIGHBOUR NEWS'), tr('팀컬러 인원을 한 명 더 쳐 줌', 'Team colours count one more player')),
  gloves: stat(tr('왕손 고무장갑', 'BIG HAND GLOVES'), tr('골키퍼 능력치 +11', 'Your keeper +11')),
  boots: stat(tr('날쌘 신발', 'SWIFT SHOES'), tr('전원 PAC +9', 'Everybody: PAC +9')),
  umbrella: stat(tr('장마 우산', 'MONSOON UMBRELLAS'), tr('비 오는 경기에서 전원 +9', 'In the rain, everybody +9')),
  armband: stat(tr('대장 이발소', "CAPTAIN'S BARBER"), tr('주장 능력치 +11', 'Your captain +11')),
  coin: stat(tr('네잎 복권방', 'FOUR-LEAF LOTTO'), tr('상점마다 새 물건 1번 무료', 'One free restock in every shop')),
  lunchbox: stat(tr('할매 국밥', "GRANNY'S SOUP"), tr('전원 STA +14, REA +6', 'Everybody: STA +14, REA +6')),
  underdog: stat(tr('막차 분식', 'LAST BUS SNACKS'), tr('♥ 하나 남으면 전원 +10', 'Last ♥: everybody +10')),
  shinpads: stat(tr('강철 철물점', 'IRON HARDWARE'), tr('전원 DEF +9', 'Everybody: DEF +9')),
  notebook: stat(tr('우등 서점', 'TOP MARKS BOOKS'), tr('전원 PAS +6, FTC +6', 'Everybody: PAS +6, FTC +6')),
};
export const BOARD_IDS = Object.keys(Boards) as BoardId[];
export const PLAY_BOARDS: readonly PlayBoardId[] = ['oneTwo', 'tikiTaka', 'comeback', 'nonStop', 'hyena', 'launchPad', 'lateHero', 'soloist', 'longShot', 'daredevil'];
export const COIN_BOARDS: readonly CoinBoardId[] = ['pairs', 'passbook', 'goldenBall', 'piggyBank', 'sponsor', 'showman'];
export const boardKind = (id: BoardId): BoardKind => ((PLAY_BOARDS as readonly string[]).includes(id) ? 'play' : (COIN_BOARDS as readonly string[]).includes(id) ? 'money' : 'stat');

// ---------------------------------------------------------------------------
// The main sponsor
// ---------------------------------------------------------------------------

export type MainId = 'chicken' | 'courier' | 'builder' | 'agency' | 'telecom' | 'owl';
/** What a renewal can raise: what it pays, or what it does for the team. */
export type Clause = 'money' | 'power';
/** How often each clause has been raised: 0 when it is signed, `TOP_CLAUSE` at most. */
export interface Contract {
  readonly id: MainId;
  readonly money: number;
  readonly power: number;
}
export const TOP_CLAUSE = 3;

/** What a main sponsor gives, clause by clause, at each step. */
interface Terms {
  /** Coins for every goal. */
  readonly perGoal?: readonly number[];
  /** Coins for every pass before a goal. */
  readonly perPass?: readonly number[];
  /** Coins for a win without conceding. */
  readonly cleanSheet?: readonly number[];
  /** Added to what these goals are multiplied by. */
  readonly styles?: readonly StyleId[];
  readonly plus?: readonly number[];
  /** Points on these ratings, for everybody (a keeper has his own). */
  readonly ratings?: ReadonlyArray<keyof AttributeValues>;
  readonly keeper?: boolean;
  readonly captain?: boolean;
  readonly points?: readonly number[];
  /** Share of a match's tiring that is spared. */
  readonly spared?: readonly number[];
  /** Share of what tired legs cost that is spared. */
  readonly awake?: readonly number[];
}
export interface Main extends Sign {
  readonly terms: Terms;
  readonly says: Readonly<Record<Clause, (step: number) => string>>;
}

const per = (v: number): string => `${Math.round(v * 100)}%`;
const GOAL = [30, 55, 80, 110];
const SPARED = [0.1, 0.2, 0.3, 0.4];
const COUNTER = [0.5, 1, 1.5, 2];
const PACE = [4, 8, 12, 16];
const SHEET = [120, 220, 320, 420];
const WALL = [4, 8, 12, 16];
const SHOW = [0.5, 0.9, 1.3, 1.7];
const LEADER = [5, 10, 15, 20];
const PASS = [6, 12, 18, 24];
const TOUCH = [4, 8, 12, 16];
const DRAMA = [0.5, 1, 1.5, 2];
const AWAKE = [0.35, 0.65, 0.85, 1];

export const Mains: Readonly<Record<MainId, Main>> = {
  chicken: {
    name: tr('한판 치킨', 'HANPAN CHICKEN'), bg: '#c8372d', fg: CHALK, terms: { perGoal: GOAL, spared: SPARED },
    says: { money: (n) => tr(`골마다 +${GOAL[n]}코인`, `+${GOAL[n]} coins a goal`), power: (n) => tr(`체력 소모 -${per(SPARED[n]!)}`, `Tires ${per(SPARED[n]!)} less`) },
  },
  courier: {
    name: tr('번개 퀵', 'BOLT COURIER'), bg: '#ff8a3c', fg: INK, terms: { styles: ['counter'], plus: COUNTER, ratings: ['pac'], points: PACE },
    says: { money: (n) => tr(`역습 골 +${COUNTER[n]}배`, `Counter goals +${COUNTER[n]}`), power: (n) => tr(`전원 PAC +${PACE[n]}`, `Everybody: PAC +${PACE[n]}`) },
  },
  builder: {
    name: tr('철벽 건설', 'IRONWALL BUILDERS'), bg: '#4a5560', fg: CHALK, terms: { cleanSheet: SHEET, ratings: ['def'], keeper: true, points: WALL },
    says: { money: (n) => tr(`무실점 승리 +${SHEET[n]}코인`, `Clean sheet wins +${SHEET[n]} coins`), power: (n) => tr(`전원 DEF·키퍼 +${WALL[n]}`, `Everybody: DEF, keeper +${WALL[n]}`) },
  },
  agency: {
    name: tr('별빛 기획', 'STARLIGHT AGENCY'), bg: '#5a2f86', fg: '#ffe08a', terms: { styles: ['nonStop', 'trick', 'aerial'], plus: SHOW, captain: true, points: LEADER },
    says: { money: (n) => tr(`논스톱·개인기·공중전 골 +${SHOW[n]}배`, `First-time, trick, aerial goals +${SHOW[n]}`), power: (n) => tr(`주장 +${LEADER[n]}`, `Captain +${LEADER[n]}`) },
  },
  telecom: {
    name: tr('한마음 통신', 'ONE MIND TELECOM'), bg: '#1877a8', fg: CHALK, terms: { perPass: PASS, ratings: ['pas', 'ftc'], points: TOUCH },
    says: { money: (n) => tr(`골 정산: 패스당 +${PASS[n]}`, `Goals: +${PASS[n]} per pass`), power: (n) => tr(`전원 PAS·FTC +${TOUCH[n]}`, `Everybody: PAS, FTC +${TOUCH[n]}`) },
  },
  owl: {
    name: tr('올빼미 마트', 'OWL MART'), bg: '#1d2340', fg: '#ffb04a', terms: { styles: ['chase', 'late'], plus: DRAMA, awake: AWAKE },
    says: { money: (n) => tr(`추격골·극장골 +${DRAMA[n]}배`, `Chasing and late goals +${DRAMA[n]}`), power: (n) => tr(`지쳐도 능력치 ${per(AWAKE[n]!)} 덜 떨어짐`, `Tired legs cost ${per(AWAKE[n]!)} less`) },
  },
};
export const MAIN_IDS = Object.keys(Mains) as MainId[];

/** What the contract gives now, each at its step. */
export const moneyOf = (c: Contract | null): { readonly perGoal: number; readonly perPass: number; readonly cleanSheet: number; readonly styles: readonly StyleId[]; readonly plus: number } => {
  const t = c ? Mains[c.id].terms : {};
  const n = c?.money ?? 0;
  return { perGoal: t.perGoal?.[n] ?? 0, perPass: t.perPass?.[n] ?? 0, cleanSheet: t.cleanSheet?.[n] ?? 0, styles: t.styles ?? [], plus: t.plus?.[n] ?? 0 };
};
export const powerOf = (c: Contract | null): { readonly ratings: ReadonlyArray<keyof AttributeValues>; readonly keeper: boolean; readonly captain: boolean; readonly points: number; readonly spared: number; readonly awake: number } => {
  const t = c ? Mains[c.id].terms : {};
  const n = c?.power ?? 0;
  return { ratings: t.ratings ?? [], keeper: t.keeper === true, captain: t.captain === true, points: t.points?.[n] ?? 0, spared: t.spared?.[n] ?? 0, awake: t.awake?.[n] ?? 0 };
};
/** Clauses that can still be raised. */
export const openClauses = (c: Contract): Clause[] => (['money', 'power'] as const).filter((k) => c[k] < TOP_CLAUSE);
