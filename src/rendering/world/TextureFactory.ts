import { CanvasTexture, ClampToEdgeWrapping, NearestFilter, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { hash2 } from '../../domain/math/SeededRandom';
import { clamp, smoothstep } from '../../domain/math/Vec';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { PitchStyle } from '../../config/GraphicsConfig';

/** What is painted on one advertising board. */
export interface BoardSign {
  readonly text: string;
  readonly bg: string;
  readonly fg: string;
}
/** Fictional sponsors for the advertising boards. */
const SPONSORS: readonly BoardSign[] = [
  { text: 'PIXEL COLA', bg: '#b8322f', fg: '#f2efe6' },
  { text: 'FIVE SIDE', bg: '#1d3a8f', fg: '#ffd08a' },
  { text: 'HANPAN MART', bg: '#e0b43a', fg: '#1c1d22' },
  { text: 'NORTH ROAD BANK', bg: '#26324a', fg: '#bfe0f5' },
  { text: 'KICK RADIO 98.1', bg: '#f2efe6', fg: '#b8322f' },
  { text: 'TURFTECH', bg: '#2a6b2c', fg: '#f2efe6' },
  { text: 'SUNNY BREW', bg: '#e07b39', fg: '#1c1d22' },
  { text: 'BOXBUY', bg: '#2a5bd7', fg: '#ffffff' },
];

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];

/** Smooth value noise in 0–1 (bilinear over a hashed lattice). */
const valueNoise = (x: number, y: number, seed: number): number => {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
};

/**
 * Seeded procedural canvas textures. The same seed always produces the same turf, so
 * nothing changes between frames or sessions.
 */
/** 3×5 pixel digits for shirt numbers. */
export const PIXEL_DIGITS: readonly (readonly string[])[] = [
  ['###', '#.#', '#.#', '#.#', '###'],
  ['.#.', '##.', '.#.', '.#.', '###'],
  ['###', '..#', '###', '#..', '###'],
  ['###', '..#', '.##', '..#', '###'],
  ['#.#', '#.#', '###', '..#', '..#'],
  ['###', '#..', '###', '..#', '###'],
  ['###', '#..', '###', '#.#', '###'],
  ['###', '..#', '..#', '.#.', '.#.'],
  ['###', '#.#', '###', '#.#', '###'],
  ['###', '#.#', '###', '..#', '###'],
];

/** The digits of a shirt number (1–99; anything else is clamped into range). */
export const shirtDigits = (value: number): number[] =>
  String(Math.min(99, Math.max(0, Math.round(value)))).split('').map(Number);

/** Texels of a shirt number: 3 per digit, 1 between digits, 5 high. */
export const shirtNumberSize = (digits: number): { width: number; height: number } => ({ width: digits * 4 - 1, height: 5 });

export class TextureFactory {
  private readonly created: Texture[] = [];

  constructor(
    private readonly maxAnisotropy: number,
    private readonly seed = 7,
  ) {}

  /** The playing surface in the given style (see `PitchStyle`). */
  pitchSurface(pitch: PitchGeometry, style: PitchStyle): CanvasTexture {
    return style === 'mowed' ? this.mowed(pitch) : this.turf(pitch);
  }

