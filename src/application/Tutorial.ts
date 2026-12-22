import type { Player } from '../domain/entities/Player';
import type { IHumanInput } from '../domain/interfaces/IHumanInput';
import type { IPlayerController } from '../domain/interfaces/IPlayerController';
import type { KickKind, MatchSnapshot, PlayerSnapshot } from '../domain/models/MatchSnapshot';
import { PlayerCommand } from '../domain/models/PlayerCommand';
import type { PlayerId } from '../domain/models/Types';
import type { MatchRuntime } from './MatchFactory';

/** What counts toward the tricks lesson. */
const TRICKS: ReadonlySet<string> = new Set(['elastico', 'roulette', 'bodyFeint', 'rainbow', 'sombrero', 'nutmeg', 'rabona']);

/** A player who stands where he is put: the tutorial's opponents and teammates. */
export class IdleController implements IPlayerController {
  readonly kind = 'ai' as const;
  private readonly cmd = new PlayerCommand();
  decide(): PlayerCommand {
    return this.cmd.reset();
  }
  onAttach(): void {}
  onDetach(): void {}
}

/** What the on-screen panel shows. */
export interface TutorialInfo {
  readonly index: number;
  readonly total: number;
  readonly title: string;
  readonly body: string;
  readonly touchBody: string;
  readonly keys: readonly string[];
  /** 0..1 progress through the step. */
  readonly progress: number;
  /** The step is complete (shows the check mark before moving on). */
  readonly done: boolean;
  /** A short notice, e.g. "the ball went out: again". */
  readonly notice: string | null;
  readonly last: boolean;
}

export interface TutorialView {
  show(info: TutorialInfo): void;
  hide(): void;
}

/** Everything a step needs to see or place. */
interface Scene {
  readonly me: Player;
  readonly mates: readonly Player[];
  readonly foes: readonly Player[];
  readonly halfLength: number;
  readonly halfWidth: number;
  place(p: Player, x: number, z: number, facing?: number): void;
  ball(x: number, z: number, owner: Player | null): void;
  /** Tosses the ball straight up from (x, z). */
  toss(x: number, z: number): void;
}

interface Tick {
  readonly dt: number;
  readonly snapshot: MatchSnapshot;
  readonly me: PlayerSnapshot;
  readonly input: IHumanInput;
  readonly log: StepLog;
  readonly mem: Record<string, number>;
}

/** What happened since the step was set up. */
interface StepLog {
  kicks: { id: PlayerId; kind: KickKind; at: number }[];
  passesCompleted: number;
  techniques: string[];
  kickOffTaken: boolean;
  time: number;
}

interface StepDef {
  readonly title: string;
  readonly body: string;
  readonly touchBody: string;
  readonly keys: readonly string[];
  /** Puts players and ball where the step needs them (not for the first, kick-off step). */
  setup?(s: Scene): void;
  /** 0..1; reaching 1 completes the step. */
  progress(t: Tick): number;
  /** Set up again if the ball stops somewhere useless (a missed pass). */
  readonly restage?: boolean;
}

const FACE_GOAL = 0;

/** Seconds of the check mark before the next step. */
const DONE_PAUSE = 1.3;
/** Seconds a ball may lie dead before the step is staged again. */
const STALL_SECONDS = 2.2;

