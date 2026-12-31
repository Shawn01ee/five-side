import { isDifficultyId, type DifficultyId } from '../config/DifficultyConfig';
import { tr } from '../i18n/Language';
import { PLAY_KEYS, noPlay, type PlayCounts } from './PlayTally';

/** One finished match as the profile remembers it. */
export interface MatchRecord {
  /** When it ended (ms since 1970). */
  readonly at: number;
  readonly opponent: string;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly difficulty: DifficultyId;
  readonly career: boolean;
  /** Part of a rogue run. */
  readonly run: boolean;
  /** What you did yourself: only the player under your control counts. */
  readonly play: Readonly<PlayCounts>;
}

export interface Profile {
  readonly version: 1;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  /** Every match added up. */
  readonly total: Readonly<PlayCounts>;
  /** The latest matches, newest first. */
  readonly recent: readonly MatchRecord[];
}

/** Matches kept one by one; older ones live on in the totals. */
export const KEPT_MATCHES = 20;
/** The matches "recent form" looks at. */
export const FORM_MATCHES = 5;

export const emptyProfile = (): Profile => ({ version: 1, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, total: noPlay(), recent: [] });

const add = (a: Readonly<PlayCounts>, b: Readonly<PlayCounts>): PlayCounts => {
  const sum = noPlay();
  for (const k of PLAY_KEYS) sum[k] = a[k] + b[k];
  return sum;
};

export const addMatch = (p: Profile, m: MatchRecord): Profile => ({
  version: 1,
  won: p.won + (m.goalsFor > m.goalsAgainst ? 1 : 0),
  drawn: p.drawn + (m.goalsFor === m.goalsAgainst ? 1 : 0),
  lost: p.lost + (m.goalsFor < m.goalsAgainst ? 1 : 0),
  goalsFor: p.goalsFor + m.goalsFor,
  goalsAgainst: p.goalsAgainst + m.goalsAgainst,
  total: add(p.total, m.play),
  recent: [m, ...p.recent].slice(0, KEPT_MATCHES),
});

export const matchesPlayed = (p: Profile): number => p.won + p.drawn + p.lost;
export const formPlay = (p: Profile): PlayCounts => p.recent.slice(0, FORM_MATCHES).reduce((sum, m) => add(sum, m.play), noPlay());

// ---------------------------------------------------------------------------
// The six sides of the chart
// ---------------------------------------------------------------------------

export type AxisId = 'finish' | 'aim' | 'create' | 'pass' | 'keep' | 'tackle';

interface Axis {
  readonly id: AxisId;
  readonly label: string;
  /** What the percentage counts. */
  readonly meaning: string;
  readonly hits: (c: Readonly<PlayCounts>) => number;
  readonly tries: (c: Readonly<PlayCounts>) => number;
  /** The CPU's average share at semi-pro: 224 matches among the eight clubs. This is 50 points. */
  readonly average: number;
  /** How far from the average 0 and 100 points lie. */
  readonly span: number;
  /** Average tries mixed in, so that one lucky shot is not 100 points. */
  readonly prior: number;
  /** Below this many tries there is too little to judge. */
  readonly enough: number;
  readonly tip: string;
}

