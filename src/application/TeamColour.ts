import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { tr } from '../i18n/Language';
import { cardOf } from './PlayerPool';

type Key = keyof AttributeValues;

interface Colour {
  readonly name: string;
  /** What the players of this club or country get better at together. */
  readonly keys: readonly [Key, Key, Key];
}

/** Players without a card: your own people. Together they are a team too. */
export const OWN = 'OWN';

const CLUBS: Readonly<Record<string, Colour>> = {
  MKU: { name: tr('맨우유', 'Man Milk'), keys: ['sho', 'sta', 'cmp'] },
  RML: { name: tr('레알 마들렌', 'Real Madeleine'), keys: ['sho', 'cmp', 'pac'] },
  MCT: { name: tr('맨체스타 씨티', 'Manchesta City'), keys: ['pas', 'ftc', 'rea'] },
  LVP: { name: tr('리버푸딩', 'Liverpudding'), keys: ['pac', 'sta', 'def'] },
  ASN: { name: tr('아쓰날', 'Arsenul'), keys: ['pas', 'agi', 'pac'] },
  THS: { name: tr('토뜨놈', 'Tottenom'), keys: ['pac', 'sho', 'wkf'] },
  CHS: { name: tr('첼시리얼', 'Chelcereal'), keys: ['def', 'cmp', 'sta'] },
  BSD: { name: tr('바르샐러드', 'Barcesalad'), keys: ['pas', 'dri', 'ftc'] },
  MLD: { name: tr('AC 밀란두', 'AC Milandu'), keys: ['def', 'pas', 'cmp'] },
  ITM: { name: tr('인터 밀라노리', 'Inter Milanoree'), keys: ['def', 'rea', 'sho'] },
  BYN: { name: tr('바이에른 뮌헹', 'Bayern Munheng'), keys: ['sho', 'pac', 'rea'] },
  JUV: { name: tr('유벤투쓰리', 'Juventhree'), keys: ['def', 'cmp', 'rea'] },
  PSG: { name: tr('파리 생제르망고', 'Paris Saint-Germango'), keys: ['pac', 'dri', 'agi'] },
  DNG: { name: tr('동네 친구', 'Neighbours'), keys: ['sta', 'rea', 'cmp'] },
  [OWN]: { name: tr('우리끼리', 'Our own'), keys: ['sta', 'rea', 'cmp'] },
};

const NATIONS: Readonly<Record<string, Colour>> = {
  KOR: { name: tr('대한민쿡', 'South Koreah'), keys: ['sta', 'pac', 'rea'] },
  BRA: { name: tr('브라질주', 'Bravzil'), keys: ['dri', 'agi', 'sho'] },
  ARG: { name: tr('아르헨티놔', 'Argentinoh'), keys: ['dri', 'cmp', 'pas'] },
  FRA: { name: tr('프랑쓰', 'Franz'), keys: ['pac', 'def', 'dri'] },
  GER: { name: tr('독일빵', 'Germanbread'), keys: ['pas', 'rea', 'sta'] },
  ITA: { name: tr('이탈리앙', 'Italyang'), keys: ['def', 'cmp', 'rea'] },
  ESP: { name: tr('스페인트', 'Spaint'), keys: ['pas', 'ftc', 'cmp'] },
  POR: { name: tr('포르투칼국수', 'Portugalnoodle'), keys: ['sho', 'agi', 'dri'] },
  ENG: { name: tr('잉글랜두', 'Englandoo'), keys: ['sho', 'sta', 'pas'] },
  NED: { name: tr('네덜란두', 'Netherlandoo'), keys: ['ftc', 'pas', 'pac'] },
  BEL: { name: tr('벨기예', 'Belgiyeah'), keys: ['pas', 'dri', 'ftc'] },
};

/** Points on each of the colour's three ratings, by how many of the five share it. */
export const COLOUR_BONUS: Readonly<Record<number, number>> = { 2: 2, 3: 4, 4: 7, 5: 10 };
/** All five from the very same side (one season of one club, or a ready-made team): this much more on the main ratings. */
export const COMPLETE_BONUS = 3;
const MAIN: readonly Key[] = ['pac', 'sho', 'pas', 'dri', 'def'];
const KEEPER: readonly Key[] = ['ref', 'han', 'pos'];

export interface ActiveColour {
  readonly id: string;
  readonly kind: 'club' | 'nation' | 'complete';
  readonly name: string;
  readonly count: number;
  readonly bonus: number;
  readonly keys: readonly Key[];
  /** Places in the squad of those who share it, and who get better. */
  readonly members: readonly number[];
}

/** The colours a five plays under, the strongest first. `extra`: every club and country with two or more counts for this many more. */
export const teamColours = (players: readonly PlayerSetup[], extra = 0): ActiveColour[] => {
  const clubs = new Map<string, number[]>();
  const nations = new Map<string, number[]>();
  const sides = new Map<string, number[]>();
  const add = (m: Map<string, number[]>, key: string | null, i: number): void => {
    if (key !== null) m.set(key, [...(m.get(key) ?? []), i]);
  };
  players.forEach((p, i) => {
    const card = cardOf(p);
    add(clubs, card ? card.colour : OWN, i);
    add(nations, card?.nation ?? null, i);
    add(sides, card ? card.from : OWN, i);
  });
  const out: ActiveColour[] = [];
  const list = (from: Map<string, number[]>, kind: 'club' | 'nation', known: Readonly<Record<string, Colour>>): void => {
    for (const [id, members] of from) {
      const colour = known[id];
      const bonus = members.length < 2 ? 0 : COLOUR_BONUS[Math.min(5, members.length + extra)]!;
      if (colour && bonus > 0) out.push({ id, kind, name: colour.name, count: members.length, bonus, keys: colour.keys, members });
    }
  };
  list(clubs, 'club', CLUBS);
  list(nations, 'nation', NATIONS);
  for (const [id, members] of sides) {
    if (members.length === players.length && players.length === 5) out.push({ id, kind: 'complete', name: tr('완전체', 'Complete side'), count: members.length, bonus: COMPLETE_BONUS, keys: MAIN, members });
  }
  return out.sort((a, b) => b.bonus - a.bonus || b.count - a.count);
};

/** The team as it takes the pitch: ratings with the colours' bonuses. The squad itself is not changed. */
export const withColours = (team: TeamSetup, extra = 0): TeamSetup => {
  const active = teamColours(team.players, extra);
  if (active.length === 0) return team;
  return {
    ...team,
    players: team.players.map((p, i) => {
      const attributes = { ...p.attributes } as Record<Key, number>;
      for (const c of active) {
        if (!c.members.includes(i)) continue;
        for (const k of p.role === 'GK' ? KEEPER : c.keys) attributes[k] = Math.min(99, attributes[k] + c.bonus);
      }
      return { ...p, attributes };
    }),
  };
};
