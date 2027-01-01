import {
  Color,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { DefaultAwayTeam, DefaultHomeTeam } from '../../application/DefaultRosters';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { MatchSnapshot } from '../../domain/models/MatchSnapshot';
import { BallView } from '../../rendering/views/BallView';
import { numberColour, rigLookFor } from '../../rendering/views/PlayerLooks';
import { RigMaterialCache } from '../../rendering/views/PlayerRig';
import { PlayerView } from '../../rendering/views/PlayerView';
import { TextureFactory } from '../../rendering/world/TextureFactory';
import { RigMaterialCache as LegacyMaterials } from './legacy/LegacyPlayerRig';
import { PlayerView as LegacyPlayerView } from './legacy/LegacyPlayerView';
import { SCENARIOS, type Scenario } from './Scenarios';

/**
 * Motion lab: replays real simulation recordings of each move and freezes the figure at
 * six instants, from the same camera, into a sheet. "before" rows use the previous
 * procedural animation, "after" rows the current figure rig.
 */

interface LabFigure {
  readonly root: Object3D;
  update(prev: MatchSnapshot, curr: MatchSnapshot, dt: number): void;
}

const DT = PhysicsConfig.fixedTimeStep;
const CELL_W = 200;
const CELL_H = 250;
const LABEL_W = 190;
const HEADER = 36;

const params = new URLSearchParams(location.search);
const group = (params.get('group') ?? 'kicks') as Scenario['group'];
const variants = (params.get('variants') ?? 'before,after').split(',') as Array<'before' | 'after'>;
const scenarios = SCENARIOS.filter((s) => s.group === group);

const sheet = document.getElementById('sheet')!;
const canvas = document.getElementById('lab') as HTMLCanvasElement;
const rows = scenarios.length * variants.length;
const width = LABEL_W + 6 * CELL_W;
const height = HEADER + rows * CELL_H;
const title = document.createElement('h1');
title.textContent = `FIVE SIDE motion sheet — ${group}`;
title.style.position = 'absolute';
sheet.append(title);
sheet.style.width = `${width}px`;
sheet.style.height = `${height}px`;

const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(width, height);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.setScissorTest(true);

const scene = new Scene();
scene.background = new Color(0x23262e);
const ground = new Mesh(new PlaneGeometry(120, 60), new MeshLambertMaterial({ color: 0x3f8f3a }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const grid = new GridHelper(120, 240, 0x63b552, 0x4ea245);
grid.position.y = 0.003;
scene.add(grid);
scene.add(new HemisphereLight(0xd6ecff, 0x5d6b3c, 1.3));
const sun = new DirectionalLight(0xfff0d6, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 30 });
scene.add(sun, sun.target);

const textures = new TextureFactory(4);
const ball = new BallView(PhysicsConfig.ball.radius);
scene.add(ball.group);
const camera = new PerspectiveCamera(30, CELL_W / CELL_H, 0.1, 100);
const target = new Vector3();

const makeFigure = (variant: 'before' | 'after', subjectId: number): LabFigure => {
  const home = subjectId < DefaultHomeTeam.players.length;
  const team = home ? DefaultHomeTeam : DefaultAwayTeam;
  const p = team.players[home ? subjectId : subjectId - DefaultHomeTeam.players.length]!;
  const look = rigLookFor(team, p);
  const leg = p.preferredFoot === 'left' ? 0 : 1;
  if (variant === 'before') {
    const ink = `#${numberColour(team, p.role === 'GK').toString(16).padStart(6, '0')}`;
    const v = new LegacyPlayerView(subjectId, { ...look, numberTexture: textures.shirtNumber(p.shirtNumber, ink) }, new LegacyMaterials(), leg);
    return { root: v.rig.root, update: (a, b, dt) => v.update(a, b, 1, dt) };
  }
  const v = new PlayerView(subjectId, look, new RigMaterialCache(), leg);
  return { root: v.rig.root, update: (a, b, dt) => v.update(a, b, 1, dt, b.ball) };
};

const label = (className: string, text: string, sub: string, top: number): void => {
  const d = document.createElement('div');
  d.className = `row-label ${className}`;
  d.style.top = `${top + CELL_H / 2 - 18}px`;
  d.textContent = text;
  const s = document.createElement('small');
  s.textContent = sub;
  d.append(s);
  sheet.append(d);
};

const tau = (text: string, left: number, top: number): void => {
  const d = document.createElement('div');
  d.className = 'tau';
  d.style.left = `${left + 4}px`;
  d.style.top = `${top + 4}px`;
  d.textContent = text;
  sheet.append(d);
};

/** `?film=<id>`: one scenario as a film. A script draws frame after frame with `labFilm(seconds)`. */
const film = params.get('film');
if (film) {
  const scenario = SCENARIOS.find((s) => s.id === film)!;
  const rec = scenario.record();
  const figure = makeFigure(variants.includes('after') ? 'after' : 'before', rec.subjectId);
  scene.add(figure.root);
  const wide = 480;
  const high = 360;
  renderer.setSize(wide, high);
  sheet.style.width = `${wide}px`;
  sheet.style.height = `${high}px`;
  title.remove();
  camera.aspect = wide / high;
  camera.updateProjectionMatrix();
  let at = 0;
  const first = rec.reference + Math.round(Number(params.get('from') ?? -0.8) / DT);
  (window as unknown as { labFilm: (seconds: number) => void }).labFilm = (seconds) => {
    const to = Math.min(rec.frames.length - 1, Math.max(1, first + Math.round(seconds / DT)));
    for (; at < to; at++) figure.update(rec.frames[at]!, rec.frames[at + 1]!, DT);
    const f = rec.frames[at]!;
    const s = f.players[rec.subjectId]!;
    ball.update(rec.frames[at - 1]!, f, 1);
    target.set(s.x, 0.85, s.z);
    if (params.has('above')) camera.position.set(s.x - 1.5, 5.2, s.z + 6.2);
    else if (params.has('front')) camera.position.set(s.x + 5.4, 1.7, s.z + 1.6);
    else camera.position.set(s.x + 0.9, 1.6, s.z + 5);
    camera.lookAt(target);
    sun.position.set(s.x - 3, 8, s.z + 4);
    sun.target.position.set(s.x, 0, s.z);
    renderer.setViewport(0, 0, wide, high);
    renderer.setScissor(0, 0, wide, high);
    renderer.render(scene, camera);
  };
}

let row = 0;
for (const scenario of film ? [] : scenarios) {
  const rec = scenario.record();
  const frames = rec.frames;
  for (const variant of variants) {
    const top = HEADER + row * CELL_H;
    label(variant, scenario.label, variant === 'before' ? 'before' : 'after', top);
    const figure = makeFigure(variant, rec.subjectId);
    scene.add(figure.root);
    const captures = scenario.instants.map((t) => Math.min(frames.length - 1, Math.max(1, rec.reference + Math.round(t / DT))));
    const last = Math.max(...captures);
    for (let i = 1; i <= last; i++) {
      figure.update(frames[i - 1]!, frames[i]!, DT);
      const col = captures.indexOf(i);
      if (col < 0) continue;
      for (let c = col; c < captures.length; c++) {
        if (captures[c] !== i) continue;
        ball.update(frames[i - 1]!, frames[i]!, 1);
        const s = frames[i]!.players[rec.subjectId]!;
        target.set(s.x, 0.8, s.z);
        if (scenario.front) camera.position.set(s.x + 5.2, 1.45, s.z);
        else camera.position.set(s.x + 0.3, 1.45, s.z + 4.4);
        camera.lookAt(target);
        sun.position.set(s.x - 3, 8, s.z + 4);
        sun.target.position.set(s.x, 0, s.z);
        const x = LABEL_W + c * CELL_W;
        const y = height - top - CELL_H;
        renderer.setViewport(x, y, CELL_W, CELL_H);
        renderer.setScissor(x, y, CELL_W, CELL_H);
        renderer.render(scene, camera);
        const t = scenario.instants[c]!;
        tau(`${t >= 0 ? '+' : ''}${t.toFixed(2)} ${scenario.referenceLabel}`, x, top);
      }
    }
    scene.remove(figure.root);
    row++;
  }
}
(window as unknown as { labDone: boolean }).labDone = true;