  /**
   * Grass mowed in two directions: a soft checkerboard of four close olive tones, faint
   * blade texture and no wear, under crisp markings (the "Wide Classic" look).
   */
  mowed(pitch: PitchGeometry, pixelsPerMetre = 40): CanvasTexture {
    const BL = pitch.boardsHalfLength;
    const BW = pitch.boardsHalfWidth;
    const L = pitch.halfLength;
    const W = pitch.halfWidth;
    const width = Math.round(BL * 2 * pixelsPerMetre);
    const height = Math.round(BW * 2 * pixelsPerMetre);
    const canvas = this.canvas(width, height);
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(width, height);
    const data = image.data;
    const grass = rgb(0x7b9a45);
    const runOff = rgb(0x617d37);
    const square = 4; // metres per mowing pass
    for (let py = 0; py < height; py++) {
      const z = py / pixelsPerMetre - BW;
      for (let px = 0; px < width; px++) {
        const x = px / pixelsPerMetre - BL;
        const inside = Math.abs(x) <= L + 0.6 && Math.abs(z) <= W + 0.6;
        const base = inside ? grass : runOff;
        // Lengthwise passes are the stronger pattern, the crosswise ones softer.
        const along = Math.floor((x + L) / square) % 2 === 0 ? 1.07 : 0.93;
        const across = Math.floor((z + W) / square) % 2 === 0 ? 1.03 : 0.97;
        const drift = 0.97 + 0.06 * valueNoise(x * 0.3, z * 0.3, this.seed);
        const blade = 0.98 + 0.04 * hash2(px >> 1, py, this.seed + 1);
        const f = (inside ? along * across : 1) * drift * blade;
        const i = (py * width + px) * 4;
        data[i] = clamp(base[0] * f, 0, 255);
        data[i + 1] = clamp(base[1] * f, 0, 255);
        data[i + 2] = clamp(base[2] * f, 0, 255);
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    this.drawMarkings(ctx, pitch, pixelsPerMetre);
    const tex = this.track(new CanvasTexture(canvas));
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.wrapS = ClampToEdgeWrapping;
    tex.wrapT = ClampToEdgeWrapping;
    return tex;
  }

  /** Striped artificial turf with grass flecks, wear and futsal markings. */
  turf(pitch: PitchGeometry, pixelsPerMetre = 40): CanvasTexture {
    const BL = pitch.boardsHalfLength;
    const BW = pitch.boardsHalfWidth;
    const L = pitch.halfLength;
    const W = pitch.halfWidth;
    const width = Math.round(BL * 2 * pixelsPerMetre);
    const height = Math.round(BW * 2 * pixelsPerMetre);
    const canvas = this.canvas(width, height);
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(width, height);
    const data = image.data;

    const stripeA = rgb(0x4ea245);
    const stripeB = rgb(0x429639);
    const runOff = rgb(0x3a8434);
    const worn = rgb(0x8f9e4c);
    const wearSpots = [
      { x: L - 1.6, z: 0, r: 3.4 },
      { x: -L + 1.6, z: 0, r: 3.4 },
      { x: 0, z: 0, r: 2.4 },
      { x: L - 6, z: 0, r: 1.3 },
      { x: -L + 6, z: 0, r: 1.3 },
    ];
    const stripeWidth = 2.5;

    for (let py = 0; py < height; py++) {
      const z = py / pixelsPerMetre - BW;
      for (let px = 0; px < width; px++) {
        const x = px / pixelsPerMetre - BL;
        const inside = Math.abs(x) <= L && Math.abs(z) <= W;
        let base = runOff;
        if (inside) base = Math.floor((x + L) / stripeWidth) % 2 === 0 ? stripeA : stripeB;
        let r = base[0];
        let g = base[1];
        let b = base[2];

        // Wear: dry, yellowed patches with an irregular noisy edge.
        let wear = 0;
        for (const spot of wearSpots) {
          const d = Math.hypot((x - spot.x) * 0.9, z - spot.z);
          wear = Math.max(wear, smoothstep(spot.r, spot.r * 0.25, d));
        }
        if (wear > 0) {
          const n = valueNoise(x * 1.6, z * 1.6, this.seed + 3);
          const w = clamp(wear * (0.35 + 0.9 * n) - 0.25, 0, 0.85);
          r += (worn[0] - r) * w;
          g += (worn[1] - g) * w;
          b += (worn[2] - b) * w;
        }

        // Large-scale colour drift and pixel-scale blades.
        const drift = 0.94 + 0.12 * valueNoise(x * 0.35, z * 0.35, this.seed);
        const h = hash2(px, py, this.seed);
        let blade = 0.95 + 0.1 * hash2(px >> 1, py, this.seed + 1);
        if (h < 0.035) blade *= 0.8;
        else if (h > 0.978) blade *= 1.14;
        const f = drift * blade;
        const i = (py * width + px) * 4;
        data[i] = clamp(r * f, 0, 255);
        data[i + 1] = clamp(g * f, 0, 255);
        data[i + 2] = clamp(b * f, 0, 255);
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    this.drawMarkings(ctx, pitch, pixelsPerMetre);

    const tex = this.track(new CanvasTexture(canvas));
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.wrapS = ClampToEdgeWrapping;
    tex.wrapT = ClampToEdgeWrapping;
    return tex;
  }

  private drawMarkings(ctx: CanvasRenderingContext2D, pitch: PitchGeometry, ppm: number): void {
    const BL = pitch.boardsHalfLength;
    const BW = pitch.boardsHalfWidth;
    const L = pitch.halfLength;
    const W = pitch.halfWidth;
    const gw = pitch.goalHalfWidth;
    const X = (x: number): number => (x + BL) * ppm;
    const Z = (z: number): number => (z + BW) * ppm;
    const R = (m: number): number => m * ppm;

    ctx.strokeStyle = '#f2efe6';
    ctx.fillStyle = '#f2efe6';
    ctx.lineWidth = R(0.08);
    ctx.lineCap = 'butt';

    const line = (x1: number, z1: number, x2: number, z2: number): void => {
      ctx.beginPath();
      ctx.moveTo(X(x1), Z(z1));
      ctx.lineTo(X(x2), Z(z2));
      ctx.stroke();
    };
    const dot = (x: number, z: number, r: number): void => {
      ctx.beginPath();
      ctx.arc(X(x), Z(z), R(r), 0, Math.PI * 2);
      ctx.fill();
    };

    ctx.strokeRect(X(-L), Z(-W), R(2 * L), R(2 * W));
    line(0, -W, 0, W);
    ctx.beginPath();
    ctx.arc(X(0), Z(0), R(pitch.centreCircleRadius), 0, Math.PI * 2);
    ctx.stroke();
    dot(0, 0, 0.1);

    const pr = pitch.penaltyAreaRadius;
    for (const s of [1, -1] as const) {
      const gx = s * L;
      // Futsal penalty area: quarter circles around each post joined by a straight line.
      ctx.beginPath();
      if (s === 1) ctx.arc(X(gx), Z(gw), R(pr), Math.PI / 2, Math.PI);
      else ctx.arc(X(gx), Z(gw), R(pr), Math.PI / 2, 0, true);
      ctx.stroke();
      ctx.beginPath();
      if (s === 1) ctx.arc(X(gx), Z(-gw), R(pr), Math.PI, Math.PI * 1.5);
      else ctx.arc(X(gx), Z(-gw), R(pr), 0, -Math.PI / 2, true);
      ctx.stroke();
      line(gx - s * pr, -gw, gx - s * pr, gw);
      dot(gx - s * pitch.penaltyMarkDistance, 0, 0.08);
      dot(gx - s * pitch.secondPenaltyMarkDistance, 0, 0.08);
      // 5 m marks for defenders at corners, outside the goal line.
      for (const sz of [1, -1]) line(gx, sz * (W - 5), gx + s * 0.4, sz * (W - 5));
    }
    // Corner arcs.
    const cr = pitch.cornerArcRadius;
    ctx.beginPath();
    ctx.arc(X(L), Z(W), R(cr), Math.PI, Math.PI * 1.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X(-L), Z(W), R(cr), Math.PI * 1.5, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X(L), Z(-W), R(cr), Math.PI / 2, Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(X(-L), Z(-W), R(cr), 0, Math.PI / 2);
    ctx.stroke();
    // Substitution zones and technical areas in front of the far-side dugouts.
    for (const sx of [1, -1]) {
      line(sx * 5, -W, sx * 5, -W - 0.8);
      line(sx * 10, -W, sx * 10, -W - 0.8);
    }
    ctx.setLineDash([R(0.3), R(0.25)]);
    ctx.lineWidth = R(0.05);
    for (const sx of [1, -1]) ctx.strokeRect(X(sx === 1 ? 3 : -11), Z(-W - 1.6), R(8), R(1.0));
    ctx.setLineDash([]);
  }

  /** Square concrete paving for the surroundings (repeating). */
  paving(): CanvasTexture {
    const size = 256;
    const canvas = this.canvas(size, size);
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(size, size);
    const tile = 64;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const tx = Math.floor(x / tile);
        const ty = Math.floor(y / tile);
        const grout = x % tile < 3 || y % tile < 3;
        const tone = 0.9 + 0.12 * hash2(tx, ty, this.seed + 11);
        const n = 0.94 + 0.08 * hash2(x, y, this.seed + 12);
        const base = grout ? 0x8a857e : 0xb4ada2;
        const [r, g, b] = rgb(base);
        const f = grout ? n : tone * n;
        const i = (y * size + x) * 4;
        image.data[i] = clamp(r * f, 0, 255);
        image.data[i + 1] = clamp(g * f, 0, 255);
        image.data[i + 2] = clamp(b * f, 0, 255);
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const tex = this.track(new CanvasTexture(canvas));
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  /** One long strip of sponsor panels; boards repeat it around the pitch. */
  advertising(): CanvasTexture {
    const tex = this.track(new CanvasTexture(this.canvas(320 * SPONSORS.length, 48)));
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    this.paintBoards(tex, []);
    return tex;
  }

  /** Paints the boards again: `own` sponsors first, every other one the first of them, and the usual ones where there is room. */
  paintBoards(tex: CanvasTexture, own: readonly BoardSign[]): void {
    const canvas = tex.image as HTMLCanvasElement;
    const height = canvas.height;
    const panel = canvas.width / SPONSORS.length;
    const ctx = canvas.getContext('2d')!;
    const [main, ...others] = own;
    const signs = SPONSORS.map((usual, i) => (main && i % 2 === 0 ? main : others[(i - 1) / 2] ?? usual));
    signs.forEach((s, i) => {
      const x = i * panel;
      ctx.fillStyle = s.bg;
      ctx.fillRect(x, 0, panel, height);
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(x, height - 6, panel, 6);
      ctx.fillStyle = s.fg;
      ctx.font = 'bold 30px "Arial Black", Arial, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.text, x + panel / 2, height / 2 - 1, panel - 24);
    });
    tex.needsUpdate = true;
  }

  /** Alpha-tested square mesh for goal nets. */
  net(): CanvasTexture {
    const size = 64;
    const cell = 8;
    const canvas = this.canvas(size, size);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#f2efe6';
    for (let i = 0; i < size; i += cell) {
      ctx.fillRect(i, 0, 1.5, size);
      ctx.fillRect(0, i, size, 1.5);
    }
    const tex = this.track(new CanvasTexture(canvas));
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = RepeatWrapping;
    tex.wrapT = RepeatWrapping;
    return tex;
  }

  /**
   * Shirt number for the back of a jersey, in a 3×5 pixel font: one texel per art pixel,
   * sampled nearest with no mipmaps, so the digits stay solid when the shirt is only a
   * few pixels wide instead of blurring away. The canvas is exactly as wide as the digits
   * (`shirtNumberSize`), so the rig sizes the patch from it.
   */
  shirtNumber(value: number, color: string): CanvasTexture {
    const digits = shirtDigits(value);
    const { width, height } = shirtNumberSize(digits.length);
    const canvas = this.canvas(width, height);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = color;
    digits.forEach((d, i) => {
      const rows = PIXEL_DIGITS[d]!;
      rows.forEach((row, y) => {
        for (let x = 0; x < 3; x++) if (row[x] === '#') ctx.fillRect(i * 4 + x, y, 1, 1);
      });
    });
    const tex = this.track(new CanvasTexture(canvas));
    tex.colorSpace = SRGBColorSpace;
    tex.magFilter = NearestFilter;
    tex.minFilter = NearestFilter;
    tex.generateMipmaps = false;
    return tex;
  }

  dispose(): void {
    for (const t of this.created) t.dispose();
    this.created.length = 0;
  }

  private canvas(width: number, height: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }

  private track<T extends Texture>(t: T): T {
    this.created.push(t);
    return t;
  }
}
