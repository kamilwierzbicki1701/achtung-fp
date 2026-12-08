import type { TrailSegment } from '../shared/types.js';

export interface TrailSegmentInternal extends TrailSegment {
  createdTick: number;
}

export function pointToSegmentDistSq(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) {
    const ex = px - x1;
    const ez = pz - z1;
    return ex * ex + ez * ez;
  }
  let t = ((px - x1) * dx + (pz - z1) * dz) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = x1 + t * dx;
  const cz = z1 + t * dz;
  const ex = px - cx;
  const ez = pz - cz;
  return ex * ex + ez * ez;
}

export class SpatialGrid {
  private readonly cellSize: number;
  private cells = new Map<string, Set<number>>();
  private segments = new Map<number, TrailSegmentInternal>();
  private segCells = new Map<number, string[]>();

  constructor(cellSize = 4) {
    this.cellSize = cellSize;
  }

  private getCellKeys(x1: number, z1: number, x2: number, z2: number, pad: number): string[] {
    const minX = Math.floor((Math.min(x1, x2) - pad) / this.cellSize);
    const maxX = Math.floor((Math.max(x1, x2) + pad) / this.cellSize);
    const minZ = Math.floor((Math.min(z1, z2) - pad) / this.cellSize);
    const maxZ = Math.floor((Math.max(z1, z2) + pad) / this.cellSize);
    const keys: string[] = [];
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        keys.push(`${cx},${cz}`);
      }
    }
    return keys;
  }

  add(seg: TrailSegmentInternal): void {
    this.segments.set(seg.id, seg);
    const keys = this.getCellKeys(seg.x1, seg.z1, seg.x2, seg.z2, seg.r + 0.5);
    this.segCells.set(seg.id, keys);
    for (const key of keys) {
      let bucket = this.cells.get(key);
      if (!bucket) {
        bucket = new Set<number>();
        this.cells.set(key, bucket);
      }
      bucket.add(seg.id);
    }
  }

  remove(id: number): boolean {
    const keys = this.segCells.get(id);
    if (!keys) return false;
    for (const key of keys) {
      const bucket = this.cells.get(key);
      if (bucket) {
        bucket.delete(id);
        if (bucket.size === 0) this.cells.delete(key);
      }
    }
    this.segCells.delete(id);
    return this.segments.delete(id);
  }

  removeInRadius(
    x: number,
    z: number,
    radius: number,
    shouldKeep: (seg: TrailSegmentInternal) => boolean
  ): number[] {
    const candidates = this.queryCircle(x, z, radius);
    const erased: number[] = [];
    for (const seg of candidates) {
      if (shouldKeep(seg)) continue;
      const limit = radius + seg.r;
      if (pointToSegmentDistSq(x, z, seg.x1, seg.z1, seg.x2, seg.z2) <= limit * limit) {
        if (this.remove(seg.id)) {
          erased.push(seg.id);
        }
      }
    }
    return erased;
  }

  queryCircle(x: number, z: number, radius: number): TrailSegmentInternal[] {
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minZ = Math.floor((z - radius) / this.cellSize);
    const maxZ = Math.floor((z + radius) / this.cellSize);
    const seen = new Set<number>();
    const result: TrailSegmentInternal[] = [];
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const bucket = this.cells.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (const id of bucket) {
          if (seen.has(id)) continue;
          seen.add(id);
          const seg = this.segments.get(id);
          if (seg) result.push(seg);
        }
      }
    }
    return result;
  }

  clear(): void {
    this.cells.clear();
    this.segments.clear();
    this.segCells.clear();
  }

  getAll(): TrailSegment[] {
    return Array.from(this.segments.values()).map(({ id, playerId, color, x1, z1, x2, z2, r }) => ({
      id,
      playerId,
      color,
      x1,
      z1,
      x2,
      z2,
      r
    }));
  }
}