export const AXES: readonly Axis[] = [
  {
    id: 'finish', label: tr('골 결정력', 'Finishing'), meaning: tr('슛이 골이 된 비율', 'Shots that became goals'),
    hits: (c) => c.goals, tries: (c) => c.shots, average: 0.31, span: 0.31, prior: 8, enough: 8,
    tip: tr('골대에 더 가까이, 정면에서 차 보세요. 골라인 옆에서 차는 각 없는 슛은 거의 들어가지 않습니다.', 'Get closer and in front of goal. Shots from beside the goal line almost never go in.'),
  },
  {
    id: 'aim', label: tr('슛 정확도', 'Accuracy'), meaning: tr('슛이 골대 안으로 향한 비율', 'Shots on target'),
    hits: (c) => c.onTarget, tries: (c) => c.shots, average: 0.43, span: 0.43, prior: 8, enough: 8,
    tip: tr('수비가 붙기 전에 차 보세요. 압박을 받으면 슛이 더 많이 빗나갑니다.', 'Shoot before a defender closes in. Pressure makes shots stray.'),
  },
  {
    id: 'create', label: tr('찬스 만들기', 'Creating'), meaning: tr('패스가 동료의 슛으로 이어진 비율', 'Passes a teammate shot from'),
    hits: (c) => c.chances, tries: (c) => c.passes, average: 0.065, span: 0.065, prior: 40, enough: 25,
    tip: tr('직접 차기 전에 골대 앞 동료를 한 번 더 보세요. 받은 선수가 바로 슛하면 찬스로 셉니다.', 'Look for a teammate in front of goal before shooting. It counts when the receiver shoots.'),
  },
  {
    id: 'pass', label: tr('패스', 'Passing'), meaning: tr('패스 성공률', 'Passes completed'),
    hits: (c) => c.passesCompleted, tries: (c) => c.passes, average: 0.58, span: 0.3, prior: 20, enough: 25,
    tip: tr('길목에 수비가 서 있으면 다른 동료를 찾거나 로빙 패스로 넘겨 보세요.', 'If a defender stands in the lane, find someone else or lift the ball over.'),
  },
  {
    id: 'keep', label: tr('볼 지키기', 'Retention'), meaning: tr('태클에 뺏기지 않고 패스나 슛으로 끝낸 비율', 'Spells on the ball not lost to a tackle'),
    hits: (c) => c.passes + c.shots, tries: (c) => c.passes + c.shots + c.losses, average: 0.94, span: 0.08, prior: 40, enough: 25,
    tip: tr('수비가 붙으면 컨트롤 드리블로 공을 가리거나 한 박자 먼저 패스하세요.', 'When a defender closes in, shield the ball with close control or pass a beat earlier.'),
  },
  {
    id: 'tackle', label: tr('태클', 'Tackling'), meaning: tr('태클 성공률', 'Tackles won'),
    hits: (c) => c.tackles, tries: (c) => c.tackleTries, average: 0.22, span: 0.22, prior: 12, enough: 10,
    tip: tr('뒤에서 하는 태클은 잘 실패합니다. 앞을 막고 기다렸다가 태클하세요.', 'Tackles from behind usually fail. Get in front and wait for the moment.'),
  },
];

export interface AxisScore {
  readonly axis: Axis;
  /** 0–100; 50 is the CPU's average. */
  readonly score: number;
  /** The plain share, or null without a single try. */
  readonly share: number | null;
  readonly tries: number;
  readonly enough: boolean;
}

export const scoresOf = (c: Readonly<PlayCounts>): AxisScore[] =>
  AXES.map((axis) => {
    const tries = axis.tries(c);
    const hits = axis.hits(c);
    const settled = (hits + axis.average * axis.prior) / (tries + axis.prior);
    const score = Math.round(Math.min(100, Math.max(0, 50 + (50 * (settled - axis.average)) / axis.span)));
    return { axis, score, share: tries > 0 ? hits / tries : null, tries, enough: tries >= axis.enough };
  });

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

export interface Insight {
  readonly kind: 'good' | 'work' | 'rise' | 'fall' | 'note';
  readonly title: string;
  readonly text: string;
}

const percent = (v: number): string => `${Math.round(v * 100)}%`;
/** A strength or weakness has to stand this far from the CPU's average. */
const CLEAR = 6;
const TREND = 8;

