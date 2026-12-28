import { FORM_MATCHES, analyse, emptyProfile, formPlay, matchesPlayed, scoresOf, type Profile } from '../application/Profile';
import { Difficulty } from '../config/DifficultyConfig';
import { getLanguage, tr } from '../i18n/Language';
import { el } from './dom';
import { radarChart } from './RadarChart';
import { Screen, btn, header } from './Screens';

export interface ProfileContext {
  readonly load: () => Profile;
  readonly save: (profile: Profile) => boolean;
  readonly onBack: () => void;
}

const MARKS = { good: '▲', work: '▼', rise: '↗', fall: '↘', note: '·' } as const;

/** Your record and how you play: the six-sided chart, what it says in words, the numbers behind it. */
export class ProfileScreen extends Screen {
  private readonly body = el('div', 's-body');
  private eraseArmed = false;

  constructor(parent: HTMLElement, private readonly ctx: ProfileContext) {
    super(parent, 'fe pr-screen');
    this.root.append(el('div', 'fe-shade'), header('PROFILE', ctx.onBack), this.body);
  }

  override open(): void {
    super.open();
    this.root.scrollTop = 0;
    this.eraseArmed = false;
    this.render();
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    this.ctx.onBack();
    return true;
  }

  private render(): void {
    const p = this.ctx.load();
    const played = matchesPlayed(p);
    if (played === 0) {
      const empty = el('section', 'pr-empty panel');
      empty.append(el('h2', '', tr('아직 기록이 없습니다', 'No matches yet')), el('p', '', tr('퀵 매치나 커리어 경기를 끝까지 하면 여기에 기록과 경기력 그래프가 생깁니다. 내가 직접 조작한 선수의 플레이만 셉니다.', 'Finish a quick match or a career match and your record and chart appear here. Only the player you control counts.')));
      this.body.replaceChildren(empty);
      return;
    }

    const record = el('div', 'pr-tiles');
    const tile = (label: string, value: string): void => {
      const t = el('div', 'panel');
      t.append(el('span', '', label), el('b', '', value));
      record.append(t);
    };
    const each = (goals: number): string => (goals / played).toFixed(1);
    tile(tr('전적', 'Record'), tr(`${p.won}승 ${p.drawn}무 ${p.lost}패`, `${p.won}W ${p.drawn}D ${p.lost}L`));
    tile(tr('승률', 'Win rate'), `${Math.round((p.won / played) * 100)}%`);
    tile(tr('경기당 득점', 'Avg scored'), each(p.goalsFor));
    tile(tr('경기당 실점', 'Avg conceded'), each(p.goalsAgainst));

    const all = scoresOf(p.total);
    // With no older matches the recent shape would lie exactly on the other one.
    const recent = played > FORM_MATCHES ? scoresOf(formPlay(p)) : null;
    const chart = el('section', 'pr-chart panel');
    const caption = el('p', 'pr-caption');
    const rows: HTMLElement[] = [];
    const share = (v: number | null): string => (v === null ? '-' : `${Math.round(v * 100)}%`);
    const point = (i: number | null): void => {
      rows.forEach((r, k) => r.classList.toggle('on', k === i));
      const s = i === null ? null : all[i]!;
      caption.textContent = s
        ? `${s.axis.label} ${s.score} · ${s.axis.meaning} ${share(s.share)} (${tr('CPU 평균', 'CPU average')} ${share(s.axis.average)})`
        : tr('50점이 CPU 세미프로의 평균입니다. 내가 직접 조작한 플레이만 셉니다.', '50 is the CPU\'s average at semi-pro. Only what you play yourself counts.');
    };
    chart.append(el('h3', '', tr('경기력', 'HOW YOU PLAY')), radarChart(all, recent, point));
    const legend = el('div', 'pr-legend');
    legend.append(el('span', 'all', tr(`전체 ${played}경기`, `All ${played} matches`)), ...(recent ? [el('span', 'form', tr(`최근 ${FORM_MATCHES}경기`, `Last ${FORM_MATCHES}`))] : []), el('span', 'mid', tr('CPU 평균', 'CPU average')));
    chart.append(legend, caption);

    const words = el('section', 'pr-words panel');
    words.append(el('h3', '', tr('분석', 'ANALYSIS')));
    for (const insight of analyse(p)) {
      const box = el('div', `pr-insight ${insight.kind}`);
      const text = el('div');
      text.append(el('b', '', insight.title), el('p', '', insight.text));
      box.append(el('i', '', MARKS[insight.kind]), text);
      words.append(box);
    }

    const table = el('table', 'pr-table');
    const head = el('tr');
    for (const h of [tr('항목', 'Side'), tr('점수', 'Score'), tr('전체', 'All'), ...(recent ? [tr('최근', 'Recent')] : []), 'CPU', tr('시도', 'Tries')]) head.append(el('th', '', h));
    table.append(head);
    all.forEach((s, i) => {
      const row = el('tr');
      row.title = s.axis.meaning;
      row.append(el('td', '', s.axis.label), el('td', '', s.enough ? String(s.score) : '-'), el('td', '', share(s.share)), ...(recent ? [el('td', '', share(recent[i]!.share))] : []), el('td', '', share(s.axis.average)), el('td', '', String(s.tries)));
      row.addEventListener('pointerenter', () => point(i));
      row.addEventListener('pointerleave', () => point(null));
      rows.push(row);
      table.append(row);
    });
    words.append(table);
    point(null);

    const matches = el('section', 'pr-matches panel');
    matches.append(el('h3', '', tr('최근 경기', 'RECENT MATCHES')));
    const list = el('ol');
    const day = new Intl.DateTimeFormat(getLanguage(), { month: 'numeric', day: 'numeric' });
    for (const m of p.recent.slice(0, 10)) {
      const li = el('li');
      const result = m.goalsFor > m.goalsAgainst ? 'w' : m.goalsFor === m.goalsAgainst ? 'd' : 'l';
      li.append(
        el('span', `pr-result ${result}`, { w: tr('승', 'W'), d: tr('무', 'D'), l: tr('패', 'L') }[result]),
        el('b', '', `${m.goalsFor} - ${m.goalsAgainst}`),
        el('span', 'pr-foe', m.opponent),
        el('small', '', [m.career ? tr('커리어', 'Career') : tr('퀵 매치', 'Quick match'), Difficulty[m.difficulty].name, ...(m.at > 0 ? [day.format(m.at)] : [])].join(' · ')),
      );
      list.append(li);
    }
    matches.append(list);

    const grid = el('div', 'pr-grid');
    grid.append(chart, words);
    const acts = el('div', 'su-acts');
    const erase = btn(tr('기록 지우기', 'ERASE RECORD'), () => {
      if (!this.eraseArmed) {
        this.eraseArmed = true;
        erase.textContent = tr('정말 지울까요?', 'ERASE IT?');
        return;
      }
      this.eraseArmed = false;
      this.ctx.save(emptyProfile());
      this.render();
    }, 'btn warn');
    acts.append(erase);
    this.body.replaceChildren(record, grid, matches, acts);
  }
}
