import { growthOf, LocalTeam, makesWay, nextMatch, nextSeason, rungAt, seasonOver, seasonRecord, setFocus, sign, signingFrom, standings, startCareer, type Career } from '../application/Career';
import { Focuses, focusesFor, sumOf, type AttributeKey, type FocusId } from '../application/Growth';
import { PlayerPool } from '../application/PlayerPool';
import { ordinal, YOU } from '../application/Season';
import { TeamCatalogue } from '../application/ClubRosters';
import { Difficulty } from '../config/DifficultyConfig';
import type { TeamSetup } from '../domain/models/TeamSetup';
import { isSamePlayer, ROLE_NAMES } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { el, hex } from './dom';
import { LineupPicker } from './LineupPicker';
import { playerCard } from './PlayerPicker';
import { portraitImg } from './Portrait';
import { Screen, btn, header, kit } from './Screens';

export interface CareerContext {
  readonly load: () => Career | null;
  /** Returns false if the browser refused to store it. */
  readonly save: (career: Career | null) => boolean;
  /** The saved home team, for starting a career with your own players. */
  readonly myTeam: () => TeamSetup;
  readonly play: (career: Career) => void;
  readonly onBack: () => void;
}

const OUTFIELD: readonly AttributeKey[] = ['pac', 'sho', 'pas', 'dri', 'def', 'sta'];
const KEEPER: readonly AttributeKey[] = ['ref', 'han', 'pos', 'pas', 'rea', 'sta'];

/** The career: seasons in a league, a line-up and training between matches, a signing after a win. */
export class CareerScreen extends Screen {
  private readonly body = el('div', 's-body');
  private lineup: LineupPicker | null = null;
  private quitArmed = false;
  private notStored = false;

  constructor(parent: HTMLElement, private readonly ctx: CareerContext) {
    super(parent, 'fe ca-screen');
    this.root.append(el('div', 'fe-shade'), header('CAREER', () => this.leave()), this.body);
  }

  override open(): void {
    super.open();
    this.root.scrollTop = 0;
    this.quitArmed = false;
    this.render();
  }

  override key(code: string): boolean {
    if (code === 'Escape') this.leave();
    else if (code === 'Enter') this.root.querySelector<HTMLButtonElement>('.su-acts .go')?.click();
    else return false;
    return true;
  }

  private leave(): void {
    this.keepLineup();
    this.ctx.onBack();
  }

  private save(career: Career | null): void {
    this.notStored = !this.ctx.save(career);
  }

  /** The line-up set on this screen belongs to the career, not to one match. */
  private keepLineup(): void {
    const career = this.ctx.load();
    if (career && this.lineup && this.lineup.team !== career.team) this.save({ ...career, team: this.lineup.team });
  }

