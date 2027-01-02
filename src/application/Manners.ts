import { tr } from '../i18n/Language';
import { PLAIN, type Manner, type RunFormId, type ShotFormId } from '../domain/models/Manner';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { cardOf } from './PlayerPool';

/**
 * Who runs and shoots how. Drawn after the picture football lovers have of the men our players are a
 * joke on (short steps or long ones, upright or bent forward, a whipped shot or a curled one). It is an
 * impression for the eye, not a measurement of anybody.
 */
const RUNS: Readonly<Partial<Record<RunFormId, readonly string[]>>> = {
  quick: [
    tr('메쉬', 'Messh'), tr('이니에쓰타', 'Iniestaa'), tr('사비쓰', 'Xavis'), tr('아자흐', 'Azzar'), tr('모드리취', 'Modrich'), tr('테베쓰', 'Tevezz'), tr('이강잉', 'Lee Kanging'),
    tr('포돈', 'Fodon'), tr('네이마류', 'Neymaru'), tr('리베뤼', 'Riberyy'), tr('알바레쓰', 'Alvarezz'), tr('비야호', 'Villaho'), tr('디마리오', 'Di Mario'), tr('호나우딩요', 'Ronaldingyo'),
  ],
  tall: [
    tr('호날듀', 'Ronaldu'), tr('지당', 'Zidanne'), tr('베르캠프', 'Bergcamp'), tr('크로쓰', 'Kroosh'), tr('피를로우', 'Pirlow'), tr('해리 케잉', 'Harry Kaine'), tr('훔멜쓰', 'Hummelz'),
    tr('루벤 디아쓰', 'Ruben Diazz'), tr('살리바바', 'Salibaba'), tr('말디닝', 'Maldining'), tr('외질러', 'Ozillar'), tr('베컴퓨터', 'Beckomputer'), tr('홍명뽀', 'Hong Myungbbo'), tr('하베르쯔', 'Haverts'),
  ],
  glide: [
    tr('앙뤼', 'Henrie'), tr('카카오', 'Kakaoh'), tr('포그밥', 'Pogbob'), tr('베르통헨', 'Vertonghan'), tr('튀랑이', 'Thuramy'), tr('코나토', 'Konato'), tr('김민쟤', 'Kim Minjyae'), tr('각포', 'Gakpoo'),
    tr('피레쓰', 'Piress'), tr('히바우둥', 'Rivaldoong'), tr('긱쓰', 'Gigz'), tr('루시우유', 'Luciomilk'), tr('더브루이너', 'De Bruiner'),
  ],
  power: [
    tr('호나우둥', 'Ronaldoong'), tr('루니이', 'Roonie'), tr('드록빠', 'Drogbah'), tr('쑤아레쓰', 'Suarezz'), tr('스탬프', 'Stamp'), tr('까를로쓰', 'Carloss'), tr('풀욜', 'Pooyol'), tr('비디찌', 'Vidicci'),
    tr('존 테뤼', 'John Terrie'), tr('제라두', 'Gerardoo'), tr('칸나발로', 'Cannavallo'), tr('마쓰체라농', 'Masceranong'), tr('라모쓰', 'Ramoss'), tr('만두키치', 'Mandukitch'), tr('람파드', 'Lampadd'),
  ],
  sprint: [
    tr('음바뻬', 'Mbappeh'), tr('손흥밍', 'Son Heung-ming'), tr('베일리', 'Baley'), tr('쌀라', 'Salla'), tr('에투투', 'Etoto'), tr('로벵', 'Robbeng'), tr('나니요', 'Naniyo'), tr('캠핑벨', 'Campingbell'),
    tr('사카카', 'Sakaka'), tr('박지썽', 'Park Jissung'),
  ],
};

const SHOTS: Readonly<Partial<Record<ShotFormId, readonly string[]>>> = {
  snap: [
    tr('메쉬', 'Messh'), tr('호나우둥', 'Ronaldoong'), tr('쑤아레쓰', 'Suarezz'), tr('아자흐', 'Azzar'), tr('뮐러리', 'Mullerry'), tr('인자기야', 'Inzaghiya'), tr('비야호', 'Villaho'), tr('테베쓰', 'Tevezz'),
    tr('음바뻬', 'Mbappeh'), tr('알바레쓰', 'Alvarezz'), tr('라울이', 'Raoul'), tr('쌀라', 'Salla'), tr('안정황', 'Ahn Jungwhang'),
  ],
  curl: [
    tr('로벵', 'Robbeng'), tr('손흥밍', 'Son Heung-ming'), tr('앙뤼', 'Henrie'), tr('베컴퓨터', 'Beckomputer'), tr('네이마류', 'Neymaru'), tr('카카오', 'Kakaoh'), tr('지당', 'Zidanne'), tr('호나우딩요', 'Ronaldingyo'),
    tr('이강잉', 'Lee Kanging'), tr('디마리오', 'Di Mario'), tr('모드리취', 'Modrich'), tr('외질러', 'Ozillar'), tr('콰레쓰마', 'Quaresmaa'), tr('크로쓰', 'Kroosh'), tr('이니에쓰타', 'Iniestaa'), tr('사비쓰', 'Xavis'),
  ],
  punch: [tr('호날듀', 'Ronaldu'), tr('베일리', 'Baley'), tr('피를로우', 'Pirlow'), tr('포그밥', 'Pogbob')],
  hammer: [
    tr('까를로쓰', 'Carloss'), tr('스나이더', 'Sniperjder'), tr('제라두', 'Gerardoo'), tr('람파드', 'Lampadd'), tr('드록빠', 'Drogbah'), tr('루니이', 'Roonie'), tr('스콜쓰', 'Scholls'), tr('히바우둥', 'Rivaldoong'),
    tr('더브루이너', 'De Bruiner'),
  ],
};

/** Everybody else, by what kind of player he is. */
const BY_STYLE: Readonly<Partial<Record<NonNullable<PlayerSetup['playStyle']>, Manner>>> = {
  speedster: { run: 'sprint', shot: 'drive' },
  dribbler: { run: 'quick', shot: 'curl' },
  playmaker: { run: 'tall', shot: 'curl' },
};

const index = <T extends string>(lists: Readonly<Partial<Record<T, readonly string[]>>>): ReadonlyMap<string, T> =>
  new Map((Object.entries(lists) as Array<[T, readonly string[]]>).flatMap(([form, names]) => names.map((name): [string, T] => [name, form])));
const runs = index(RUNS);
const shots = index(SHOTS);

/** The names in the lists above, for the tests: every one of them has to be somebody's. */
export const NAMED: readonly string[] = [...new Set([...runs.keys(), ...shots.keys()])];

/** How this player runs and shoots. He keeps it through every season and team; a renamed man goes by his style. */
export const mannerOf = (p: PlayerSetup): Manner => {
  if (p.role === 'GK') return PLAIN;
  const usual = BY_STYLE[p.playStyle ?? 'custom'] ?? PLAIN;
  const name = cardOf(p)?.player.name;
  return name === undefined ? usual : { run: runs.get(name) ?? usual.run, shot: shots.get(name) ?? usual.shot };
};