export const TUTORIAL_STEPS: readonly StepDef[] = [
  {
    title: '킥오프',
    touchBody: '휘슬이 울리면 패스를 누르세요.',
    body: '휘슬이 울리면 S로 패스해서 경기를 시작하세요. 공을 가진 쪽이 먼저 시작합니다.',
    keys: ['S'],
    progress: (t) => (t.log.kickOffTaken ? 1 : 0),
  },
  {
    title: '움직이기',
    touchBody: '왼쪽 스틱으로 오른쪽 골대를 향해 이동하세요.',
    body: '방향키로 필드를 걸어 보세요. 우리 팀은 화면 오른쪽 골대를 향해 공격합니다.',
    keys: ['← ↑ → ↓'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.5, 0, FACE_GOAL);
      s.ball(s.halfLength * 0.6, s.halfWidth * 0.7, null);
    },
    progress: (t) => {
      t.mem.dist = (t.mem.dist ?? 0) + t.me.speed * t.dt;
      return Math.min(1, t.mem.dist / 8);
    },
  },
  {
    title: '대시',
    touchBody: '이동하며 대시를 꾹 누르세요.',
    body: '달리는 중에 E를 누르고 있으면 대시. 체력이 닳으니 필요할 때만 쓰세요.',
    keys: ['E', '+ 방향키'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.8, 0, FACE_GOAL);
      s.ball(s.halfLength * 0.6, s.halfWidth * 0.7, null);
    },
    progress: (t) => {
      if (t.input.isHeld('sprint') && t.me.speed > 5.2) t.mem.run = (t.mem.run ?? 0) + t.dt;
      return Math.min(1, (t.mem.run ?? 0) / 1.5);
    },
  },
  {
    title: '드리블',
    touchBody: '공을 몰고 반대편으로 가세요. 대시를 왼쪽으로 밀고 있으면 공을 지켜요.',
    body: '공을 몰고 반대편까지 가 보세요. 방향키를 놓으면 발바닥으로 공을 멈춥니다. C를 누르면 몸으로 공을 감춥니다.',
    keys: ['← ↑ → ↓', 'C'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.85, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
    },
    progress: (t) => {
      if (t.me.hasBall) t.mem.carried = (t.mem.carried ?? 0) + t.me.speed * t.dt;
      return Math.min(1, (t.mem.carried ?? 0) / 16);
    },
    restage: true,
  },
  {
    title: '패스',
    touchBody: '스틱으로 동료를 고르고 노란 링이 보이면 패스를 누르세요.',
    body: '동료 발밑에 노란 링이 보입니다. S를 톡 치면 그 선수에게 알맞은 세기로 갑니다. 방향키로 동료를 고르고, 길게 누르면 더 세게 찹니다.',
    keys: ['S'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.4, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
      if (s.mates[0]) s.place(s.mates[0], s.halfLength * 0.1, s.halfWidth * 0.3, Math.PI);
    },
    progress: (t) => Math.min(1, t.log.passesCompleted),
    restage: true,
  },
  {
    title: '스루 패스',
    touchBody: '스틱으로 빈 공간을 가리키고 스루를 누르세요.',
    body: '동료가 뛰어들 공간으로 W. 방향키로 가리킨 쪽으로 공이 앞서 나가서 달리는 동료가 받습니다.',
    keys: ['W'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.4, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
      if (s.mates[0]) s.place(s.mates[0], s.halfLength * 0.05, -s.halfWidth * 0.55, FACE_GOAL);
    },
    progress: (t) => {
      if (t.input.wasPressed('throughPass') && t.me.hasBall) t.mem.pressed = t.log.time;
      return t.mem.pressed !== undefined && t.log.kicks.some((k) => k.kind === 'pass' && k.at >= t.mem.pressed! - 0.05) ? 1 : 0;
    },
    restage: true,
  },
  {
    title: '로빙 패스',
    touchBody: '스루를 위로 밀어 공을 띄우세요.',
    body: 'A는 공을 띄워 수비 머리 위로 넘기는 패스. 멀리 있는 동료에게 쓰세요.',
    keys: ['A'],
    setup(s) {
      s.place(s.me, -s.halfLength * 0.5, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
      if (s.mates[0]) s.place(s.mates[0], s.halfLength * 0.35, -s.halfWidth * 0.3, Math.PI);
    },
    progress: (t) => (t.log.kicks.some((k) => k.kind === 'lofted') ? 1 : 0),
    restage: true,
  },
  {
    title: '슛',
    touchBody: '골대를 향해 슛을 꾹 눌렀다 놓으세요.',
    body: 'D를 누른 만큼 파워가 쌓입니다. 골대 쪽을 보고 놓으세요. 너무 세게 차면 빗나갑니다.',
    keys: ['D'],
    setup(s) {
      s.place(s.me, s.halfLength - 9, 1, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 1, s.me);
    },
    progress: (t) => (t.log.kicks.some((k) => k.kind === 'shot') ? 1 : 0),
    restage: true,
  },
  {
    title: '감아차기',
    touchBody: '슛을 누른 채 위로 밀고 놓으세요.',
    body: '측면에서 Z를 누른 채 D. 골문 먼 쪽 안쪽으로 감겨 들어갑니다. 수비를 제치고 감아 넣는 맛!',
    keys: ['Z', '+ D'],
    setup(s) {
      s.place(s.me, s.halfLength - 8, s.halfWidth * 0.55, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, s.me.position.z, s.me);
    },
    progress: (t) => {
      if (t.input.isHeld('modifier') && (t.input.wasPressed('shoot') || t.input.wasReleased('shoot') || t.input.isHeld('shoot'))) t.mem.curl = 1;
      return t.mem.curl === 1 && t.log.kicks.some((k) => k.kind === 'shot') ? 1 : 0;
    },
    restage: true,
  },
  {
    title: '발리와 헤더',
    touchBody: '몸 앞에 뜬 공에 맞춰 슛을 누르세요. 높이에 따라 발리나 헤더가 나가요.',
    body: '공이 떠 있을 때는 D를 누르는 즉시 슛! 무릎 높이면 발리, 머리 높이면 헤더입니다. S는 패스, A는 로빙, Q+D는 칩. 충전 없이 타이밍이 전부예요.',
    keys: ['D', 'S', 'A'],
    setup(s) {
      s.place(s.me, s.halfLength - 9, 0, FACE_GOAL);
      s.toss(s.me.position.x + 0.95, 0);
    },
    progress: (t) => (t.log.techniques.some((k) => k === 'volley' || k === 'header') ? 1 : 0),
    restage: true,
  },
  {
    title: '스킬 무브',
    touchBody: '대시를 위로 두 번 미세요. 스틱 방향에 따라 기술이 달라져요.',
    body: 'SHIFT로 스텝오버. SHIFT와 방향키를 같이 누르면 앞(치고 달리기), 뒤(드래그백), 옆(사이드스텝).',
    keys: ['SHIFT', '+ 방향키'],
    setup(s) {
      s.place(s.me, -2, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
      if (s.foes[0]) s.place(s.foes[0], 2.5, 0, Math.PI);
    },
    progress: (t) => {
      if (t.input.wasPressed('skill') && t.me.hasBall) t.mem.skills = (t.mem.skills ?? 0) + 1;
      return Math.min(1, (t.mem.skills ?? 0) / 2);
    },
    restage: true,
  },
  {
    title: '트릭',
    touchBody: '대시를 위로 두 번 밀면 바디 페인트. 위로 민 채 스틱을 뒤에서 옆으로 돌리면 룰렛. 둘 다 해보세요.',
    body: 'SHIFT 기술에 이어서 방향키: 사이드스텝 뒤 반대쪽은 엘라스티코, 드래그백 뒤 옆은 룰렛, 드래그백 뒤 앞은 레인보우 플릭(수비가 앞이면 솜브레로). SHIFT 두 번은 바디 페인트, SHIFT+D는 라보나. 두 가지를 해 보세요.',
    keys: ['SHIFT', '+ 방향키 → 방향키', 'SHIFT + D'],
    setup(s) {
      s.place(s.me, -2, 0, FACE_GOAL);
      s.ball(s.me.position.x + 0.4, 0, s.me);
      if (s.foes[0]) s.place(s.foes[0], 0.2, 0, Math.PI);
    },
    progress: (t) => {
      const tricks = new Set(t.log.techniques.filter((k) => TRICKS.has(k)));
      return Math.min(1, tricks.size / 2);
    },
    restage: true,
  },
  {
    title: '수비',
    touchBody: '상대에게 다가가 태클을 누르세요. 아래로 밀면 슬라이딩이에요.',
    body: '공을 가진 상대에게 다가가서 D로 태클. 슬라이딩(A)은 마지막 수단입니다. 뺏을 때까지 몇 번이든.',
    keys: ['D', 'A'],
    setup(s) {
      const foe = s.foes[0];
      if (!foe) return;
      s.place(foe, 2, 0, Math.PI);
      s.place(s.me, -4, 0, FACE_GOAL);
      s.ball(foe.position.x - 0.35, 0, foe);
    },
    progress: (t) => (t.snapshot.possession.ownerSide === 'home' && t.snapshot.possession.state === 'controlled' ? 1 : 0),
  },
  {
    title: '프롤로그 끝',
    touchBody: '이제 경기를 시작해 보세요.',
    body: '준비 끝! 이제 진짜 한 판입니다. ENTER로 퀵 매치를 시작하고, ESC로 언제든 메뉴로 돌아갈 수 있어요.',
    keys: ['ENTER'],
    setup(s) {
      s.place(s.me, 0, 0, FACE_GOAL);
      s.ball(1, 0, s.me);
    },
    progress: () => 0,
  },
];

/**
 * Runs the prologue's lessons on a live match: opponents and teammates stand still, the
 * ball is put wherever the lesson needs it, and each step is judged from the input and
 * the match events. Call `afterStep` once after every simulation step (so one-step input
 * edges are seen); Enter skips a lesson.
 */
export class TutorialDirector {
  private readonly idle = new IdleController();
  private index = 0;
  private doneFor = -1;
  private stalled = 0;
  private notice: string | null = null;
  private noticeUntil = 0;
  private log: StepLog = { kicks: [], passesCompleted: 0, techniques: [], kickOffTaken: false, time: 0 };
  private mem: Record<string, number> = {};
  private finished = false;
  private doneUntil = 0;
  private lastProgress = 0;
  private wasInPlay = false;
  private readonly off: Array<() => void> = [];

  constructor(
    private readonly runtime: MatchRuntime,
    private readonly input: IHumanInput,
    private readonly view: TutorialView,
    private readonly onFinish: () => void,
    private readonly steps: readonly StepDef[] = TUTORIAL_STEPS,
  ) {
    const events = runtime.coordinator.events;
    this.off.push(
      events.on('BallKicked', (e) => this.log.kicks.push({ id: e.playerId, kind: e.kind, at: this.log.time })),
      events.on('PassCompleted', (e) => {
        if (runtime.world.player(e.fromId).side === 'home') this.log.passesCompleted++;
      }),
      events.on('KickOffTaken', () => (this.log.kickOffTaken = true)),
      events.on('TechniqueUsed', (e) => {
        if (runtime.world.player(e.playerId).side === 'home') this.log.techniques.push(e.technique);
      }),
    );
    this.publish();
  }

  get stepIndex(): number {
    return this.index;
  }

  get stepCount(): number {
    return this.steps.length;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  dispose(): void {
    for (const f of this.off) f();
    this.off.length = 0;
    this.view.hide();
  }

  /** Enter: skip the lesson (or, on the last page, start the match). */
  skip(): void {
    if (this.finished) return;
    if (this.index >= this.steps.length - 1) {
      this.finished = true;
      this.onFinish();
    } else {
      this.next();
    }
  }

  afterStep(dt: number): void {
    if (this.finished) return;
    const { coordinator, world } = this.runtime;
    this.log.time = coordinator.simulationTime;
    // Nobody but the player's own man moves on his own.
    for (const p of world.players) if (!p.isHumanControlled) p.assignController(this.idle);

    const snapshot = coordinator.snapshot;
    const step = this.steps[this.index]!;
    const first = this.index === 0;

    // A finished lesson moves on after its pause, even through a goal celebration.
    if (this.doneFor === this.index) {
      this.doneUntil -= dt;
      if (this.doneUntil <= 0) this.next();
      return;
    }

    // The ball went out, or a goal: put the lesson back (the first lesson is the kick-off itself).
    const phase = coordinator.match.phase;
    if (!first && phase !== 'inPlay') {
      if (this.wasInPlay && phase !== 'goal') this.setNotice('공이 나갔어요. 다시!');
      if (phase !== 'goal') this.stage();
      this.wasInPlay = false;
      this.publish();
      return;
    }
    this.wasInPlay = phase === 'inPlay';

    const meId = snapshot.controlledPlayerId;
    const me = meId !== null ? snapshot.players[meId] : undefined;
    if (!me) return;

    const value = step.progress({ dt, snapshot, me, input: this.input, log: this.log, mem: this.mem });
    // A missed pass, a ball that rolled away: try the lesson again.
    if (step.restage && snapshot.possession.state !== 'controlled' && Math.hypot(snapshot.ball.vx, snapshot.ball.vz) < 0.5) {
      this.stalled += dt;
      if (this.stalled > STALL_SECONDS && value < 1) {
        this.setNotice('다시 해 볼까요?');
        this.stage();
      }
    } else {
      this.stalled = 0;
    }
    if (this.noticeUntil > 0 && this.log.time > this.noticeUntil) {
      this.notice = null;
      this.noticeUntil = 0;
    }
    this.lastProgress = value;
    if (value >= 1 && this.index < this.steps.length - 1) {
      this.doneFor = this.index;
      this.doneUntil = DONE_PAUSE;
    }
    this.publish();
  }

  // ---------------------------------------------------------------------------

  private next(): void {
    if (this.index >= this.steps.length - 1) return;
    this.index++;
    this.doneFor = -1;
    this.lastProgress = 0;
    this.notice = null;
    this.noticeUntil = 0;
    this.stage();
    this.publish();
  }

  private setNotice(text: string): void {
    this.notice = text;
    this.noticeUntil = this.log.time + 2.5;
  }

  /** Resets the step's bookkeeping and puts everybody where it wants them. */
  private stage(): void {
    this.mem = {};
    this.stalled = 0;
    this.log.kicks.length = 0;
    this.log.techniques.length = 0;
    this.log.passesCompleted = 0;
    const step = this.steps[this.index]!;
    const { coordinator, world, pitch } = this.runtime;
    const snapshot = coordinator.snapshot;
    const meId = snapshot.controlledPlayerId ?? world.team('home').getOutfieldPlayers()[0]!.id;
    const me = world.player(meId);
    const outfield = (side: 'home' | 'away'): Player[] => world.team(side).getOutfieldPlayers();
    const mates = outfield('home').filter((p) => p !== me);
    const foes = outfield('away');
    const L = pitch.halfLength;
    const W = pitch.halfWidth;

    // Everybody else parks out of the way first; the step then moves the ones it needs.
    mates.forEach((p, i) => p.placeAt(-L * 0.9, -W * 0.8 + i * 1.2 * W * 0.7, 0));
    foes.forEach((p, i) => p.placeAt(L * 0.9, -W * 0.8 + i * 0.5 * W, Math.PI));
    const homeKeeper = world.team('home').getGoalkeeper();
    const awayKeeper = world.team('away').getGoalkeeper();
    homeKeeper?.placeAt(-L + 1, 0, 0);
    awayKeeper?.placeAt(L - 1, 0, Math.PI);

    const scene: Scene = {
      me,
      mates,
      foes,
      halfLength: L,
      halfWidth: W,
      place: (p, x, z, facing = 0) => p.placeAt(x, z, facing),
      ball: (x, z, owner) => coordinator.stageBall(x, z, owner ? owner.id : null),
      toss: (x, z) => coordinator.stageBall(x, z, null, { vy: 5.6 }),
    };
    if (step.setup) step.setup(scene);
    else coordinator.stageBall(0, 0, null);
  }

  private publish(): void {
    const step = this.steps[this.index]!;
    this.view.show({
      index: this.index,
      total: this.steps.length,
      title: step.title,
      body: step.body,
      touchBody: step.touchBody,
      keys: step.keys,
      progress: this.doneFor === this.index ? 1 : this.lastProgress,
      done: this.doneFor === this.index,
      notice: this.notice,
      last: this.index === this.steps.length - 1,
    });
  }
}
