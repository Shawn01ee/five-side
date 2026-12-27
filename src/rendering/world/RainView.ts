import { BufferAttribute, BufferGeometry, Color, Group, LineSegments, NormalBlending, Points, ShaderMaterial } from 'three';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';

const DROPS = 900;
const SPLASHES = 420;
const HEIGHT = 13;
const MARGIN = 5;

const DROP_VERTEX = /* glsl */ `
  attribute vec4 seed; // x, z, phase, speed factor
  attribute float end; // 0 = head of the streak, 1 = its tail
  uniform float uTime;
  uniform vec3 uArea;  // half length, height, half width
  varying float vFade;
  void main() {
    float fall = fract(seed.z + uTime * seed.w * 1.25);
    float y = uArea.y * (1.0 - fall);
    vec3 p = vec3(seed.x * uArea.x, y, seed.y * uArea.z);
    p.x += (uArea.y - y) * 0.10;                 // blown a little sideways
    p += end * vec3(-0.07, 0.72, 0.0);           // the tail trails back up the path
    vFade = 1.0 - end * 0.75;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const DROP_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vFade;
  void main() {
    gl_FragColor = vec4(uColor, uOpacity * vFade);
    #include <colorspace_fragment>
  }
`;

const SPLASH_VERTEX = /* glsl */ `
  attribute vec2 seed; // phase, rate
  uniform float uTime;
  uniform vec3 uArea;
  uniform float uPixel;
  varying float vLife;
  float hash(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    float t = seed.x * 7.0 + uTime * seed.y;
    float cycle = floor(t);
    vLife = fract(t);
    // Every cycle lands somewhere else.
    float n = seed.x * 311.7 + cycle * 17.13;
    vec3 p = vec3((hash(n) * 2.0 - 1.0) * uArea.x, 0.03 + 0.10 * sin(vLife * 3.14159), (hash(n + 4.7) * 2.0 - 1.0) * uArea.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    gl_PointSize = uPixel * (vLife < 0.5 ? 1.0 : 2.0);
  }
`;

const SPLASH_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vLife;
  void main() {
    if (vLife > 0.6) discard; // a splash is brief; the rest of the cycle is dry
    gl_FragColor = vec4(uColor, uOpacity * (1.0 - vLife / 0.6));
    #include <colorspace_fragment>
  }
`;

/**
 * Rain over the court: falling streaks and small splashes where drops land. Both live
 * entirely on the GPU (positions are a function of time), two draw calls in all, and are
 * hidden in clear weather. They never write depth, so the pixel outlines ignore them.
 */
export class RainView {
  readonly group = new Group();
  private readonly drops: ShaderMaterial;
  private readonly splashes: ShaderMaterial;
  private readonly geometries: BufferGeometry[] = [];
  private time = 0;

  constructor(pitch: PitchGeometry) {
    const area = [pitch.boardsHalfLength + MARGIN, HEIGHT, pitch.boardsHalfWidth + MARGIN];
    let state = 9176;
    const rand = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const material = (vertexShader: string, fragmentShader: string): ShaderMaterial =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        blending: NormalBlending,
        uniforms: { uTime: { value: 0 }, uArea: { value: area }, uColor: { value: new Color(0xcfe2ea) }, uOpacity: { value: 0.4 }, uPixel: { value: 1 } },
      });

    const seeds = new Float32Array(DROPS * 2 * 4);
    const ends = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const s = [rand() * 2 - 1, rand() * 2 - 1, rand(), 0.85 + rand() * 0.3];
      seeds.set(s, i * 8);
      seeds.set(s, i * 8 + 4);
      ends[i * 2 + 1] = 1;
    }
    this.drops = material(DROP_VERTEX, DROP_FRAGMENT);
    const streaks = this.geometry(DROPS * 2);
    streaks.setAttribute('seed', new BufferAttribute(seeds, 4));
    streaks.setAttribute('end', new BufferAttribute(ends, 1));
    const lines = new LineSegments(streaks, this.drops);

    const marks = new Float32Array(SPLASHES * 2);
    for (let i = 0; i < SPLASHES; i++) marks.set([rand(), 1.6 + rand() * 1.2], i * 2);
    this.splashes = material(SPLASH_VERTEX, SPLASH_FRAGMENT);
    const landing = this.geometry(SPLASHES);
    landing.setAttribute('seed', new BufferAttribute(marks, 2));
    const points = new Points(landing, this.splashes);

    for (const o of [lines, points]) {
      o.frustumCulled = false; // positions come from the shader
      o.renderOrder = 4;
      this.group.add(o);
    }
    this.group.visible = false;
  }

  set raining(on: boolean) {
    this.group.visible = on;
  }

  get raining(): boolean {
    return this.group.visible;
  }

  /** `internalHeight` keeps the splashes a constant share of the picture at any resolution. */
  update(dt: number, internalHeight: number): void {
    if (!this.group.visible) return;
    this.time += dt;
    this.drops.uniforms.uTime!.value = this.time;
    this.splashes.uniforms.uTime!.value = this.time;
    this.splashes.uniforms.uPixel!.value = Math.max(1, Math.round(internalHeight / 400));
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.drops.dispose();
    this.splashes.dispose();
  }

  private geometry(count: number): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3));
    this.geometries.push(g);
    return g;
  }
}
