import { LocalTeam, isChampion, makesWay, nextMatch, rungAt, sign, signingFrom, startCareer, type Career } from '../application/Career';
import { PlayerPool } from '../application/PlayerPool';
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

/** The career: start one, see the ladder, set the line-up, sign a player after a win. */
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
    const parts = !career ? this.start() : signingFrom(career) ? this.signing(career) : isChampion(career) ? this.champion(career) : this.next(career);
    const warning = this.notStored ? [el('p', 'ca-warn', tr('브라우저가 저장을 막아 이번 실행에서만 이어집니다.', 'The browser blocks saving, so this career lasts only until you close the page.'))] : [];
    this.body.replaceChildren(...warning, ...parts);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('button:not([tabindex])')) b.tabIndex = 0;
  }

  // ---------------------------------------------------------------------------

  private start(): HTMLElement[] {
    const mine = this.ctx.myTeam();
    const intro = el('p', 'ca-intro', tr('클럽을 하나씩 꺾으세요. 이길 때마다 다음 클럽이 열리고, 꺾은 클럽에서 선수 한 명을 데려옵니다. 비기거나 지면 같은 팀에 다시 도전합니다.', 'Beat the clubs one by one. Every win opens the next club and lets you sign one player from the one you beat. Draw or lose, and you try the same club again.'));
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
      option(LocalTeam, tr('동네 팀으로 시작 (추천)', 'LOCAL TEAM (RECOMMENDED)'), tr('클럽보다 약한 동네 선수 다섯 명입니다. 영입할수록 강해집니다.', 'Five local players, weaker than the clubs. The team grows with every signing.'), label, () => this.begin({ ...LocalTeam, name: name.value.trim() || LocalTeam.name }), true),
      option(mine, tr(`내 팀으로 시작 · ${mine.name}`, `MY TEAM · ${mine.name}`), tr('팀 편집에 저장한 홈 팀 그대로입니다. 이미 강한 팀이면 영입이 큰 의미가 없습니다.', 'Your saved home team as it is. If it is strong already, signings change little.'), null, () => this.begin(mine), false),
    );
    return [intro, options];
  }

  private begin(team: TeamSetup): void {
    this.save(startCareer(team));
    this.root.scrollTop = 0;
    this.render();
  }

  private ladder(career: Career): HTMLElement {
    const panel = el('section', 'ca-ladder panel');
    panel.append(el('h3', '', tr(`${career.beaten} / ${career.clubs.length} 클럽 격파`, `${career.beaten} / ${career.clubs.length} CLUBS BEATEN`)));
    const list = el('ol');
    career.clubs.forEach((_, i) => {
      const rung = rungAt(career, i);
      const state = i < career.beaten ? 'done' : i === career.beaten ? 'now' : 'locked';
      const li = el('li', state);
      const dot = el('i');
      dot.style.background = hex(rung.team.kit.primary);
      li.append(
        el('span', 'ca-mark', state === 'done' ? '✓' : state === 'now' ? '▶' : String(i + 1)),
        dot,
        el('b', '', rung.team.name),
        el('small', '', state === 'done' ? tr('격파', 'Beaten') : Difficulty[rung.difficulty].name),
      );
      if (state === 'now') li.setAttribute('aria-current', 'step');
      list.append(li);
    });
    panel.append(list, el('p', 'ca-record', tr(`${career.played}경기 ${career.won}승`, `${career.played} played, ${career.won} won`)));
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
    main.append(foe, squad);
    grid.append(this.ladder(career), main);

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
    const intro = el('p', 'ca-intro', tr(`${club.name} 격파! 선수 한 명을 데려오세요. 같은 포지션의 우리 선수가 팀을 떠납니다.`, `${club.name} beaten! Sign one of their players. Your player in the same position leaves the team.`));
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

  private champion(career: Career): HTMLElement[] {
    const panel = el('section', 'ca-champion panel');
    const faces = el('div', 'ms-faces');
    for (const p of career.team.players) {
      const f = el('div');
      f.append(portraitImg(career.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    panel.append(
      el('h2', '', tr('전 클럽 격파!', 'EVERY CLUB BEATEN!')),
      el('p', '', tr(`${career.team.name}, ${career.played}경기 만에 정상에 섰습니다.`, `${career.team.name} reached the top in ${career.played} matches.`)),
      faces,
    );
    const grid = el('div', 'ca-grid');
    grid.append(this.ladder(career), panel);
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('새 커리어', 'NEW CAREER'), () => {
      this.save(null);
      this.render();
    }, 'btn go'));
    return [grid, acts];
  }
}
