import { CATEGORY_COLORS, POWERUP_MAP } from '../shared/powerups.js';
import type { PlayerNetState, PowerUpOrb, TrailSegment } from '../shared/types.js';

export class MinimapRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private trailCache: HTMLCanvasElement;
  private trailCtx: CanvasRenderingContext2D;
  private sizePx = 200;
  private dpr = 1;
  private arenaSize = 120;
  private segments = new Map<number, TrailSegment>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;

    this.trailCache = document.createElement('canvas');
    const tCtx = this.trailCache.getContext('2d');
    if (!tCtx) throw new Error('Offscreen 2D context unavailable');
    this.trailCtx = tCtx;

    this.resize(200);
  }

  resize(sizePx: number): void {
    this.sizePx = sizePx;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = sizePx * this.dpr;
    this.canvas.height = sizePx * this.dpr;
    this.canvas.style.width = `${sizePx}px`;
    this.canvas.style.height = `${sizePx}px`;

    this.trailCache.width = sizePx * this.dpr;
    this.trailCache.height = sizePx * this.dpr;
    this.redrawAllTrails();
  }

  setArenaSize(arenaSize: number): void {
    if (this.arenaSize !== arenaSize) {
      this.arenaSize = arenaSize;
      this.redrawAllTrails();
    }
  }

  clearTrails(): void {
    this.segments.clear();
    this.trailCtx.clearRect(0, 0, this.trailCache.width, this.trailCache.height);
  }

  applySegmentDeltas(newSegs: TrailSegment[], erasedIds: number[]): void {
    if (erasedIds.length > 0) {
      let changed = false;
      for (const id of erasedIds) {
        if (this.segments.delete(id)) changed = true;
      }
      for (const s of newSegs) {
        this.segments.set(s.id, s);
      }
      if (changed) {
        this.redrawAllTrails();
        return;
      }
    }

    for (const s of newSegs) {
      this.segments.set(s.id, s);
      this.drawSingleSegment(s);
    }
  }

  setFullTrails(trails: TrailSegment[]): void {
    this.segments.clear();
    for (const s of trails) {
      this.segments.set(s.id, s);
    }
    this.redrawAllTrails();
  }

  private worldToPx(v: number): number {
    const pad = 8;
    const inner = this.sizePx - pad * 2;
    const norm = (v + this.arenaSize / 2) / this.arenaSize;
    return pad + norm * inner;
  }

  private drawSingleSegment(s: TrailSegment): void {
    const tCtx = this.trailCtx;
    tCtx.save();
    tCtx.scale(this.dpr, this.dpr);
    tCtx.strokeStyle = s.color;
    tCtx.lineWidth = Math.max(1.4, (s.r * 2 * (this.sizePx - 16)) / this.arenaSize);
    tCtx.lineCap = 'round';
    tCtx.beginPath();
    tCtx.moveTo(this.worldToPx(s.x1), this.worldToPx(s.z1));
    tCtx.lineTo(this.worldToPx(s.x2), this.worldToPx(s.z2));
    tCtx.stroke();
    tCtx.restore();
  }

  private redrawAllTrails(): void {
    this.trailCtx.clearRect(0, 0, this.trailCache.width, this.trailCache.height);
    for (const s of this.segments.values()) {
      this.drawSingleSegment(s);
    }
  }

  render(
    players: PlayerNetState[],
    powerups: PowerUpOrb[],
    localPlayerId: string | null,
    noWalls: boolean,
    isBlinded: boolean
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.scale(this.dpr, this.dpr);

    // Background
    ctx.fillStyle = 'rgba(6, 10, 24, 0.88)';
    ctx.fillRect(0, 0, this.sizePx, this.sizePx);

    // Subtle grid
    const pad = 8;
    const inner = this.sizePx - pad * 2;
    ctx.strokeStyle = 'rgba(80, 130, 220, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const p = pad + (inner * i) / 4;
      ctx.beginPath();
      ctx.moveTo(p, pad);
      ctx.lineTo(p, this.sizePx - pad);
      ctx.moveTo(pad, p);
      ctx.lineTo(this.sizePx - pad, p);
      ctx.stroke();
    }

    // Cached trail layer
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.trailCache, 0, 0);
    ctx.restore();

    // Power-up orbs
    for (const orb of powerups) {
      const def = POWERUP_MAP[orb.type];
      const ox = this.worldToPx(orb.x);
      const oz = this.worldToPx(orb.z);
      ctx.fillStyle = CATEGORY_COLORS[def.category];
      ctx.beginPath();
      ctx.arc(ox, oz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Alive players
    for (const p of players) {
      if (!p.alive) continue;
      const px = this.worldToPx(p.x);
      const pz = this.worldToPx(p.z);

      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate(p.angle);

      if (p.id === localPlayerId) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(5.2, 0);
      ctx.lineTo(-3.5, -3.5);
      ctx.lineTo(-2.0, 0);
      ctx.lineTo(-3.5, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Arena border
    ctx.strokeStyle = noWalls ? '#00f5ff' : '#ff2a5f';
    ctx.lineWidth = noWalls ? 2 : 1.8;
    if (noWalls) {
      ctx.setLineDash([6, 4]);
    }
    ctx.strokeRect(pad, pad, inner, inner);
    ctx.setLineDash([]);

    // Blindness interference overlay
    if (isBlinded) {
      ctx.fillStyle = 'rgba(10, 8, 22, 0.84)';
      ctx.fillRect(0, 0, this.sizePx, this.sizePx);
      ctx.fillStyle = 'rgba(255, 50, 90, 0.28)';
      for (let i = 0; i < 14; i++) {
        const y = Math.random() * this.sizePx;
        ctx.fillRect(0, y, this.sizePx, 2);
      }
      ctx.fillStyle = '#ff4d6d';
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('ZAKŁÓCENIA MGŁY', this.sizePx / 2, this.sizePx / 2 + 4);
    }

    ctx.restore();
  }
}
