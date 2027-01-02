import { PCFShadowMap, Scene, Vector3, WebGLRenderer, type Camera, type CanvasTexture, type Object3D } from 'three';
import { QualityPresets, RenderModes, type GraphicsSettings, type PitchStyle } from '../config/GraphicsConfig';
import { PhysicsConfig } from '../config/PhysicsConfig';
import type { Weather } from '../config/WeatherConfig';
import type { IEventSubscriber } from '../domain/events/EventBus';
import type { Mark } from '../domain/models/TrainingMark';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import { PLAIN, type Manner } from '../domain/models/Manner';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { TeamSide } from '../domain/models/Types';
import { BroadcastCamera } from './BroadcastCamera';
import { DioramaCamera } from './DioramaCamera';
import { PenaltyCamera } from './PenaltyCamera';
import type { PenaltyView } from '../simulation/Penalty';
import type { IRenderPipeline } from './IRenderPipeline';
import { Lighting, type Session } from './Lighting';
import { PixelRenderPipeline } from './PixelRenderPipeline';
import { RawRenderPipeline } from './RawRenderPipeline';
import { BallView } from './views/BallView';
import { CameraShake } from './CameraShake';
import { ControlRing } from './views/ControlRing';
import { rigLookFor } from './views/PlayerLooks';
import { PlayerView } from './views/PlayerView';
import { RigMaterialCache } from './views/PlayerRig';
import { drawnAt } from './views/ShirtNumber';
import { CrowdView } from './world/CrowdView';
import { EnvironmentView } from './world/EnvironmentView';
import { GoalView } from './world/GoalView';
import { PitchView } from './world/PitchView';
import { RainView } from './world/RainView';
import { StadiumView } from './world/StadiumView';
import { TextureFactory, type BoardSign } from './world/TextureFactory';
import { ImpactBurst } from './views/ImpactBurst';
import { LandingMarker } from './views/LandingMarker';
import { TrainingMarks } from './views/TrainingMarks';


export interface ScreenPoint {
  x: number;
  y: number;
  visible: boolean;
}

/** Broadcast = the match camera; diorama = the whole stadium for menus. */
export type RenderView = 'broadcast' | 'diorama';

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  internalWidth: number;
  internalHeight: number;
}

/**
 * Draws the match. It reads simulation snapshots (previous + current) and interpolates
 * every visual; nothing here can change gameplay state. Rendering modes are swappable
 * pipelines behind IRenderPipeline.
 */
