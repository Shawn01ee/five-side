import {
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  type Texture,
} from 'three';
import { hash2 } from '../../domain/math/SeededRandom';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { Session } from '../Lighting';
import { GeometryBatch } from './GeometryBatch';

/** A seat the crowd can occupy, facing the pitch. */
export interface SeatSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Heading on the ground plane the spectator faces (0 = +X, PI/2 = +Z), toward the pitch. */
  readonly heading: number;
  /** 0 = main stand, 1 = end stand, 2 = dugout. */
  readonly area: 0 | 1 | 2;
}

const CONCRETE = 0x9e9890;
const CONCRETE_DARK = 0x6b6763;
const CONCRETE_LIGHT = 0xb9b2a8;
const STEP = 0xd4cdc1;
const RAIL = 0xd4cdc1;
const ROOF = 0xa9b6c2;
const STEEL = 0x7a8794;
const SEAT_COLORS = [0xb8322f, 0x2f5fae, 0xe0b43a] as const;

/**
 * An original compact five-a-side stadium: a covered main stand with tiered seating,
 * aisles, railings and a player tunnel; an open end stand; covered dugouts; advertising
 * boards; floodlight towers; a maintenance block and a scoreboard.
 *
 * Built from procedural primitives merged into a few draw calls. The near (camera) side
 * stays low so nothing hides the pitch.
 */
export class StadiumView {
  readonly group = new Group();
  readonly seats: SeatSpot[] = [];
  private readonly material = new MeshLambertMaterial({ vertexColors: true });
  private readonly boardMaterial: MeshLambertMaterial;
  private readonly lampMaterial = new MeshBasicMaterial({ vertexColors: true });
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(
    private readonly pitch: PitchGeometry,
    advertising: Texture,
  ) {
    this.boardMaterial = new MeshLambertMaterial({ map: advertising });
    const batch = new GeometryBatch(31);
    this.buildMainStand(batch);
    this.buildEndStand(batch);
    this.buildDugouts(batch);
    this.buildTunnel(batch);
    this.buildBoardsFrame(batch);
    this.buildServiceArea(batch);
    this.buildNearSide(batch);
    const mesh = batch.build(this.material);
    // Floodlight towers are tall and thin: their heads would throw large, distracting
    // blocks of shadow across the pitch, so they receive light but cast no shadows.
    const lights = new GeometryBatch(32);
    const lamps = new GeometryBatch(33);
    this.buildFloodlights(lights, lamps);
    const towers = lights.build(this.material, false, true);
    const faces = lamps.build(this.lampMaterial, false, false);
    this.group.add(mesh, towers, faces);
    this.disposables.push(mesh.geometry, towers.geometry, faces.geometry, this.material, this.boardMaterial, this.lampMaterial);
    this.setSession('day');
    this.buildAdvertising();
  }

