import { Matrix4, MeshLambertMaterial, Vector2, Vector3, type Camera, type Group } from 'three';
import { PIXEL_DIGITS, shirtDigits } from '../world/TextureFactory';
import { TONE_COUNT, paintInTones, tonesFromTo, tonesOf } from './ToneMaterial';

/** Size of the picture the players are drawn into, in art pixels. Set by the renderer. */
export const drawnAt = { value: new Vector2(640, 360) };

/** A back number: which, and in what colour. */
export interface BackNumber {
  readonly value: number;
  readonly ink: number;
}

/** A "1" as it is printed on shirts, without a foot: 10 to 19 have to fit between the shoulder blades. */
const ONE: readonly string[] = ['.#', '##', '.#', '.#', '.#'];

/** The dots of a number: five rows from the top down, and the same as bits (the leftmost dot is the highest). */
export const dotsOf = (value: number): { readonly width: number; readonly rows: readonly string[]; readonly bits: readonly number[] } => {
  const digits = shirtDigits(value).map((d) => (d === 1 ? ONE : PIXEL_DIGITS[d]!));
  const rows = [0, 1, 2, 3, 4].map((y) => digits.map((d) => d[y]!).join('.'));
  return { width: rows[0]!.length, rows, bits: rows.map((r) => parseInt(r.replace(/#/g, '1').replace(/\./g, '0'), 2)) };
};

/** Where the number is (m, for a 1.8 m player, in the chest's own frame): how far back the cloth is there, how high, and half the width of the back. */
const SPOT = { behind: 0.107, up: 0.085, half: 0.175 } as const;
/** Largest size of one dot (m). Never less than one art pixel, so in play the number is as small as it can be read. */
const DOT = 0.034;

/**
 * When a number can be read, by how squarely his back is turned to the camera (1 = straight at it).
 * The chest swings with every stride, so the way it points is averaged over about one (`settle`), the
 * number goes later than it comes (`from`, `until`), stays for a moment (`hold`), and comes and goes
 * as a dye does (`fade`) instead of being switched.
 */
const READABLE = { from: 0.43, until: 0.27, twoDigits: 0.12, settle: 0.22, hold: 0.4, fade: 0.18, room: 1.5, squeeze: 1.1 } as const;

/** Decides whether one back number shows. Apart from the drawing, so that it can be tested. */
export class NumberSight {
  /** How much of the dye shows, 0 to 1. */
  amount = 0;
  private facing = 0;
  private on = false;
  private since = 0;
  private fresh = true;

  /** From here on nothing is known: the next look decides at once. */
  reset(): void {
    this.fresh = true;
  }

  /** `facing`: see `READABLE`. `over`: how many art pixels the number is wider than the back. */
  look(facing: number, wide: boolean, over: (facing: number) => number, dt: number): void {
    const r = READABLE;
    this.facing = this.fresh ? facing : this.facing + (facing - this.facing) * (1 - Math.exp(-dt / r.settle));
    this.since += dt;
    const limit = (this.on && !this.fresh ? r.until : r.from) + (wide ? r.twoDigits : 0);
    const wanted = this.facing > limit && over(this.facing) < r.room + (this.on && !this.fresh ? r.squeeze : 0);
    if (wanted !== this.on && (this.fresh || this.since >= r.hold)) {
      this.on = wanted;
      this.since = 0;
    }
    const step = this.fresh ? 1 : dt / r.fade;
    this.amount = this.on ? Math.min(1, this.amount + step) : Math.max(0, this.amount - step);
    this.fresh = false;
  }
}

const VERTEX = /* glsl */ `
  uniform mat4 uChest;
  uniform vec3 uSpot;
  uniform float uWide;
  uniform vec2 uDrawnAt;
  uniform float uShow;
  flat varying vec4 vPrint; // middle of the number (art pixels), and which way is up along the back
  flat varying float vUnit; // art pixels to a dot, 0 when the number does not show
  varying float vBehind;    // in front of (-) or behind (+) the middle of the body
  vec2 pixelOf(vec3 p) {
    vec4 c = projectionMatrix * viewMatrix * uChest * vec4(p, 1.0);
    return (c.xy / c.w * 0.5 + 0.5) * uDrawnAt;
  }
  void main() {`;

/** The number sits on the cloth of the back: it goes round the side with the shirt, a hand's breadth over the seam and no further. */
const PLACE = /* glsl */ `
  #include <project_vertex>
  vec3 cloth = vec3(-uSpot.x, uSpot.y, 0.0);
  vec4 spot = uChest * vec4(cloth, 1.0);
  vec3 backward = normalize(mat3(uChest) * vec3(-1.0, 0.0, 0.0));
  vBehind = dot((modelMatrix * vec4(transformed, 1.0)).xyz - (uChest * vec4(0.0, uSpot.y, 0.0, 1.0)).xyz, backward);
  float facing = dot(backward, normalize(cameraPosition - spot.xyz));
  float perMetre = projectionMatrix[1][1] * uDrawnAt.y * 0.5 / max((projectionMatrix * viewMatrix * spot).w, 0.01);
  float unit = max(1.0, floor(perMetre * ${DOT}));
  vec2 middle = pixelOf(cloth);
  vec2 up = normalize(pixelOf(cloth + vec3(0.0, 0.1, 0.0)) - middle + vec2(0.0, 1e-4));
  vec2 right = vec2(up.y, -up.x);
  float half_ = perMetre * length(vec2(uSpot.z * facing, uSpot.x * sqrt(max(0.0, 1.0 - facing * facing))));
  float aside = dot(middle - pixelOf(vec3(0.0, uSpot.y, 0.0)), right);
  float room = max(0.0, half_ - uWide * unit * 0.5);
  vPrint = vec4(middle + right * (clamp(aside, -room, room) - aside), up);
  vUnit = uShow > 0.0 ? unit : 0.0;
`;

const READ = /* glsl */ `
  uniform vec3 uInk[${TONE_COUNT}];
  uniform float uWide;
  uniform float uShow;
  uniform int uRows[5];
  flat varying vec4 vPrint;
  flat varying float vUnit;
  varying float vBehind;
  bool printed() {
    if (vUnit < 0.5 || vBehind < -0.05) return false;
    vec2 up = vPrint.zw;
    bool upright = abs(up.y) >= abs(up.x);
    vec2 size = vec2(uWide, 5.0) * vUnit;
    vec2 box = upright ? size : size.yx;
    // From the middle of the number, which is put where its dots fall on whole art pixels.
    vec2 p = gl_FragCoord.xy - (floor(vPrint.xy - box * 0.5 + 0.5) + box * 0.5);
    // On a man lying down the number lies down too. Seen close up it also leans with his back; where a dot
    // is a single art pixel it stays straight, or a 9 could be taken for an S.
    vec2 at = upright ? sign(up.y) * p : sign(up.x) * vec2(-p.y, p.x);
    float lean = upright ? up.x / up.y : -up.y / up.x;
    if (vUnit > 1.5) at.x -= floor(at.y * lean * 0.8 + 0.5);
    ivec2 cell = ivec2(floor((at + size * 0.5) / vUnit));
    if (cell.x < 0 || cell.y < 0 || cell.x >= int(uWide) || cell.y > 4) return false;
    return ((uRows[4 - cell.y] >> (int(uWide) - 1 - cell.x)) & 1) == 1;
  }
  void main() {`;

const SPOT_NOW = new Vector3();
const BACKWARD = new Vector3();
const TO_CAMERA = new Vector3();

/**
 * A shirt with its back number in the cloth itself: the number is a colour of the shirt's own surface, so
 * it is lit and shaded with it, arms and hair cover it, and it turns and leans with the back. Its dots
 * always fall on whole art pixels, so a digit never breaks up while he runs. One to a player.
 */
export class PrintedShirt {
  readonly material = new MeshLambertMaterial();
  private readonly uniforms = {
    uChest: { value: new Matrix4() }, uSpot: { value: new Vector3() }, uWide: { value: 3 },
    uTones: { value: tonesOf(0xffffff) }, uInk: { value: tonesOf(0) }, uRows: { value: [0, 0, 0, 0, 0] }, uDrawnAt: drawnAt, uShow: { value: 1 },
  };
  private readonly sight = new NumberSight();
  private chest: Group | null = null;

  constructor() {
    this.material.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace('void main() {', VERTEX).replace('#include <project_vertex>', PLACE);
      paintInTones(s, `\n        if (printed()) ${tonesFromTo('uTones', 'uInk', 'uShow')}`);
      s.fragmentShader = s.fragmentShader.replace('void main() {', READ);
    };
    this.material.customProgramCacheKey = () => 'shirt-number';
  }

  /** Dyes the cloth and prints the number on the back of this chest. `scale`: his height over 1.8 m. */
  dress(cloth: number, number: BackNumber, chest: Group, scale: number): void {
    const u = this.uniforms;
    const { width, bits } = dotsOf(number.value);
    this.material.color.set(cloth);
    u.uChest.value = chest.matrixWorld;
    u.uSpot.value.set(SPOT.behind * scale, SPOT.up * scale, SPOT.half * scale);
    u.uWide.value = width;
    u.uTones.value = tonesOf(cloth);
    u.uInk.value = tonesOf(number.ink);
    u.uRows.value = [...bits];
    u.uShow.value = 1;
    this.chest = chest;
    this.sight.reset();
  }

  /** Once a frame, before it is drawn. `cut`: the picture has nothing to do with the last one. */
  update(camera: Camera, dt: number, cut: boolean): void {
    const u = this.uniforms;
    if (!this.chest) return;
    if (cut) this.sight.reset();
    this.chest.updateWorldMatrix(true, false);
    const spot = SPOT_NOW.set(-u.uSpot.value.x, u.uSpot.value.y, 0).applyMatrix4(this.chest.matrixWorld);
    const backward = BACKWARD.setFromMatrixColumn(this.chest.matrixWorld, 0).normalize().negate();
    const facing = backward.dot(TO_CAMERA.setFromMatrixPosition(camera.matrixWorld).sub(spot).normalize());
    // As in the shader: art pixels to a metre there, and to a dot.
    const m = camera.projectionMatrix.elements;
    const depth = m[11]! * spot.applyMatrix4(camera.matrixWorldInverse).z + m[15]!;
    const perMetre = (m[5]! * drawnAt.value.y * 0.5) / Math.max(depth, 0.01);
    const unit = Math.max(1, Math.floor(perMetre * DOT));
    const { x: behind, z: half } = u.uSpot.value;
    const over = (f: number): number => u.uWide.value * unit - 2 * perMetre * Math.hypot(half * f, behind * Math.sqrt(Math.max(0, 1 - f * f)));
    this.sight.look(facing, u.uWide.value > 3.5, over, dt);
    u.uShow.value = this.sight.amount;
  }
}
