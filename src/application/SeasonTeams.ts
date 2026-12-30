import type { AttributePresetId } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PlayerRole } from '../domain/models/Types';
import { tr } from '../i18n/Language';
import { player } from './DefaultRosters';

/**
 * Famous sides of one season or one tournament, as parodies: misspelled names, plain colours,
 * looks and ratings invented for the game. The same man may appear in several of them, with
 * different ratings: quick when he was young, cleverer later.
 */
export interface SeasonTeam {
  /** Club or country and the year: 'RML15'. */
  readonly id: string;
  /** The club or country it belongs to, for team colours. */
  readonly colour: string;
  /** Shown next to the name: '14-15'. */
  readonly season: string;
  readonly team: TeamSetup;
  /** Each player's country, in the order of the players. */
  readonly nations: readonly string[];
}

type Five = readonly [pac: number, sho: number, pas: number, dri: number, def: number];
type Keeper = readonly [ref: number, han: number, pos: number, pas: number];
/** Height in cm, skin, hair, hair colour. */
type Look = readonly [height: number, skin: number, hair: number, hairColor: number];

interface Card {
  readonly player: PlayerSetup;
  readonly nation: string;
}

/** The ratings below say who is good at what; the distance to 99 is drawn in by this much, so a season side can live with the clubs. */
const SPREAD = 0.6;

/** An outfield player: the five main ratings; the rest follow from them and from his style. */
const C = (ko: string, en: string, number: number, role: PlayerRole, preset: AttributePresetId, nation: string, five: Five, [h, skin, hair, hairColor]: Look, foot: 'left' | 'right' = 'right'): Card => {
  const [pac, sho, pas, dri, def] = five.map((v) => Math.round(99 - (99 - v) * SPREAD)) as unknown as Five;
  const mean = (...v: number[]): number => Math.round(v.reduce((a, b) => a + b, 0) / v.length);
  const edge = { pac, sho, pas, dri, def, sta: mean(pac, def, 92), agi: mean(pac, dri), cmp: mean(sho, pas, 92), ftc: mean(dri, pas), wkf: mean(sho, dri) - 8, rea: mean(def, pas, 92) };
  return { nation, player: player(tr(ko, en), tr(ko, en), number, role, preset, { height: h / 100, skin, hair, hairColor, foot, edge }) };
};

const K = (ko: string, en: string, number: number, nation: string, [ref, han, pos, pas]: Keeper, [h, skin, hair, hairColor]: Look): Card => ({
  nation,
  player: player(tr(ko, en), tr(ko, en), number, 'GK', 'goalkeeper', { height: h / 100, skin, hair, hairColor, edge: { ref, han, pos, pas } }),
});

/** The greatest, each in his best season: a step above everybody else. Nobody is a legend twice. */
export const LEGENDS: ReadonlySet<string> = new Set([
  'ITA06-1', 'ESP10-1', 'GER14-1', // keepers
  'MLD07-3', 'ITA06-5', 'RML15-4',
  'BSD15-10', 'BSD06-10', 'RML15-7', 'FRA98-10', 'MLD07-22', 'ESP10-6', 'ESP10-8',
  'BRA02-9', 'ASN04-14',
]);
/** What a legend has on top of his ratings, and where even he stops: the rest is for team colours and training. */
const LEGEND = { points: 4, max: 97 } as const;
const withLegend = (p: PlayerSetup): PlayerSetup => {
  if (!LEGENDS.has(p.origin ?? '')) return p;
  const attributes = { ...p.attributes } as Record<keyof PlayerSetup['attributes'], number>;
  for (const k of p.role === 'GK' ? (['ref', 'han', 'pos'] as const) : (['pac', 'sho', 'pas', 'dri', 'def'] as const)) attributes[k] = Math.min(LEGEND.max, attributes[k] + LEGEND.points);
  return { ...p, attributes };
};

const T = (id: string, season: string, ko: string, en: string, [primary, secondary, shorts, socks, keeper]: readonly [number, number, number, number, number], formationId: string, cards: readonly Card[]): SeasonTeam => ({
  id,
  colour: id.slice(0, 3),
  season,
  team: { name: tr(ko, en), abbreviation: id.slice(0, 3), kit: { primary, secondary, shorts, socks, goalkeeperPrimary: keeper, goalkeeperSecondary: 0x1c1d22 }, formationId, players: cards.map((c) => withLegend({ ...c.player, origin: `${id}-${c.player.shirtNumber}` })) },
  nations: cards.map((c) => c.nation),
});