  /** Lamp faces are unlit by day and blaze at night. */
  setSession(session: Session): void {
    this.lampMaterial.color.set(session === 'night' ? 0xffffff : 0x8a8c86);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  // ---------------------------------------------------------------------------

  private buildMainStand(b: GeometryBatch): void {
    const BW = this.pitch.boardsHalfWidth;
    const front = -(BW + 3.0); // front wall line (far side)
    const halfLength = 19;
    const rows = 6;
    const depth = 0.85;
    const rise = 0.45;
    const base = 1.2;
    const aisles = [-12.5, 0, 12.5];

    // Front wall with a darker plinth.
    b.box(halfLength * 2, base, 0.3, 0, base / 2, front, CONCRETE_LIGHT);
    b.box(halfLength * 2, 0.18, 0.32, 0, 0.09, front, CONCRETE_DARK);
    for (let k = 0; k < rows; k++) {
      const top = base + rise * (k + 1);
      const z0 = front - depth * k;
      const zc = z0 - depth / 2;
      b.box(halfLength * 2, top, depth, 0, top / 2, zc - 0.15, k % 2 === 0 ? CONCRETE : CONCRETE_LIGHT, { jitter: 0.02 });
      // Seats in coloured blocks, skipping the aisles.
      for (let x = -halfLength + 0.6; x <= halfLength - 0.6; x += 0.62) {
        if (aisles.some((a) => Math.abs(x - a) < 0.75)) continue;
        const block = Math.floor((x + halfLength) / 6.5);
        const color = SEAT_COLORS[(block + (k > 3 ? 1 : 0)) % SEAT_COLORS.length]!;
        b.box(0.5, 0.32, 0.1, x, top + 0.16, zc - 0.32, color, { jitter: 0.06 });
        b.box(0.5, 0.06, 0.34, x, top + 0.05, zc - 0.12, color, { jitter: 0.06 });
        this.seats.push({ x, y: top + 0.02, z: zc - 0.05, heading: Math.PI / 2, area: 0 });
      }
      // Aisle steps (two per tier).
      for (const a of aisles) {
        b.box(1.0, 0.04, depth / 2, a, top - rise / 2 + 0.02, zc + depth / 4 - 0.15, STEP);
        b.box(1.0, 0.04, depth / 2, a, top + 0.02, zc - depth / 4 - 0.15, STEP);
      }
    }
    const backZ = front - depth * rows - 0.2;
    const topY = base + rise * rows;
    // Back wall, side walls and roof on rear columns with braces (no pillars in front).
    b.box(halfLength * 2 + 0.6, topY + 3.2, 0.35, 0, (topY + 3.2) / 2, backZ, CONCRETE);
    for (const sx of [-1, 1]) {
      b.box(0.35, topY + 3.2, depth * rows + 0.6, sx * (halfLength + 0.2), (topY + 3.2) / 2, front - (depth * rows) / 2, CONCRETE_LIGHT);
    }
    const roofY = topY + 3.4;
    b.box(halfLength * 2 + 1.2, 0.18, depth * rows + 2.0, 0, roofY, front - (depth * rows) / 2 + 0.6, ROOF, { rotX: -0.06 });
    b.box(halfLength * 2 + 1.2, 0.5, 0.12, 0, roofY - 0.2, front + 1.65, STEEL);
    for (let x = -halfLength; x <= halfLength + 0.01; x += 6.33) {
      b.box(0.3, roofY, 0.3, x, roofY / 2, backZ - 0.3, STEEL);
      b.box(0.12, 0.12, 4.2, x, roofY - 0.6, backZ + 1.8, STEEL, { rotX: 0.35 });
    }
    // Front railing on the wall, plus aisle handrails.
    b.box(halfLength * 2, 0.05, 0.05, 0, base + 0.9, front + 0.05, RAIL, { jitter: 0 });
    for (let x = -halfLength; x <= halfLength; x += 2) b.box(0.05, 0.9, 0.05, x, base + 0.45, front + 0.05, RAIL, { jitter: 0 });
    for (const a of aisles) {
      for (const side of [-0.55, 0.55]) {
        b.box(0.05, 0.05, depth * rows, a + side, base + rise * rows * 0.5 + 0.9, front - (depth * rows) / 2, RAIL, {
          rotX: Math.atan2(rise, depth),
          jitter: 0,
        });
      }
    }
    // Access stairs up the outside of each end.
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 8; k++) {
        b.box(1.4, 0.3 * (k + 1), 0.45, sx * (halfLength + 1.2), 0.15 * (k + 1), front + 1.2 - k * 0.45, CONCRETE_LIGHT, { jitter: 0.02 });
      }
    }
  }

  private buildEndStand(b: GeometryBatch): void {
    const BL = this.pitch.boardsHalfLength;
    const front = -(BL + 1.8);
    const halfWidth = 8.5;
    const rows = 5;
    const depth = 0.85;
    const rise = 0.42;
    const base = 0.9;
    b.box(0.3, base, halfWidth * 2, front, base / 2, 0, CONCRETE_LIGHT);
    for (let k = 0; k < rows; k++) {
      const top = base + rise * (k + 1);
      const xc = front - depth * k - depth / 2;
      b.box(depth, top, halfWidth * 2, xc - 0.15, top / 2, 0, k % 2 === 0 ? CONCRETE : CONCRETE_LIGHT, { jitter: 0.02 });
      for (let z = -halfWidth + 0.6; z <= halfWidth - 0.6; z += 0.62) {
        if (Math.abs(Math.abs(z) - 4.2) < 0.7) continue;
        const color = SEAT_COLORS[(Math.floor((z + halfWidth) / 5) + 1) % SEAT_COLORS.length]!;
        b.box(0.1, 0.32, 0.5, xc - 0.32, top + 0.16, z, color, { jitter: 0.06 });
        b.box(0.34, 0.06, 0.5, xc - 0.12, top + 0.05, z, color, { jitter: 0.06 });
        this.seats.push({ x: xc - 0.05, y: top + 0.02, z, heading: 0, area: 1 });
      }
      for (const sz of [-4.2, 4.2]) b.box(depth, 0.04, 1.0, xc - 0.15, top + 0.02, sz, STEP);
    }
    const backX = front - depth * rows - 0.2;
    const topY = base + rise * rows;
    b.box(0.35, topY + 1.4, halfWidth * 2 + 0.6, backX, (topY + 1.4) / 2, 0, CONCRETE);
    for (const sz of [-1, 1]) b.box(depth * rows + 0.5, topY + 1.4, 0.35, front - (depth * rows) / 2, (topY + 1.4) / 2, sz * (halfWidth + 0.2), CONCRETE_LIGHT);
    b.box(0.05, 0.05, halfWidth * 2, front + 0.05, base + 0.9, 0, RAIL, { jitter: 0 });
    for (let z = -halfWidth; z <= halfWidth; z += 2) b.box(0.05, 0.9, 0.05, front + 0.05, base + 0.45, z, RAIL, { jitter: 0 });
  }

  private buildDugouts(b: GeometryBatch): void {
    const z = -(this.pitch.boardsHalfWidth + 1.3);
    for (const sx of [-1, 1]) {
      const x = sx * 7;
      b.box(4.6, 0.12, 1.5, x, 0.06, z, CONCRETE_DARK);
      b.box(4.6, 1.9, 0.12, x, 0.95, z - 0.7, 0xf2efe6);
      for (const ex of [-1, 1]) b.box(0.12, 1.9, 1.5, x + ex * 2.3, 0.95, z, 0xf2efe6);
      b.box(4.9, 0.1, 1.8, x, 1.95, z + 0.05, sx < 0 ? 0xb8322f : 0x2a5bd7, { rotX: -0.12 });
      b.box(4.3, 0.42, 0.42, x, 0.3, z - 0.42, 0x26324a);
      for (let i = -3; i <= 3; i++) this.seats.push({ x: x + i * 0.6, y: 0.48, z: z - 0.35, heading: Math.PI / 2, area: 2 });
    }
  }

  private buildTunnel(b: GeometryBatch): void {
    const BW = this.pitch.boardsHalfWidth;
    const z0 = -(BW + 0.6);
    const length = 2.6;
    const zc = z0 - length / 2;
    // Retractable tunnel canopy leading into the main stand.
    b.box(0.12, 2.4, length, -1.3, 1.2, zc, 0xf2efe6);
    b.box(0.12, 2.4, length, 1.3, 1.2, zc, 0xf2efe6);
    b.box(2.72, 0.14, length, 0, 2.45, zc, 0xb8322f);
    for (let i = 0; i < 4; i++) b.box(2.75, 0.06, 0.08, 0, 2.55, z0 - 0.2 - i * 0.75, 0xf2efe6, { jitter: 0 });
    b.box(2.5, 2.4, 0.1, 0, 1.2, z0 - length - 0.5, 0x1c1d22, { jitter: 0 });
    b.box(2.5, 0.06, length + 0.5, 0, 0.03, zc - 0.25, 0x2b2a2c, { jitter: 0 });
  }

  private buildBoardsFrame(b: GeometryBatch): void {
    const BL = this.pitch.boardsHalfLength;
    const BW = this.pitch.boardsHalfWidth;
    const h = 0.9;
    const t = 0.12;
    // Backs and top rails of the advertising boards.
    b.box(BL * 2 + 2 * t, h, t, 0, h / 2, -(BW + t), 0x3d3b3c, { jitter: 0 });
    b.box(BL * 2 + 2 * t, h, t, 0, h / 2, BW + t, 0x3d3b3c, { jitter: 0 });
    b.box(t, h, BW * 2, -(BL + t), h / 2, 0, 0x3d3b3c, { jitter: 0 });
    b.box(t, h, BW * 2, BL + t, h / 2, 0, 0x3d3b3c, { jitter: 0 });
  }

  private buildFloodlights(b: GeometryBatch, lamps: GeometryBatch): void {
    const x = this.pitch.boardsHalfLength + 3.2;
    const z = this.pitch.boardsHalfWidth + 3.4;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * x;
        const pz = sz * z;
        b.cylinder(0.22, 16, px, 8, pz, STEEL, 8, { jitter: 0 });
        b.cylinder(0.32, 0.8, px, 0.4, pz, CONCRETE_DARK, 8, { jitter: 0 });
        const yaw = Math.atan2(-pz, -px);
        b.box(2.6, 1.6, 0.35, px, 16.4, pz, 0x3d3b3c, { rotY: -yaw + Math.PI / 2, jitter: 0 });
        // Lamp faces (unlit by day; emissive look comes from the light palette).
        for (let i = -1; i <= 1; i++) {
          for (let j = 0; j < 2; j++) {
            const ox = Math.cos(-yaw + Math.PI / 2) * i * 0.8;
            const oz = -Math.sin(-yaw + Math.PI / 2) * i * 0.8;
            const nx = Math.cos(yaw) * 0.2;
            const nz = Math.sin(yaw) * 0.2;
            lamps.box(0.6, 0.5, 0.05, px + ox + nx, 16.0 + j * 0.65, pz + oz + nz, 0xfff4cc, { rotY: -yaw + Math.PI / 2, jitter: 0 });
          }
        }
      }
    }
  }

  private buildServiceArea(b: GeometryBatch): void {
    const BL = this.pitch.boardsHalfLength;
    // Maintenance block behind the +X goal.
    const x = BL + 5.5;
    b.box(4.5, 3.2, 6.5, x, 1.6, -6.5, 0xd4cdc1);
    b.box(4.9, 0.25, 6.9, x, 3.3, -6.5, 0x545150);
    b.box(0.08, 2.1, 1.2, x - 2.27, 1.05, -5.0, 0x6e4a2e);
    for (const wz of [-8.2, -7.0]) b.box(0.08, 0.8, 0.9, x - 2.27, 2.0, wz, 0x4a6185);
    b.box(1.2, 1.0, 1.0, x + 0.4, 3.9, -7.6, 0x84807a);
    // Scoreboard on two legs, facing the pitch.
    const sx = BL + 4.2;
    for (const lz of [2.6, 6.4]) b.box(0.25, 4.6, 0.25, sx, 2.3, lz, STEEL, { jitter: 0 });
    b.box(0.4, 2.2, 5.0, sx, 5.2, 4.5, 0x1c1d22, { jitter: 0 });
    b.box(0.05, 0.4, 1.4, sx - 0.23, 5.7, 3.4, 0xd23b33, { jitter: 0 });
    b.box(0.05, 0.4, 1.4, sx - 0.23, 5.7, 5.6, 0x2a5bd7, { jitter: 0 });
    b.box(0.05, 0.6, 3.6, sx - 0.23, 4.8, 4.5, 0xe0b43a, { jitter: 0 });
    // Kit bins and benches around the paved area.
    for (let i = 0; i < 4; i++) b.box(0.6, 0.8, 0.6, BL + 2.6, 0.4, -12 + i * 0.8, 0x2f5a2a, { jitter: 0.08 });
  }

  private buildNearSide(b: GeometryBatch): void {
    const BW = this.pitch.boardsHalfWidth;
    const BL = this.pitch.boardsHalfLength;
    // Low perimeter railing and a paved walkway: nothing tall on the camera side.
    const z = BW + 2.2;
    b.box(BL * 2 + 6, 0.06, 0.06, 0, 1.0, z, RAIL, { jitter: 0 });
    b.box(BL * 2 + 6, 0.06, 0.06, 0, 0.55, z, RAIL, { jitter: 0 });
    for (let x = -BL - 3; x <= BL + 3; x += 2.5) b.box(0.07, 1.0, 0.07, x, 0.5, z, RAIL, { jitter: 0 });
    // Benches for the coaching staff and photographers' stools near the corners.
    for (const sx of [-1, 1]) {
      b.box(1.8, 0.45, 0.5, sx * (BL - 2), 0.22, BW + 1.0, 0x8f6440);
      b.box(0.4, 0.5, 0.4, sx * (BL - 4.5), 0.25, BW + 0.9, 0x3d3b3c);
    }
    for (let i = 0; i < 12; i++) {
      const hx = (hash2(i, 3, 5) - 0.5) * 2 * (BL + 2);
      b.box(0.3, 0.25, 0.3, hx, 0.12, BW + 1.6 + hash2(i, 4, 5) * 0.4, 0xe07b39, { jitter: 0.1 });
    }
  }

  /** Inward-facing sponsor panels on the board line. */
  private buildAdvertising(): void {
    const BL = this.pitch.boardsHalfLength;
    const BW = this.pitch.boardsHalfWidth;
    const h = 0.9;
    const stripLength = 48; // metres covered by one texture repeat
    const make = (length: number, x: number, z: number, rotY: number, offset: number): void => {
      const g = new PlaneGeometry(length, h);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (length / stripLength) + offset);
      const m = new Mesh(g, this.boardMaterial);
      m.position.set(x, h / 2, z);
      m.rotation.y = rotY;
      m.receiveShadow = true;
      this.group.add(m);
      this.disposables.push(g);
    };
    make(BL * 2, 0, -BW - 0.05, 0, 0);
    make(BL * 2, 0, BW + 0.05, Math.PI, 0.37);
    make(BW * 2, -BL - 0.05, 0, Math.PI / 2, 0.61);
    make(BW * 2, BL + 0.05, 0, -Math.PI / 2, 0.13);
  }
}
