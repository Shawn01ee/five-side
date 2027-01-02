import { cardOf } from '../application/PlayerPool';
import { BossTraits, HEARTS, nextOpponent, opponentTeam, runTeam, settle, stageAt, STAGES, type Opponent, type Run, type RunRecord } from '../application/Run';
import { CoreTactics } from '../domain/models/CoreTactic';
import { formationById } from '../domain/models/Formation';
import { Difficulty } from '../config/DifficultyConfig';
import { teamOverall } from '../domain/rules/Overall';
import { tr } from '../i18n/Language';
import { el, kit } from './dom';
import { portraitImg } from './Portrait';
import { tacticDrawing } from './TacticPicker';

/** The rogue run in small: what the home screen, the shop and the opponents' screen all show of it. */

export const runPath = (run: Run): HTMLElement => {
  const path = el('ol', 'rn-path');
  const from = run.endless ? Math.max(0, run.stage - 3) : 0;
  for (let i = from; i < from + STAGES.length; i++) {
    const s = stageAt(i);
    const li = el('li', `${i < run.stage ? 'done' : i === run.stage ? 'now' : ''}${s.boss ? ' boss' : ''}`, i < run.stage ? '✓' : s.boss ? '★' : String(i + 1));
    li.title = `${s.boss ? tr('보스 · ', 'Boss · ') : ''}${Difficulty[s.difficulty].name}`;
    if (i === run.stage) li.setAttribute('aria-current', 'step');
    path.append(li);
  }
  return path;
};

export const runHearts = (run: Run): HTMLElement => {
  const hearts = el('span', 'rn-hearts');
  hearts.setAttribute('role', 'img');
  hearts.setAttribute('aria-label', tr(`하트 ${run.hearts}개`, `${run.hearts} hearts`));
  for (let i = 0; i < HEARTS; i++) hearts.append(el('i', i < run.hearts ? 'on' : '', '♥'));
  return hearts;
};

export const recordLine = (r: RunRecord): string =>
  r.runs > 0 ? tr(`도전 ${r.runs} · 최고 ${r.best}승 · 완주 ${r.cleared}`, `Runs ${r.runs} · best ${r.best} wins · cleared ${r.cleared}`) : tr('첫 도전!', 'Your first run!');

/** Your five as they would kick off now, tired legs included. */
export const oursNow = (run: Run): number => teamOverall(runTeam(run, 'clear', null));

/** Who comes next, in two lines: who, how good, and what to get ready for. */
export const nextFoe = (run: Run): HTMLElement => {
  const o = nextOpponent(run);
  const them = teamOverall(opponentTeam(o));
  const box = el('div', `rn-next${o.elite ? ' elite' : ''}`);
  box.append(
    kit(o.team), el('b', '', o.season ? `${o.team.name} ${o.season}` : o.team.name),
    o.boss || o.elite ? el('span', 'tag', o.boss ? tr('보스', 'BOSS') : tr('강적', 'ELITE')) : '',
    el('span', `rn-them ${them > oursNow(run) ? 'down' : 'up'}`, String(them)),
  );
  const notes = [...o.traits.map((t) => `★ ${BossTraits[t].name}`), ...(o.weather === 'rain' ? [tr('비', 'Rain')] : [])];
  const line = el('small', '', `${formationById(o.team.formationId).label.split(' ')[0]!} · ${CoreTactics[o.tactic].name}`);
  if (notes.length > 0) line.append(el('em', '', ` · ${notes.join(' · ')}`));
  box.append(line);
  return box;
};

/** How they line up and what they are about: all there is to see of it before the match. */
export const ideaLine = (o: Opponent): HTMLElement => {
  const line = el('p', 'rn-idea');
  line.append(tacticDrawing(o.tactic), el('b', '', CoreTactics[o.tactic].name), el('span', '', formationById(o.team.formationId).label));
  return line;
};

const isOn = (run: Run | null): run is Run => run !== null && run.phase !== 'over';

/** What the big entry of the home screen says about the run: go on with it, or start one. */
export const runHero = (stored: Run | null, record: RunRecord): HTMLElement[] => {
  // A match walked out of counts as lost, and shows as lost.
  const run = stored && settle(stored);
  const top = el('span', 'mh-top');
  top.append(el('b', '', 'ROGUE RUN'), el('em', 'mh-go', isOn(run) ? tr('이어하기', 'CONTINUE') : tr('새 도전', 'NEW RUN')));
  const five = el('span', 'mh-five');
  if (!isOn(run)) {
    for (let i = 0; i < 5; i++) five.append(el('i', '', '?'));
    return [top, five, el('small', '', record.runs > 0 ? recordLine(record) : tr('다섯을 뽑아 일곱 팀에 도전', 'Draw five, beat seven'))];
  }
  for (const p of run.team.players) five.append(portraitImg(cardOf(p)?.club ?? run.team, p));
  const state = el('span', 'mh-state');
  const purse = el('span', 'rn-purse');
  purse.append(el('b', '', run.coins.toLocaleString('en-US')), el('small', '', tr('코인', 'coins')));
  state.append(runPath(run), runHearts(run), purse);
  return [top, five, state];
};

/** Beside the menu: who comes next, or how a run goes. */
export const runAside = (stored: Run | null, record: RunRecord): HTMLElement[] => {
  const run = stored && settle(stored);
  const line = el('p', 'rn-record', recordLine(record));
  if (isOn(run) && run.foe) {
    const ours = el('div', 'rn-ours');
    ours.append(el('small', '', tr('우리', 'US')), el('b', '', String(oursNow(run))));
    return [el('h3', '', tr('다음 상대', 'NEXT OPPONENT')), nextFoe(run), ours, ...(record.runs > 0 ? [line] : [])];
  }
  return [el('h3', '', 'ROGUE RUN'), runRules(), line];
};

/** The whole run in four lines. */
export const runRules = (): HTMLElement => {
  const rules = el('ul', 'rn-rules');
  for (const [mark, head, text] of [
    ['▦', tr('뽑기', 'DRAW'), tr('레버로 다섯 명', 'Five from the lever')],
    ['◎', tr('골 = 코인', 'GOALS = COINS'), tr('멋지게 넣을수록 비싸다', 'The better the goal, the more it pays')],
    ['▲', tr('영입 · 강화', 'BUILD'), tr('코인으로 팀을 키운다', 'Coins make the team')],
    ['♥', tr('하트 셋', 'THREE HEARTS'), tr('지면 하나씩 사라진다', 'Every defeat costs one')],
  ] as const) {
    const li = el('li');
    li.append(el('i', '', mark), el('b', '', head), el('span', '', text));
    rules.append(li);
  }
  return rules;
};