/** What the numbers say, and only what there is enough play behind. */
export const analyse = (p: Profile): Insight[] => {
  const out: Insight[] = [];
  const all = scoresOf(p.total).filter((s) => s.enough);
  const compare = (s: AxisScore): string => tr(`${s.axis.meaning} ${percent(s.share!)} (CPU 평균 ${percent(s.axis.average)}).`, `${s.axis.meaning}: ${percent(s.share!)} (CPU average ${percent(s.axis.average)}).`);
  const ranked = [...all].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  if (best && best.score >= 50 + CLEAR) out.push({ kind: 'good', title: tr(`강점 · ${best.axis.label}`, `Strength · ${best.axis.label}`), text: compare(best) });
  if (worst && worst.score <= 50 - CLEAR) out.push({ kind: 'work', title: tr(`보완할 점 · ${worst.axis.label}`, `To work on · ${worst.axis.label}`), text: `${compare(worst)} ${worst.axis.tip}` });

  // Recent form against the matches before it, never against a total that contains it.
  const earlier = p.recent.slice(FORM_MATCHES).reduce((sum, m) => add(sum, m.play), noPlay());
  const before = scoresOf(earlier);
  const moves = scoresOf(formPlay(p))
    .map((now, i) => ({ now, was: before[i]!, by: now.score - before[i]!.score }))
    .filter((m) => m.now.enough && m.was.enough && Math.abs(m.by) >= TREND)
    .sort((a, b) => Math.abs(b.by) - Math.abs(a.by));
  const move = moves[0];
  if (move) {
    out.push({
      kind: move.by > 0 ? 'rise' : 'fall',
      title: move.by > 0 ? tr(`오르는 중 · ${move.now.axis.label}`, `Rising · ${move.now.axis.label}`) : tr(`내려가는 중 · ${move.now.axis.label}`, `Falling · ${move.now.axis.label}`),
      text: tr(`${move.now.axis.meaning}: 그 전 ${percent(move.was.share!)} → 최근 ${FORM_MATCHES}경기 ${percent(move.now.share!)}.`, `${move.now.axis.meaning}: ${percent(move.was.share!)} before, ${percent(move.now.share!)} in the last ${FORM_MATCHES} matches.`),
    });
  }
  const unjudged = AXES.filter((a) => !all.some((s) => s.axis === a)).map((a) => a.label).join(', ');
  if (unjudged) {
    out.push({ kind: 'note', title: tr('기록이 더 필요합니다', 'More play needed'), text: tr(`아직 횟수가 적어 판단하지 않은 항목: ${unjudged}.`, `Too few attempts to judge: ${unjudged}.`) });
  } else if (out.length === 0) {
    out.push({ kind: 'note', title: tr('고른 플레이', 'All-round'), text: tr('어느 쪽도 CPU 평균에서 크게 벗어나지 않습니다.', 'Nothing stands far from the CPU average.') });
  }
  if (p.recent.some((m) => m.difficulty === 'beginner' || m.difficulty === 'amateur')) {
    out.push({ kind: 'note', title: tr('난이도 참고', 'About difficulty'), text: tr('입문과 아마추어는 패스와 슛을 도와주므로 점수가 높게 나올 수 있습니다.', 'Beginner and Amateur help your passes and shots, so scores can run high.') });
  }
  return out;
};

// ---------------------------------------------------------------------------
// Reading what was stored
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : 0);
const readPlay = (raw: unknown): PlayCounts => {
  const out = noPlay();
  if (isRecord(raw)) for (const k of PLAY_KEYS) out[k] = count(raw[k]);
  // A part is never larger than its whole, whatever was stored.
  out.onTarget = Math.min(out.onTarget, out.shots);
  out.goals = Math.min(out.goals, out.onTarget);
  out.passesCompleted = Math.min(out.passesCompleted, out.passes);
  out.chances = Math.min(out.chances, out.passesCompleted);
  out.tackles = Math.min(out.tackles, out.tackleTries);
  return out;
};

export const readProfile = (raw: unknown): Profile => {
  if (!isRecord(raw) || raw.version !== 1) return emptyProfile();
  const recent = (Array.isArray(raw.recent) ? raw.recent : []).filter(isRecord).slice(0, KEPT_MATCHES).map(
    (m): MatchRecord => ({
      at: typeof m.at === 'number' && Number.isFinite(m.at) && m.at > 0 && m.at < 8e15 ? m.at : 0,
      opponent: typeof m.opponent === 'string' ? m.opponent.slice(0, 24) : '?',
      goalsFor: count(m.goalsFor),
      goalsAgainst: count(m.goalsAgainst),
      difficulty: isDifficultyId(m.difficulty) ? m.difficulty : 'semiPro',
      career: m.career === true,
      run: m.run === true,
      play: readPlay(m.play),
    }),
  );
  return {
    version: 1,
    won: count(raw.won),
    drawn: count(raw.drawn),
    lost: count(raw.lost),
    goalsFor: count(raw.goalsFor),
    goalsAgainst: count(raw.goalsAgainst),
    total: readPlay(raw.total),
    recent,
  };
};
