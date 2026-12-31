import { tr } from '../i18n/Language';

/** The hundred names people from the neighbourhood have, Korean and English. Chosen by the game's owner. */
const NAMES: ReadonlyArray<readonly [ko: string, en: string]> = [
  ['지훈', 'Jihoon'], ['동현', 'Donghyun'], ['현우', 'Hyunwoo'], ['성민', 'Sungmin'], ['민준', 'Minjun'], ['준호', 'Junho'], ['민수', 'Minsu'], ['준영', 'Junyoung'], ['준혁', 'Junhyuk'], ['민재', 'Minjae'],
  ['도현', 'Dohyun'], ['현준', 'Hyunjun'], ['승현', 'Seunghyun'], ['진우', 'Jinwoo'], ['우진', 'Woojin'], ['건우', 'Gunwoo'], ['정훈', 'Junghoon'], ['상현', 'Sanghyun'], ['민석', 'Minseok'], ['승민', 'Seungmin'],
  ['성훈', 'Sunghoon'], ['정우', 'Jungwoo'], ['태현', 'Taehyun'], ['영준', 'Youngjun'], ['재현', 'Jaehyun'], ['재훈', 'Jaehoon'], ['경민', 'Kyungmin'], ['용준', 'Yongjun'], ['기훈', 'Kihoon'], ['형준', 'Hyungjun'],
  ['대현', 'Daehyun'], ['상훈', 'Sanghoon'], ['진호', 'Jinho'], ['성호', 'Sungho'], ['수현', 'Suhyun'], ['동욱', 'Dongwook'], ['현석', 'Hyunseok'], ['민규', 'Mingyu'], ['지환', 'Jihwan'], ['영진', 'Youngjin'],
  ['종현', 'Jonghyun'], ['재원', 'Jaewon'], ['동민', 'Dongmin'], ['규민', 'Gyumin'], ['성현', 'Sunghyun'], ['승우', 'Seungwoo'], ['지민', 'Jimin'], ['원준', 'Wonjun'], ['태훈', 'Taehoon'], ['시현', 'Sihyun'],
  ['한결', 'Hangyeol'], ['수빈', 'Subin'], ['예준', 'Yejun'], ['준서', 'Junseo'], ['윤호', 'Yunho'], ['태영', 'Taeyoung'], ['준성', 'Junsung'], ['혜성', 'Hyesung'], ['경호', 'Kyungho'], ['기현', 'Kihyun'],
  ['동규', 'Donggyu'], ['승준', 'Seungjun'], ['민우', 'Minwoo'], ['재민', 'Jaemin'], ['하준', 'Hajun'], ['서준', 'Seojun'], ['지섭', 'Jisub'], ['현수', 'Hyunsoo'], ['태민', 'Taemin'], ['성우', 'Sungwoo'],
  ['찬우', 'Chanwoo'], ['진혁', 'Jinhyuk'], ['영민', 'Youngmin'], ['유진', 'Yujin'], ['지성', 'Jisung'], ['연우', 'Yeonwoo'], ['다훈', 'Dahoon'], ['상우', 'Sangwoo'], ['민호', 'Minho'], ['시우', 'Siwoo'],
  ['세훈', 'Sehoon'], ['광현', 'Kwanghyun'], ['경원', 'Kyungwon'], ['태윤', 'Taeyoon'], ['성준', 'Sungjun'], ['인혁', 'Inhyuk'], ['주원', 'Juwon'], ['희준', 'Heejun'], ['병훈', 'Byunghoon'], ['정민', 'Jungmin'],
  ['현진', 'Hyunjin'], ['재영', 'Jaeyoung'], ['우성', 'Woosung'], ['찬혁', 'Chanhyuk'], ['도윤', 'Doyoon'], ['주형', 'Juhyung'], ['승원', 'Seungwon'], ['윤성', 'Yunsung'], ['해성', 'Haesung'], ['호준', 'Hojun'],
];

export const LOCAL_NAMES: readonly string[] = NAMES.map(([ko, en]) => tr(ko, en));

const known = new Map(NAMES.flatMap(([ko, en]) => [[ko, tr(ko, en)], [en, tr(ko, en)]] as const));

/** A local name as it is written in the language of the game, whichever it was stored in. */
export const localNameNow = (name: string): string => known.get(name) ?? name;