export class GameRenderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly broadcast: BroadcastCamera;
  private readonly diorama = new DioramaCamera();
  private readonly penaltyCamera = new PenaltyCamera();
  /** The user takes or faces a penalty: seen from there. Null: the match camera. */
  penalty: PenaltyView | null = null;
  private wasPenalty = false;
  private view: RenderView = 'broadcast';
  private readonly ring = new ControlRing();
  private readonly shake = new CameraShake();
  /** Who a short pass would go to: a ball-yellow ring under that teammate. */
  private readonly passTarget = new ControlRing(0.55, { rim: 0xffd23f, discOpacity: 0.18, notch: false });
  private readonly landing = new LandingMarker();
  private readonly bursts = new ImpactBurst();
  private readonly training: TrainingMarks;
  /** The training ground's gates and target, empty in a match. */
  marks: readonly Mark[] = [];
  private readonly lighting: Lighting;
  private readonly textures: TextureFactory;
  private readonly materials = new RigMaterialCache();
  private readonly boards: CanvasTexture;
  private painted = '[]';
  /** By player: the foot he put down in the frame just drawn (0 left, 1 right). What is heard is what is seen. */
  readonly landed: Array<0 | 1 | null> = [];
  private readonly pitchView: PitchView;
  private pitchStyle: PitchStyle;
  private readonly goals: GoalView;
  private readonly stadium: StadiumView;
  private readonly rain: RainView;
  private readonly environment: EnvironmentView;
  private crowd: CrowdView;
  private readonly players: PlayerView[] = [];
  private readonly ball: BallView;
  private readonly pixel: PixelRenderPipeline;
  private readonly raw = new RawRenderPipeline();
  private pipeline: IRenderPipeline;
  private settings: GraphicsSettings;
  private readonly projected = new Vector3();
  private cssWidth = 1;
  private cssHeight = 1;
  private readonly unsubscribe: Array<() => void> = [];
  private weather: Weather = 'clear';
  /** The kinds of match that have not been drawn yet, and the menu frames until the next one is rehearsed. */
  private readonly unseen: Array<readonly [Session, Weather]> = [['night', 'clear'], ['day', 'clear'], ['night', 'rain'], ['day', 'rain']];
  private untilNext = 20;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly pitch: PitchGeometry,
    teams: Readonly<Record<TeamSide, TeamSetup>>,
    settings: GraphicsSettings,
    /** How each player runs and shoots. */
    private readonly mannerOf: (p: PlayerSetup) => Manner = () => PLAIN,
  ) {
    this.settings = { ...settings };
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.info.autoReset = false;

    this.textures = new TextureFactory(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    this.lighting = new Lighting(this.scene, settings.quality, pitch);
    this.environment = new EnvironmentView(this.scene, pitch, this.textures.paving());
    this.pitchStyle = RenderModes[settings.renderMode].pitch;
    this.pitchView = new PitchView(pitch, this.textures.pitchSurface(pitch, this.pitchStyle));
    this.goals = new GoalView(pitch, this.textures.net());
    this.boards = this.textures.advertising();
    this.stadium = new StadiumView(pitch, this.boards);
    this.crowd = new CrowdView(this.stadium.seats, QualityPresets[settings.quality].crowdDensity);
    this.ball = new BallView(PhysicsConfig.ball.radius);
    this.rain = new RainView(pitch);
    this.training = new TrainingMarks(pitch.halfLength);
    this.scene.add(this.training.group, this.environment.group, this.pitchView.mesh, this.goals.group, this.stadium.group, this.crowd.group, this.ball.group, this.ring.group, this.passTarget.group, this.landing.group, this.bursts.group, this.rain.group);
    this.buildPlayers(teams);

    this.broadcast = new BroadcastCamera();
    this.pixel = new PixelRenderPipeline(this.renderer);
    this.pipeline = this.pixel;
    this.applySettings(settings);
  }

  get currentSettings(): Readonly<GraphicsSettings> {
    return this.settings;
  }

  get playerViews(): readonly PlayerView[] {
    return this.players;
  }

  get ballPosition(): Readonly<Vector3> {
    return this.ball.rendered;
  }

  setView(view: RenderView): void {
    this.view = view;
  }

  /** Day or floodlit night, dry or raining: lights, sky, lamps, turf, rain and post-process sky. */
  setSession(session: Session, weather: Weather = 'clear'): void {
    this.weather = weather;
    this.lighting.setSession(session, weather);
    this.environment.setSession(session, weather);
    this.stadium.setSession(session);
    this.pixel.setSession(session, weather);
    this.pitchView.wet = weather === 'rain';
    this.rain.raining = weather === 'rain';
  }

  /**
   * The graphics card builds its programs when it first draws something, and the picture stands still
   * while it does. So while a menu is up every kind of match is drawn once where nobody sees it, with
   * everything that otherwise only appears in the middle of play: rain, rings, bursts on the turf.
   */
  private rehearse(session: Session, weather: Weather): void {
    const before = [this.lighting.current, this.weather] as const;
    this.setSession(session, weather);
    const hidden: Object3D[] = [];
    const culled: Object3D[] = [];
    this.scene.traverse((o) => {
      if (!o.visible && !(o as { isLight?: boolean }).isLight) hidden.push(o);
      if (o.frustumCulled) culled.push(o);
    });
    for (const o of hidden) o.visible = true;
    for (const o of culled) o.frustumCulled = false;
    this.broadcast.snap({ ballX: 0, ballY: 0, ballZ: 0, ballVX: 0, ballVZ: 0, playerX: null, playerZ: null });
    this.pixel.rehearse(this.renderer, this.scene, this.broadcast.camera);
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    this.setSession(...before);
  }

  /** Who advertises beside the pitch: the first of them on every other board. None: the usual ones. */
  setBoards(own: readonly BoardSign[]): void {
    const key = JSON.stringify(own);
    if (key === this.painted) return;
    this.painted = key;
    this.textures.paintBoards(this.boards, own);
  }

  /** Rebuilds the players after the rosters were edited (kits, faces, numbers). */
  setTeams(teams: Readonly<Record<TeamSide, TeamSetup>>): void {
    for (const p of this.players) p.rig.dispose();
    this.players.length = 0;
    this.buildPlayers(teams);
    this.crowd.setTeamColours(teams.home.kit.primary, teams.away.kit.primary);
  }

  /** Visual reactions to match events (crowd, nets). Simulation is unaffected. */
  bindEvents(events: IEventSubscriber): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
    this.unsubscribe.push(
      events.on('GoalScored', (e) => {
        this.crowd.celebrate(e.scoringSide);
        this.kick(0.25);
      }),
      events.on('NetImpact', (e) => {
        this.goals.impact(e.goalSign, e.y, e.z, e.speed);
        if (e.speed > 8) this.kick(Math.min(0.4, (e.speed - 8) / 30));
      }),
      // Hard shots shake the camera in proportion to their pace.
      events.on('BallKicked', (e) => {
        if ((e.kind === 'shot' || e.kind === 'chip') && e.speed > 18) {
          this.kick(Math.min(0.6, ((e.speed - 18) / 11) * 0.6));
          this.ball.startTrail((e.speed - 16) / 12);
        } else if (e.kind === 'pass' && e.speed > 14) {
          // A fizzed pass gets a faint trail too, so its pace reads.
          this.ball.startTrail(0.3);
        }
      }),
      events.on('BallHitPost', (e) => {
        this.kick(Math.min(0.5, 0.2 + e.speed / 50));
        const b = this.ball.rendered;
        this.bursts.spawn(b.x, b.y, b.z, e.speed / 20, 0xffffff);
      }),
      events.on('ShotSaved', (e) => {
        if (e.diving && e.speed > 15) this.kick(0.15);
        const b = this.ball.rendered;
        // A parry flares brighter than a catch: the ball is coming back out.
        this.bursts.spawn(b.x, b.y, b.z, e.caught ? 0.25 : e.speed / 22, e.caught ? 0xd9f2ff : 0xfff4c2);
      }),
    );
  }

  /** Adds camera shake (ignored when the player has turned it off). */
  private kick(trauma: number): void {
    if (this.settings.screenShake) this.shake.add(trauma);
  }

  applySettings(settings: GraphicsSettings): void {
    const qualityChanged = settings.quality !== this.settings.quality;
    this.settings = { ...settings };
    if (!settings.screenShake) this.shake.reset();
    this.pipeline = settings.renderMode === 'raw' ? this.raw : this.pixel;
    const surface = RenderModes[settings.renderMode].pitch;
    if (surface !== this.pitchStyle) {
      this.pitchStyle = surface;
      this.pitchView.setSurface(this.textures.pitchSurface(this.pitch, surface));
    }
    this.pixel.applySettings(this.settings);
    this.lighting.setQuality(settings.quality);
    if (qualityChanged) {
      this.scene.remove(this.crowd.group);
      this.crowd.dispose();
      this.crowd = new CrowdView(this.stadium.seats, QualityPresets[settings.quality].crowdDensity);
      this.scene.add(this.crowd.group);
    }
    this.resize(this.cssWidth, this.cssHeight);
  }

  resize(cssWidth: number, cssHeight: number): void {
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.cssWidth, this.cssHeight, false);
    this.pixel.resize(this.cssWidth, this.cssHeight, dpr);
    this.raw.resize(this.cssWidth, this.cssHeight, dpr);
    this.broadcast.setAspect(this.pipeline.cameraAspect);
    this.diorama.setAspect(this.pipeline.cameraAspect);
  }

  /** Draws one frame from two snapshots and the interpolation factor. */
  render(prev: MatchSnapshot, curr: MatchSnapshot, alpha: number, dt: number, snapCamera = false): void {
    drawnAt.value.set(this.pipeline.internalWidth, this.pipeline.internalHeight);
    this.ball.update(prev, curr, alpha);
    for (const view of this.players) {
      view.update(prev, curr, alpha, dt, this.ball.rendered);
      this.landed[view.playerId] = view.landed;
      view.rig.root.visible = !curr.players[view.playerId]?.sentOff;
    }
    this.goals.update(dt);
    this.crowd.update(dt);
    this.rain.update(dt, this.pipeline.internalHeight);

    const controlled = curr.controlledPlayerId !== null ? this.players[curr.controlledPlayerId] : undefined;
    const scorer = curr.phase === 'goal' ? curr.players.find((p) => p.action === 'celebrate') : undefined;
    const celebration = scorer ? this.players[scorer.id]?.rendered : undefined;
    const focus = celebration ?? this.ball.rendered;
    const playerFocus = celebration ?? controlled?.rendered;
    const input = {
      ballX: focus.x,
      ballY: this.ball.rendered.y,
      ballZ: focus.z,
      ballVX: celebration ? 0 : curr.ball.vx,
      ballVZ: celebration ? 0 : curr.ball.vz,
      playerX: playerFocus?.x ?? null,
      playerZ: playerFocus?.z ?? null,
    };
    this.ring.update(controlled?.rendered.x ?? 0, controlled?.rendered.z ?? 0, controlled?.rendered.facing ?? 0, controlled !== undefined && this.view === 'broadcast');
    const target = curr.passPreviewId !== null ? this.players[curr.passPreviewId] : undefined;
    this.passTarget.update(target?.rendered.x ?? 0, target?.rendered.z ?? 0, 0, target !== undefined && this.view === 'broadcast');
    const l = curr.landing;
    this.landing.update(l.x, l.z, l.t, l.active && this.view === 'broadcast');
    this.training.update(this.marks, dt);
    this.bursts.update(dt, this.camera);

    this.renderer.info.reset();
    if (this.view === 'diorama') {
      this.diorama.setAspect(this.pipeline.cameraAspect);
      this.diorama.update(dt);
      // Distance fog is tuned for the broadcast camera; an orthographic diorama camera sits
      // far back, so fog would bury the whole stadium.
      const fog = this.scene.fog;
      this.scene.fog = null;
      this.printNumbers(this.diorama.camera, dt, snapCamera);
      this.pipeline.render(this.renderer, this.scene, this.diorama.camera);
      this.scene.fog = fog;
      if (this.unseen.length > 0 && --this.untilNext <= 0) {
        this.untilNext = 15;
        this.rehearse(...this.unseen.shift()!);
      }
      return;
    }
    this.broadcast.setAspect(this.pipeline.cameraAspect);
    // Into a penalty and out of it is a cut, as on television.
    const cut = this.wasPenalty !== (this.penalty !== null);
    this.wasPenalty = this.penalty !== null;
    if (snapCamera || cut) this.broadcast.snap(input);
    else this.broadcast.update(input, dt);
    if (cut) this.penaltyCamera.reset();
    if (this.penalty) this.penaltyCamera.update(this.penalty, this.pitch.halfLength, this.ball.rendered, this.pipeline.cameraAspect, dt);
    this.goals.openNet(this.penalty?.role === 'keeper' ? this.penalty.goalSign : null);
    // Shake is applied after the camera solved its pose (it re-solves every frame).
    this.shake.update(dt);
    const cam = this.camera;
    if (this.shake.amount > 0) {
      const o = this.shake.offset;
      cam.position.x += o.x;
      cam.position.y += o.y;
      cam.position.z += o.z;
      cam.rotateZ(o.roll);
    }
    this.printNumbers(cam, dt, snapCamera || cut);
    this.pipeline.render(this.renderer, this.scene, cam);
  }

  private printNumbers(camera: Camera, dt: number, cut: boolean): void {
    camera.updateMatrixWorld();
    for (const view of this.players) view.rig.updateNumber(camera, dt, cut);
  }

  /** What the scene is seen through now. */
  private get camera(): Camera {
    return this.view === 'diorama' ? this.diorama.camera : this.penalty ? this.penaltyCamera.camera : this.broadcast.camera;
  }

  /** World point → CSS pixel position on the canvas (for name tags). */
  project(x: number, y: number, z: number, out: ScreenPoint): ScreenPoint {
    this.projected.set(x, y, z).project(this.camera);
    out.visible = this.projected.z < 1 && Math.abs(this.projected.x) < 1.1 && Math.abs(this.projected.y) < 1.1;
    out.x = (this.projected.x * 0.5 + 0.5) * this.cssWidth;
    out.y = (-this.projected.y * 0.5 + 0.5) * this.cssHeight;
    return out;
  }

  stats(): RenderStats {
    const info = this.renderer.info.render;
    return {
      drawCalls: info.calls,
      triangles: info.triangles,
      internalWidth: this.pipeline.internalWidth,
      internalHeight: this.pipeline.internalHeight,
    };
  }

  get crowdSize(): number {
    return this.crowd.count;
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    for (const p of this.players) p.rig.dispose();
    this.materials.dispose();
    this.ball.dispose();
    this.ring.dispose();
    this.passTarget.dispose();
    this.landing.dispose();
    this.training.dispose();
    this.bursts.dispose();
    this.rain.dispose();
    this.crowd.dispose();
    this.goals.dispose();
    this.stadium.dispose();
    this.environment.dispose();
    this.pitchView.dispose();
    this.textures.dispose();
    this.pixel.dispose();
    this.raw.dispose();
    this.renderer.dispose();
  }

  private buildPlayers(teams: Readonly<Record<TeamSide, TeamSetup>>): void {
    let id = 0;
    for (const side of ['home', 'away'] as const) {
      const team = teams[side];
      for (const p of team.players) {
        const view = new PlayerView(id, rigLookFor(team, p), this.materials, p.preferredFoot === 'left' ? 0 : 1, this.mannerOf(p));
        this.players.push(view);
        this.scene.add(view.rig.root);
        id++;
      }
    }
  }
}