  private render(): void {
    const career = this.ctx.load();
    this.lineup = null;
    const parts = !career ? this.start() : signingFrom(career) ? this.signing(career) : seasonOver(career) ? this.review(career) : this.next(career);
    const warning = this.notStored ? [el('p', 'ca-warn', tr('브라우저가 저장을 막아 이번 실행에서만 이어집니다.', 'The browser blocks saving, so this career lasts only until you close the page.'))] : [];
    this.body.replaceChildren(...warning, ...parts);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('button:not([tabindex])')) b.tabIndex = 0;
  }

  // ---------------------------------------------------------------------------

  private start(): HTMLElement[] {
    const mine = this.ctx.myTeam();
    const intro = el('p', 'ca-intro', tr('클럽 여덟 곳과 한 번씩 붙는 리그입니다. 이기면 승점 3점, 비기면 1점. 이길 때마다 그 클럽에서 선수 한 명을 데려올 수 있고, 경기를 뛴 선수는 자랍니다. 시즌이 바뀔 때마다 상대가 강해집니다.', 'A league with eight clubs, one match against each. A win is worth 3 points, a draw 1. Every win lets you sign one player of that club, and players grow with the matches they play. Each season the opponents get tougher.'));
    const name = el('input', 'ca-name');
    name.type = 'text';
    name.maxLength = 24;
    name.value = LocalTeam.name;
    name.spellcheck = false;
    const label = el('label', 'field');
    label.append(el('span', '', tr('팀 이름', 'Team name')), name);
    const option = (team: TeamSetup, title: string, text: string, extra: HTMLElement | null, begin: () => void, go: boolean): HTMLElement => {
      const card = el('section', 'ca-option panel');
      const faces = el('div', 'ms-faces');
      for (const p of team.players) faces.append(portraitImg(team, p));
      card.append(el('h3', '', title), faces, el('p', '', text), ...(extra ? [extra] : []), btn(tr('이 팀으로 시작', 'START ▶'), begin, go ? 'btn go' : 'btn'));
      return card;
    };
    const options = el('div', 'ca-options');
    options.append(
      option(LocalTeam, tr('동네 팀으로 시작 (추천)', 'LOCAL TEAM (RECOMMENDED)'), tr('클럽보다 약한 동네 선수 다섯 명입니다. 약한 만큼 빨리 자랍니다. 키울지, 영입할지는 감독 마음입니다.', 'Five local players, weaker than the clubs, and quicker to improve. Bring them on or replace them: your call.'), label, () => this.begin({ ...LocalTeam, name: name.value.trim() || LocalTeam.name }), true),
      option(mine, tr(`내 팀으로 시작 · ${mine.name}`, `MY TEAM · ${mine.name}`), tr('팀 편집에 저장한 홈 팀 그대로입니다. 이미 강한 팀이면 영입과 성장이 큰 의미가 없습니다.', 'Your saved home team as it is. If it is strong already, signings and growth change little.'), null, () => this.begin(mine), false),
    );
    return [intro, options];
  }

  private begin(team: TeamSetup): void {
    this.save(startCareer(team, Math.floor(Math.random() * 0x7fffffff)));
    this.root.scrollTop = 0;
    this.render();
  }

  /** The league table and your fixtures. */
  private league(career: Career): HTMLElement {
    const panel = el('section', 'ca-ladder panel');
    panel.append(el('h3', '', tr(`시즌 ${career.season} 순위`, `SEASON ${career.season} TABLE`)));
    const table = el('table', 'ca-table');
    const head = el('tr');
    for (const [text, full] of [['', ''], [tr('팀', 'TEAM'), ''], [tr('경기', 'P'), tr('치른 경기', 'Played')], [tr('득실', 'GD'), tr('득실차', 'Goal difference')], [tr('승점', 'PTS'), tr('승점', 'Points')]] as const) {
      const th = el('th', '', text);
      if (full) th.title = full;
      head.append(th);
    }
    table.append(head);
    standings(career).forEach((r, i) => {
      const team = r.club === YOU ? career.team : TeamCatalogue.find((t) => t.abbreviation === r.club)!;
      const row = el('tr', r.club === YOU ? 'you' : '');
      const name = el('td', 'ca-team');
      const dot = el('i');
      dot.style.background = hex(team.kit.primary);
      name.append(dot, el('span', '', team.name));
      const diff = r.goalsFor - r.goalsAgainst;
      row.append(el('td', '', String(i + 1)), name, el('td', '', String(r.played)), el('td', '', diff > 0 ? `+${diff}` : String(diff)), el('td', 'ca-points', String(r.points)));
      table.append(row);
    });

    const list = el('ol');
    career.clubs.forEach((_, i) => {
      const rung = rungAt(career, i);
      const result = career.results[i];
      const state = result ? 'done' : i === career.results.length ? 'now' : 'locked';
      const li = el('li', state);
      const dot = el('i');
      dot.style.background = hex(rung.team.kit.primary);
      const won = result && (result.old || result.goalsFor > result.goalsAgainst);
      const level = result && !won && result.goalsFor === result.goalsAgainst;
      const verdict = won ? tr('승', 'W') : level ? tr('무', 'D') : tr('패', 'L');
      const mark = el('span', `ca-mark${result ? (won ? ' w' : level ? ' d' : ' l') : ''}`, result ? verdict : state === 'now' ? '▶' : String(i + 1));
      li.append(mark, dot, el('b', '', rung.team.name), el('small', '', result ? (result.old ? tr('승리', 'Won') : `${result.goalsFor} - ${result.goalsAgainst}`) : Difficulty[rung.difficulty].name));
      if (state === 'now') li.setAttribute('aria-current', 'step');
      list.append(li);
    });
    panel.append(table, el('h3', 'ca-sub', tr('일정', 'FIXTURES')), list, el('p', 'ca-record', tr(`커리어 통산 ${career.played}경기 ${career.won}승`, `Career: ${career.played} played, ${career.won} won`)));
    return panel;
  }

  /** Your players' ratings, what the last match brought, and what each one trains. */
  private training(career: Career): HTMLElement {
    const panel = el('section', 'ca-training panel');
    panel.append(
      el('h3', '', tr('훈련과 성장', 'TRAINING')),
      el('p', 'ca-hint', tr('경기를 잘할수록 많이 자랍니다. 절반은 고른 훈련으로, 절반은 경기에서 한 일로 오릅니다.', 'The better a player plays, the more he gains: half in the training you pick, half in what he did in the match.')),
    );
    for (const p of career.team.players) {
      const growth = growthOf(career, p);
      const gains = career.lastGains[p.shirtNumber] ?? {};
      const row = el('div', 'ca-grow');
      const who = el('div', 'ca-who');
      const total = sumOf(growth.gained);
      who.append(el('b', '', p.nickname || p.name), el('small', '', `${ROLE_NAMES[p.role]}${total > 0 ? tr(` · 성장 +${total}`, ` · grown +${total}`) : ''}`));
      const stats = el('div', 'pp-stats');
      for (const key of p.role === 'GK' ? KEEPER : OUTFIELD) {
        const up = gains[key] ?? 0;
        const stat = el('span', up > 0 ? 'up' : '');
        stat.append(el('small', '', key.toUpperCase()), el('b', '', String(p.attributes[key])));
        if (up > 0) stat.append(el('em', '', `+${up}`));
        stats.append(stat);
      }
      const select = el('select');
      select.setAttribute('aria-label', tr(`${p.name} 훈련`, `${p.name}: training`));
      for (const f of focusesFor(p)) select.append(new Option(Focuses[f].name, f));
      select.value = growth.focus;
      select.addEventListener('change', () => {
        // The line-up on the screen may have changed since: keep both.
        this.keepLineup();
        this.save(setFocus(this.ctx.load()!, p.shirtNumber, select.value as FocusId));
      });
      row.append(portraitImg(career.team, p), who, stats, select);
      panel.append(row);
    }
    return panel;
  }

  private next(career: Career): HTMLElement[] {
    const match = nextMatch(career)!;
    const grid = el('div', 'ca-grid');
    const main = el('div', 'ca-main');
    const foe = el('section', 'ca-foe panel');
    const title = el('div', 'su-heading');
    title.append(kit(match.team), el('span', 'tname', match.team.name), el('span', 'tag', tr('다음 상대', 'NEXT')));
    const faces = el('div', 'ms-faces');
    for (const p of match.team.players) {
      const f = el('div');
      f.append(portraitImg(match.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    const terms = [Difficulty[match.difficulty].name, match.session === 'day' ? tr('낮', 'Day') : tr('밤', 'Night'), match.weather === 'rain' ? tr('비', 'Rain') : tr('맑음', 'Clear')];
    foe.append(title, faces, el('p', 'ca-terms', terms.join(' · ')));

    this.lineup = new LineupPicker(career.team);
    const squad = el('section', 'su-card ca-squad panel');
    const mine = el('div', 'su-heading');
    mine.append(kit(career.team), el('span', 'tname', career.team.name), el('span', 'tag', tr('우리 팀', 'YOU')));
    squad.append(mine, this.lineup.root);
    main.append(foe, squad, this.training(career));
    grid.append(this.league(career), main);

    const acts = el('div', 'su-acts ca-acts');
    const half = el('div', 'seg');
    half.setAttribute('role', 'group');
    half.setAttribute('aria-label', tr('전·후반 길이', 'Half length'));
    for (const minutes of [2, 3, 5]) {
      const b = btn(tr(`${minutes}분`, `${minutes} MIN`), () => {
        this.keepLineup();
        this.save({ ...this.ctx.load()!, halfMinutes: minutes });
        const top = this.root.scrollTop;
        this.render();
        this.root.scrollTop = top;
      }, '');
      b.setAttribute('aria-pressed', String(minutes === career.halfMinutes));
      half.append(b);
    }
    acts.append(this.quitButton(), half, btn('KICK OFF ▶', () => this.kickOff(), 'btn go'));
    const foot = el('footer', 'ed-foot ca-foot');
    foot.append(acts);
    return [grid, foot];
  }

  private kickOff(): void {
    this.keepLineup();
    this.ctx.play(this.ctx.load()!);
  }

  private quitButton(): HTMLButtonElement {
    const b = btn(tr('커리어 포기', 'GIVE UP CAREER'), () => {
      if (!this.quitArmed) {
        this.quitArmed = true;
        b.textContent = tr('정말 지울까요?', 'ERASE IT?');
        return;
      }
      this.quitArmed = false;
      this.save(null);
      this.render();
    }, 'btn warn');
    return b;
  }

  private signing(career: Career): HTMLElement[] {
    const club = signingFrom(career)!;
    const intro = el('p', 'ca-intro', tr(`${club.name} 격파! 선수 한 명을 데려오세요. 같은 포지션의 우리 선수가 팀을 떠나고, 그동안 키운 능력치도 함께 떠납니다.`, `${club.name} beaten! Sign one of their players. Your player in the same position leaves the team, with everything he has gained.`));
    const list = el('div', 'pp-list ca-signings');
    for (const choice of PlayerPool.filter((p) => p.club.abbreviation === club.abbreviation)) {
      const leaving = career.team.players[makesWay(career, choice.player)]!;
      const mine = career.team.players.some((p) => isSamePlayer(p, choice.player));
      const card = playerCard(choice, leaving, mine ? tr('이미 우리 팀', 'Already in your team') : tr(`${ROLE_NAMES[choice.player.role]} · 나가는 선수 ${leaving.name}`, `${ROLE_NAMES[choice.player.role]} · replaces ${leaving.name}`), () => {
        this.save(sign(this.ctx.load()!, choice));
        this.root.scrollTop = 0;
        this.render();
      });
      card.disabled = mine;
      list.append(card);
    }
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('영입하지 않기', 'SIGN NOBODY'), () => {
      this.save(sign(this.ctx.load()!, null));
      this.render();
    }));
    return [intro, list, acts];
  }

  /** The season is over: where you finished, who grew most, and on to the next one. */
  private review(career: Career): HTMLElement[] {
    const record = seasonRecord(career);
    const panel = el('section', 'ca-champion panel');
    const faces = el('div', 'ms-faces');
    for (const p of career.team.players) {
      const f = el('div');
      f.append(portraitImg(career.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    const best = career.team.players.map((p) => ({ p, total: sumOf(growthOf(career, p).gained) })).reduce((a, b) => (b.total > a.total ? b : a));
    panel.append(
      el('h2', '', record.place === 1 ? tr(`시즌 ${career.season} 우승!`, `SEASON ${career.season} CHAMPIONS!`) : tr(`시즌 ${career.season} · ${record.place}위`, `SEASON ${career.season}: ${ordinal(record.place).toUpperCase()}`)),
      el('p', '', tr(`${career.team.name} · ${record.won}승 ${record.drawn}무 ${record.lost}패 · 승점 ${record.points}점`, `${career.team.name} · ${record.won}W ${record.drawn}D ${record.lost}L · ${record.points} points`)),
      faces,
    );
    if (best.total > 0) panel.append(el('p', '', tr(`가장 많이 자란 선수: ${best.p.name} (+${best.total})`, `Most improved: ${best.p.name} (+${best.total})`)));
    for (const h of [...career.history].reverse().slice(0, 6)) {
      panel.append(el('p', 'ca-record', tr(`시즌 ${h.season} · ${h.place}위 · ${h.won}승 ${h.drawn}무 ${h.lost}패`, `Season ${h.season} · ${ordinal(h.place)} · ${h.won}W ${h.drawn}D ${h.lost}L`)));
    }
    panel.append(el('p', '', tr('팀과 성장은 그대로 이어지고, 다음 시즌에는 상대가 더 강해집니다.', 'Your team and its growth carry over. Next season the opponents are tougher.')));
    const main = el('div', 'ca-main');
    main.append(panel, this.training(career));
    const grid = el('div', 'ca-grid');
    grid.append(this.league(career), main);
    const acts = el('div', 'su-acts ca-acts');
    acts.append(this.quitButton(), btn(tr('다음 시즌 ▶', 'NEXT SEASON ▶'), () => {
      this.save(nextSeason(this.ctx.load()!));
      this.root.scrollTop = 0;
      this.render();
    }, 'btn go'));
    const foot = el('footer', 'ed-foot ca-foot');
    foot.append(acts);
    return [grid, foot];
  }
}
