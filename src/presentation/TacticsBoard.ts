import { boardSpots, foeSpots, type BoardPhase, type BoardSpot } from '../domain/models/BoardLayout';
import { formationById, type Formation } from '../domain/models/Formation';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { ROLES } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { button, el, hex } from './dom';
import { portraitImg } from './Portrait';

/** What was on the board before it was drawn again: the men walk from there. */
export interface BoardMemory {
  readonly formationId: string;
  readonly phase: BoardPhase;
}

export interface TacticsBoardOptions {
  readonly team: TeamSetup;
  /** Shirt number of the captain. */
  readonly captain: number | null;
  /** Whose shirt a player wears on his picture. */
  readonly shirtOf: (p: PlayerSetup) => TeamSetup;
  /** The opponents, once they are known. */
  readonly foe: TeamSetup | null;
  readonly phase: BoardPhase;
  /** The player (index in the team) who is about to change places. */
  readonly picked: number | null;
  readonly from: BoardMemory | null;
  readonly onPick: (index: number) => void;
  readonly onPhase: (phase: BoardPhase) => void;
}

const NS = 'http://www.w3.org/2000/svg';
const PHASES: ReadonlyArray<readonly [BoardPhase, string]> = [
  ['attack', tr('공격', 'Attack')],
  ['defend', tr('수비', 'Defend')],
];

/**
 * The team on a pitch, attacking up: each man where his formation puts him with the ball and
 * without it, and the opponents' shape as small marks. Changing the shape moves the men.
 */
export class TacticsBoard {
  readonly root = el('div', 'tb');
  private readonly formation: Formation;
  private readonly men = new Map<string, HTMLElement>();
  private readonly foes = new Map<string, HTMLElement>();
  private readonly lines: SVGLineElement[] = [];
  private readonly tabs: HTMLButtonElement[] = [];
  private phase: BoardPhase;

  constructor(private readonly o: TacticsBoardOptions) {
    this.formation = formationById(o.team.formationId);
    this.phase = o.phase;
    const head = el('div', 'tb-head');
    const phase = el('div', 'tb-phase');
    phase.setAttribute('role', 'group');
    phase.setAttribute('aria-label', tr('공격과 수비 때 자리', 'Places in attack and defence'));
    for (const [id, name] of PHASES) {
      const b = button(name, () => {
        this.show(id);
        o.onPhase(id);
      }, '');
      this.tabs.push(b);
      phase.append(b);
    }
    head.append(phase);
    if (o.foe) {
      const them = el('span', 'tb-foe');
      const mark = el('i');
      mark.style.background = hex(o.foe.kit.primary);
      them.append(mark, el('span', '', `${o.foe.abbreviation} ${formationById(o.foe.formationId).label.split(' ')[0]!}`));
      head.append(them);
    }

    const pitch = el('div', 'tb-pitch');
    const net = document.createElementNS(NS, 'svg');
    net.setAttribute('viewBox', '0 0 100 100');
    net.setAttribute('preserveAspectRatio', 'none');
    net.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < this.formation.lines.length; i++) {
      const line = document.createElementNS(NS, 'line');
      this.lines.push(line);
      net.append(line);
    }
    pitch.append(el('div', 'tb-circle'), net);
    if (o.foe) {
      for (const role of ROLES) {
        const mark = el('i', 'tb-them');
        mark.style.background = hex(role === 'GK' ? o.foe.kit.goalkeeperPrimary : o.foe.kit.primary);
        this.foes.set(role, mark);
        pitch.append(mark);
      }
    }
    o.team.players.forEach((p, i) => {
      const man = button('', () => o.onPick(i), `tb-man${this.formation.key.includes(p.role) ? ' key' : ''}`);
      man.setAttribute('aria-pressed', String(o.picked === i));
      man.append(portraitImg(o.shirtOf(p), p), el('b', '', `${p.shirtNumber === o.captain ? '© ' : ''}${p.nickname || p.name}`));
      this.men.set(p.role, man);
      pitch.append(man);
    });
    this.root.append(head, pitch);

    const { from } = o;
    const moved = from && (from.formationId !== this.formation.id || from.phase !== o.phase);
    this.place(moved ? formationById(from.formationId) : this.formation, moved ? from.phase : o.phase);
    // The next frame moves them to where they belong now; the style sheet makes them walk.
    if (moved) requestAnimationFrame(() => requestAnimationFrame(() => this.show(this.phase)));
    this.mark();
  }

  private show(phase: BoardPhase): void {
    this.phase = phase;
    this.place(this.formation, phase);
    this.mark();
  }

  private mark(): void {
    PHASES.forEach(([id], i) => this.tabs[i]!.setAttribute('aria-pressed', String(id === this.phase)));
  }

  private place(formation: Formation, phase: BoardPhase): void {
    const spots = boardSpots(formation, phase);
    const put = (node: HTMLElement | undefined, s: BoardSpot): void => {
      node?.style.setProperty('left', `${s.left}%`);
      node?.style.setProperty('top', `${s.top}%`);
    };
    for (const s of spots) put(this.men.get(s.role), s);
    if (this.o.foe) for (const s of foeSpots(formationById(this.o.foe.formationId), phase, spots)) put(this.foes.get(s.role), s);
    const at = new Map(spots.map((s) => [s.role, s]));
    this.formation.lines.forEach(([a, b], i) => {
      const [p, q] = [at.get(a)!, at.get(b)!];
      const line = this.lines[i]!;
      line.setAttribute('x1', String(p.left));
      line.setAttribute('y1', String(p.top));
      line.setAttribute('x2', String(q.left));
      line.setAttribute('y2', String(q.top));
    });
  }
}