const WHITE = 0xf4f3ec;
const BLACK = 0x1c1d22;

export const SeasonTeams: readonly SeasonTeam[] = [
  // Clubs
  T('RML02', '01-02', '레알 마들렌', 'Real Madeleine', [WHITE, 0x1c1d22, WHITE, WHITE, 0xe0b040], '2-1-1', [
    K('카씨야쓰', 'Casillass', 25, 'ESP', [95, 88, 86, 80], [185, 1, 0, 0]),
    C('이에롱', 'Hierrong', 4, 'FIX', 'defender', 'ESP', [80, 88, 92, 80, 94], [187, 1, 0, 0]),
    C('까를로쓰', 'Carloss', 3, 'ALA_L', 'speedster', 'BRA', [98, 94, 88, 88, 86], [168, 3, 1, 0], 'left'),
    C('지당', 'Zidanne', 5, 'ALA_R', 'playmaker', 'FRA', [84, 92, 98, 99, 76], [185, 1, 1, 0]),
    C('라울이', 'Raoul', 7, 'PIV', 'finisher', 'ESP', [89, 96, 92, 93, 66], [180, 1, 2, 0], 'left'),
  ]),
  T('RML15', '14-15', '레알 마들렌', 'Real Madeleine', [WHITE, 0x7a4fa0, WHITE, WHITE, 0x3fbf7f], '1-2-1', [
    K('카씨야쓰', 'Casillass', 1, 'ESP', [91, 89, 93, 84], [185, 1, 0, 0]),
    C('라모쓰', 'Ramoss', 4, 'FIX', 'defender', 'ESP', [90, 86, 88, 82, 97], [184, 1, 4, 0]),
    C('호날듀', 'Ronaldu', 7, 'ALA_L', 'finisher', 'POR', [96, 99, 89, 94, 62], [187, 1, 0, 0]),
    C('크로쓰', 'Kroosh', 8, 'ALA_R', 'playmaker', 'GER', [76, 90, 99, 90, 80], [183, 0, 0, 4]),
    C('벤제맙', 'Benzemah', 9, 'PIV', 'finisher', 'FRA', [87, 93, 92, 92, 60], [185, 1, 1, 0]),
  ]),
  T('BSD06', '05-06', 'FC 바르샐러드', 'FC Barcesalad', [0xa50044, 0xedbb00, 0x004d98, 0x004d98, 0xe8c547], '1-2-1', [
    K('발데쓰', 'Valdez', 1, 'ESP', [89, 86, 88, 90], [183, 1, 0, 0]),
    C('풀욜', 'Pooyol', 5, 'FIX', 'defender', 'ESP', [88, 62, 80, 74, 96], [178, 1, 3, 2]),
    C('호나우딩요', 'Ronaldingyo', 10, 'ALA_L', 'dribbler', 'BRA', [93, 94, 96, 99, 60], [181, 2, 3, 0]),
    C('데쿠쿠', 'Dekoo', 20, 'ALA_R', 'playmaker', 'POR', [82, 87, 94, 92, 78], [174, 1, 0, 0]),
    C('에투투', 'Etoto', 9, 'PIV', 'speedster', 'CMR', [97, 96, 82, 91, 58], [180, 4, 1, 0]),
  ]),
  T('BSD15', '14-15', 'FC 바르샐러드', 'FC Barcesalad', [0x8b1040, 0xedbb00, 0x1f3d8a, 0x1f3d8a, 0x7ad04a], '1-3', [
    K('테어쓰테겐', 'Ter Steggen', 1, 'GER', [91, 88, 88, 95], [187, 0, 0, 4]),
    C('마쓰체라농', 'Masceranong', 14, 'FIX', 'defender', 'ARG', [84, 64, 88, 80, 95], [174, 1, 1, 0]),
    C('네이마류', 'Neymaru', 11, 'ALA_L', 'dribbler', 'BRA', [96, 91, 90, 98, 48], [175, 2, 4, 1]),
    C('메쉬', 'Messh', 10, 'ALA_R', 'dribbler', 'ARG', [94, 98, 97, 99, 50], [170, 1, 2, 1], 'left'),
    C('쑤아레쓰', 'Suarezz', 9, 'PIV', 'finisher', 'URU', [88, 98, 89, 90, 62], [182, 1, 0, 0]),
  ]),
  T('MKU99', '98-99', '맨우유 유나이티뜨', 'Man Milk Unighted', [0xc8102e, WHITE, WHITE, BLACK, 0x3f8f5f], '2-2', [
    K('슈마이클', 'Schmichael', 1, 'DEN', [96, 92, 92, 78], [193, 0, 0, 4]),
    C('스탬프', 'Stamp', 6, 'FIX', 'defender', 'NED', [88, 58, 78, 72, 97], [191, 0, 1, 2]),
    C('긱쓰', 'Gigz', 11, 'ALA_L', 'dribbler', 'WAL', [96, 85, 88, 96, 62], [179, 0, 2, 0], 'left'),
    C('베컴퓨터', 'Beckomputer', 7, 'ALA_R', 'playmaker', 'ENG', [82, 92, 99, 86, 74], [183, 0, 2, 4]),
    C('콜라', 'Colla', 9, 'PIV', 'finisher', 'ENG', [94, 94, 80, 88, 56], [178, 3, 1, 0]),
  ]),
  T('LVP05', '04-05', '리버푸딩 FC', 'Liverpudding FC', [0xc8102e, 0xf4f3ec, 0xc8102e, 0xc8102e, 0xb8c0c8], '2-2', [
    K('두덱두덱', 'Dudekdudek', 1, 'POL', [92, 82, 85, 74], [187, 0, 0, 2]),
    C('캐러멜', 'Caramel', 23, 'FIX', 'defender', 'ENG', [78, 50, 76, 68, 94], [185, 0, 1, 2]),
    C('키웰빙', 'Kewellbeing', 7, 'ALA_L', 'dribbler', 'AUS', [90, 86, 84, 90, 54], [180, 0, 2, 4], 'left'),
    C('제라두', 'Gerardoo', 8, 'ALA_R', 'balanced', 'ENG', [90, 96, 96, 88, 88], [183, 0, 0, 2]),
    C('바로씨', 'Baroshh', 5, 'PIV', 'speedster', 'CZE', [92, 86, 74, 88, 48], [182, 0, 2, 1]),
  ]),
  T('ASN04', '03-04', '아쓰날 FC', 'Arsenul FC', [0xd8202a, WHITE, WHITE, 0xd8202a, 0x6ab04a], '1-2-1', [
    K('레몬', 'Lemonn', 1, 'GER', [91, 88, 90, 78], [190, 0, 0, 1]),
    C('캠핑벨', 'Campingbell', 23, 'FIX', 'defender', 'ENG', [90, 58, 76, 74, 95], [188, 4, 1, 0]),
    C('피레쓰', 'Piress', 7, 'ALA_L', 'playmaker', 'FRA', [89, 93, 92, 93, 60], [185, 0, 2, 0]),
    C('베르캠프', 'Bergcamp', 10, 'ALA_R', 'playmaker', 'NED', [80, 93, 97, 95, 50], [183, 0, 0, 4]),
    C('앙뤼', 'Henrie', 14, 'PIV', 'speedster', 'FRA', [99, 98, 90, 96, 54], [188, 4, 1, 0]),
  ]),
  T('MLD07', '06-07', 'AC 밀란두', 'AC Milandu', [0xb01828, BLACK, WHITE, BLACK, 0xe8c547], '1-2-1', [
    K('디다다', 'Didada', 1, 'BRA', [91, 86, 89, 74], [195, 3, 1, 0]),
    C('말디닝', 'Maldining', 3, 'FIX', 'defender', 'ITA', [82, 60, 88, 82, 99], [186, 1, 2, 0]),
    C('카카오', 'Kakaoh', 22, 'ALA_L', 'dribbler', 'BRA', [97, 95, 93, 97, 52], [186, 0, 0, 1]),
    C('피를로우', 'Pirlow', 21, 'ALA_R', 'playmaker', 'ITA', [72, 90, 99, 93, 74], [177, 1, 2, 1]),
    C('인자기야', 'Inzaghiya', 9, 'PIV', 'finisher', 'ITA', [84, 97, 68, 80, 40], [181, 1, 2, 0]),
  ]),
  T('ITM10', '09-10', '인터 밀라노리', 'Inter Milanoree', [0x1656a8, BLACK, BLACK, BLACK, 0xe07a30], '3-0-1', [
    K('세자루', 'Cesarou', 12, 'BRA', [95, 91, 92, 78], [185, 1, 0, 0]),
    C('루시우유', 'Luciomilk', 6, 'FIX', 'defender', 'BRA', [89, 70, 78, 80, 96], [188, 1, 1, 0]),
    C('에투투', 'Etoto', 9, 'ALA_L', 'balanced', 'CMR', [94, 92, 84, 88, 78], [180, 4, 1, 0]),
    C('스나이더', 'Sniperjder', 10, 'ALA_R', 'playmaker', 'NED', [82, 95, 98, 91, 62], [170, 0, 1, 2]),
    C('밀리또', 'Militto', 22, 'PIV', 'finisher', 'ARG', [87, 98, 84, 91, 52], [183, 1, 2, 0]),
  ]),
  T('BYN13', '12-13', '바이에른 뮌헹', 'Bayern Munheng', [0xd01c30, WHITE, 0xd01c30, 0xd01c30, 0x58b868], '1-3', [
    K('노이얼', 'Neuerl', 1, 'GER', [97, 93, 97, 95], [193, 0, 0, 4]),
    C('단떼', 'Dantte', 4, 'FIX', 'defender', 'BRA', [80, 58, 86, 74, 92], [188, 3, 3, 0]),
    C('리베뤼', 'Riberyy', 7, 'ALA_L', 'dribbler', 'FRA', [95, 87, 94, 98, 62], [170, 0, 1, 0]),
    C('로벵', 'Robbeng', 10, 'ALA_R', 'speedster', 'NED', [97, 95, 86, 96, 46], [180, 0, 1, 4], 'left'),
    C('만두키치', 'Mandukitch', 9, 'PIV', 'finisher', 'CRO', [84, 92, 80, 80, 74], [190, 0, 0, 1]),
  ]),
  T('JUV15', '14-15', '유벤투쓰리', 'Juventhree', [WHITE, BLACK, WHITE, BLACK, 0x5aa0d8], '2-1-1', [
    K('부포온', 'Buffoon', 1, 'ITA', [93, 93, 98, 82], [192, 1, 0, 0]),
    C('키엘리늬', 'Chielliny', 3, 'FIX', 'defender', 'ITA', [80, 52, 72, 66, 98], [187, 0, 1, 1], 'left'),
    C('포그밥', 'Pogbob', 6, 'ALA_L', 'balanced', 'FRA', [88, 91, 92, 93, 82], [191, 3, 4, 4]),
    C('피를로우', 'Pirlow', 21, 'ALA_R', 'playmaker', 'ITA', [62, 89, 99, 90, 66], [177, 1, 2, 1]),
    C('테베쓰', 'Tevezz', 10, 'PIV', 'finisher', 'ARG', [90, 95, 86, 92, 66], [173, 2, 2, 0]),
  ]),
  T('PSG23', '22-23', '파리 생제르망고', 'Paris Saint-Germango', [0x1c2f5c, 0xd8283a, 0x1c2f5c, 0x1c2f5c, 0x8ad8b0], '1-3', [
    K('돈나룸메', 'Donnaroommate', 99, 'ITA', [95, 89, 90, 78], [195, 0, 2, 1]),
    C('마르키뉴쓰', 'Marquinyos', 5, 'FIX', 'defender', 'BRA', [86, 56, 84, 80, 95], [183, 2, 0, 0]),
    C('네이마류', 'Neymaru', 10, 'ALA_L', 'playmaker', 'BRA', [87, 89, 95, 97, 44], [175, 2, 4, 1]),
    C('메쉬', 'Messh', 30, 'ALA_R', 'playmaker', 'ARG', [82, 93, 99, 97, 42], [170, 1, 2, 1], 'left'),
    C('음바뻬', 'Mbappeh', 7, 'PIV', 'speedster', 'FRA', [99, 97, 86, 96, 44], [178, 3, 1, 0]),
  ]),
  // Countries
  T('KOR02', '2002', '대한민쿡', 'South Koreah', [0xe0303a, WHITE, 0x1f3d8a, 0xe0303a, 0xe8c547], '1-2-1', [
    K('이운제', 'Lee Woonjay', 1, 'KOR', [92, 88, 89, 74], [182, 1, 0, 0]),
    C('홍명뽀', 'Hong Myungbbo', 20, 'FIX', 'defender', 'KOR', [80, 84, 92, 80, 94], [181, 1, 0, 0]),
    C('박지썽', 'Park Jissung', 21, 'ALA_L', 'balanced', 'KOR', [93, 86, 87, 88, 90], [175, 1, 0, 0]),
    C('유상촬', 'Yoo Sangchwal', 6, 'ALA_R', 'balanced', 'KOR', [86, 91, 86, 82, 88], [184, 1, 0, 0]),
    C('안정황', 'Ahn Jungwhang', 19, 'PIV', 'finisher', 'KOR', [88, 94, 84, 92, 50], [178, 0, 2, 0]),
  ]),
  T('KOR22', '2022', '대한민쿡', 'South Koreah', [0xe8404a, BLACK, 0xe8404a, 0xe8404a, 0x58b868], '1-2-1', [
    K('김승귤', 'Kim Seunggyul', 1, 'KOR', [89, 86, 87, 84], [187, 1, 0, 0]),
    C('김민쟤', 'Kim Minjyae', 4, 'FIX', 'defender', 'KOR', [93, 60, 84, 78, 97], [190, 1, 1, 0]),
    C('손흥밍', 'Son Heung-ming', 7, 'ALA_L', 'speedster', 'KOR', [95, 97, 87, 92, 48], [183, 1, 0, 0]),
    C('이강잉', 'Lee Kanging', 18, 'ALA_R', 'dribbler', 'KOR', [82, 87, 95, 95, 54], [173, 1, 4, 0], 'left'),
    C('조규쎵', 'Cho Guesseong', 9, 'PIV', 'finisher', 'KOR', [86, 90, 78, 80, 62], [189, 1, 2, 0]),
  ]),
  T('BRA02', '2002', '브라질주', 'Bravzil', [0xf2d13a, 0x2a8a4a, 0x2a5fb0, WHITE, 0x4a4f5a], '1-1-2', [
    K('마르쿠쓰', 'Marcooss', 1, 'BRA', [93, 89, 91, 74], [193, 0, 1, 0]),
    C('루시우유', 'Luciomilk', 3, 'FIX', 'defender', 'BRA', [92, 68, 76, 80, 94], [188, 1, 1, 0]),
    C('호나우딩요', 'Ronaldingyo', 11, 'ALA_L', 'dribbler', 'BRA', [95, 90, 93, 98, 52], [181, 2, 3, 0]),
    C('히바우둥', 'Rivaldoong', 10, 'ALA_R', 'playmaker', 'BRA', [85, 97, 94, 96, 48], [186, 2, 0, 0], 'left'),
    C('호나우둥', 'Ronaldoong', 9, 'PIV', 'finisher', 'BRA', [96, 99, 84, 97, 38], [183, 2, 1, 0]),
  ]),
  T('FRA98', '1998', '프랑쓰', 'Franz', [0x1f4fa8, WHITE, WHITE, 0xd8283a, 0xe8c547], '2-1-1', [
    K('바르테쯔', 'Barthezz', 16, 'FRA', [95, 86, 88, 82], [180, 0, 1, 0]),
    C('튀랑이', 'Thuramy', 15, 'FIX', 'defender', 'FRA', [92, 70, 84, 80, 97], [185, 4, 1, 0]),
    C('앙뤼', 'Henrie', 12, 'ALA_L', 'speedster', 'FRA', [98, 88, 82, 91, 50], [188, 4, 1, 0]),
    C('지당', 'Zidanne', 10, 'ALA_R', 'playmaker', 'FRA', [87, 91, 97, 99, 74], [185, 1, 1, 0]),
    C('트레제게임', 'Trezegame', 20, 'PIV', 'finisher', 'FRA', [86, 95, 74, 80, 42], [190, 1, 0, 0]),
  ]),
  T('ITA06', '2006', '이탈리앙', 'Italyang', [0x2a6fc8, WHITE, WHITE, 0x2a6fc8, 0xe8a030], '4-0', [
    K('부포온', 'Buffoon', 1, 'ITA', [99, 96, 98, 80], [192, 1, 2, 0]),
    C('칸나발로', 'Cannavallo', 5, 'FIX', 'defender', 'ITA', [89, 54, 78, 76, 99], [176, 1, 1, 0]),
    C('토띠', 'Tottie', 10, 'ALA_L', 'playmaker', 'ITA', [82, 95, 97, 94, 50], [180, 1, 2, 2]),
    C('피를로우', 'Pirlow', 21, 'ALA_R', 'playmaker', 'ITA', [74, 88, 98, 92, 76], [177, 1, 2, 1]),
    C('토니토니', 'Tonytony', 9, 'PIV', 'finisher', 'ITA', [80, 95, 74, 76, 48], [193, 1, 2, 1]),
  ]),
  T('ESP10', '2010', '스페인트', 'Spaint', [0xc8202a, 0xf2d13a, 0x24407a, 0x24407a, 0x7ad04a], '4-0', [
    K('카씨야쓰', 'Casillass', 1, 'ESP', [98, 93, 95, 82], [185, 1, 0, 0]),
    C('풀욜', 'Pooyol', 5, 'FIX', 'defender', 'ESP', [84, 66, 82, 74, 97], [178, 1, 3, 2]),
    C('이니에쓰타', 'Iniestaa', 6, 'ALA_L', 'dribbler', 'ESP', [87, 87, 97, 99, 66], [171, 0, 1, 1]),
    C('사비쓰', 'Xavis', 8, 'ALA_R', 'playmaker', 'ESP', [78, 84, 99, 94, 74], [170, 1, 0, 1]),
    C('비야호', 'Villaho', 7, 'PIV', 'finisher', 'ESP', [92, 97, 86, 91, 46], [175, 1, 0, 0]),
  ]),
  T('GER14', '2014', '독일빵', 'Germanbread', [WHITE, BLACK, BLACK, WHITE, 0x58b868], '1-2-1', [
    K('노이얼', 'Neuerl', 1, 'GER', [98, 94, 98, 97], [193, 0, 0, 4]),
    C('훔멜쓰', 'Hummelz', 5, 'FIX', 'defender', 'GER', [78, 68, 91, 80, 97], [191, 0, 2, 1]),
    C('외질러', 'Ozillar', 8, 'ALA_L', 'playmaker', 'GER', [85, 82, 97, 93, 48], [180, 1, 2, 0], 'left'),
    C('크로쓰', 'Kroosh', 18, 'ALA_R', 'playmaker', 'GER', [78, 92, 98, 91, 78], [183, 0, 0, 4]),
    C('뮐러리', 'Mullerry', 13, 'PIV', 'balanced', 'GER', [87, 94, 88, 84, 66], [186, 0, 2, 1]),
  ]),
  T('POR16', '2016', '포르투칼국수', 'Portugalnoodle', [0xa8182c, 0x2a8a4a, 0xa8182c, 0x2a6a40, 0x5aa0d8], '2-2', [
    K('파트리쇼', 'Patrishow', 1, 'POR', [94, 88, 90, 74], [190, 0, 0, 0]),
    C('페페로니', 'Peperoni', 3, 'FIX', 'defender', 'POR', [89, 58, 76, 70, 97], [187, 1, 1, 0]),
    C('호날듀', 'Ronaldu', 7, 'ALA_L', 'finisher', 'POR', [93, 98, 86, 92, 52], [187, 1, 0, 0]),
    C('콰레쓰마', 'Quaresmaa', 20, 'ALA_R', 'dribbler', 'POR', [91, 88, 90, 96, 44], [175, 2, 4, 0]),
    C('나니요', 'Naniyo', 17, 'PIV', 'speedster', 'POR', [92, 89, 84, 92, 50], [177, 3, 1, 0]),
  ]),
  T('ARG22', '2022', '아르헨티놔', 'Argentinoh', [0x8cc4ea, WHITE, WHITE, WHITE, 0x7ad04a], '1-2-1', [
    K('마르티네쓰', 'Martinezz', 23, 'ARG', [96, 88, 91, 80], [195, 0, 1, 2]),
    C('오타맨디', 'Otamandy', 19, 'FIX', 'defender', 'ARG', [80, 64, 82, 72, 94], [183, 1, 1, 0]),
    C('디마리오', 'Di Mario', 11, 'ALA_L', 'dribbler', 'ARG', [90, 91, 92, 95, 56], [180, 0, 0, 0], 'left'),
    C('맥알리쓰터', 'Mac Alistar', 20, 'ALA_R', 'balanced', 'ARG', [84, 88, 93, 89, 84], [176, 0, 0, 3]),
    C('메쉬', 'Messh', 10, 'PIV', 'playmaker', 'ARG', [85, 98, 99, 98, 46], [170, 1, 0, 1], 'left'),
  ]),
];
