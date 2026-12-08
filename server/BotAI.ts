import type { PowerUpOrb } from '../shared/types.js';
import { POWERUP_MAP } from '../shared/powerups.js';
import { pointToSegmentDistSq, SpatialGrid } from './SpatialGrid.js';

export interface BotInput {
  left: boolean;
  right: boolean;
  jump: boolean;
}

export interface BotContext {
  id: string;
  x: number;
  y: number;
  z: number;
  angle: number;
  speed: number;
  radius: number;
  jumpCharges: number;
  hasGhost: boolean;
  hasEraser: boolean;
  hasSquare: boolean;
  hasReverse: boolean;
  noWalls: boolean;
  halfArena: number;
  tick: number;
  selfGraceTicks: number;
  powerups: PowerUpOrb[];
  grid: SpatialGrid;
}

const RAY_ANGLES = [-1.25, -0.85, -0.5, -0.22, 0, 0.22, 0.5, 0.85, 1.25];

function normalizeAngle(a: number): number {
  let res = a;
  while (res > Math.PI) res -= Math.PI * 2;
  while (res < -Math.PI) res += Math.PI * 2;
  return res;
}

export class BotAI {
  private jitterOffset = new Map<string, number>();
  private reverseDelayUntil = new Map<string, number>();
  private wasReversed = new Map<string, boolean>();
  private lastSquareActionTick = new Map<string, number>();

  reset(): void {
    this.jitterOffset.clear();
    this.reverseDelayUntil.clear();
    this.wasReversed.clear();
    this.lastSquareActionTick.clear();
  }

  computeInput(ctx: BotContext): BotInput {
    // Track reverse confusion briefly so reverse_others works on bots too
    const prevRev = this.wasReversed.get(ctx.id) ?? false;
    if (ctx.hasReverse && !prevRev) {
      this.reverseDelayUntil.set(ctx.id, ctx.tick + 22); // ~0.36s confusion
    }
    this.wasReversed.set(ctx.id, ctx.hasReverse);

    if (ctx.tick % 25 === 0) {
      this.jitterOffset.set(ctx.id, (Math.random() - 0.5) * 0.25);
    }

    const lookAhead = Math.max(12, ctx.speed * 0.95);
    const stepSize = 1.15;
    const raysDist: number[] = [];

    for (let rIdx = 0; rIdx < RAY_ANGLES.length; rIdx++) {
      const rayAngle = ctx.angle + RAY_ANGLES[rIdx];
      const cos = Math.cos(rayAngle);
      const sin = Math.sin(rayAngle);
      let clearDist = lookAhead;

      if (!ctx.hasGhost) {
        for (let d = 1.2; d <= lookAhead; d += stepSize) {
          const rx = ctx.x + cos * d;
          const rz = ctx.z + sin * d;

          if (!ctx.noWalls) {
            if (Math.abs(rx) >= ctx.halfArena - ctx.radius - 0.6 || Math.abs(rz) >= ctx.halfArena - ctx.radius - 0.6) {
              clearDist = d;
              break;
            }
          }

          if (!ctx.hasEraser && ctx.y < 2.1) {
            const nearby = ctx.grid.queryCircle(rx, rz, ctx.radius + 1.0);
            let hit = false;
            for (const seg of nearby) {
              if (seg.playerId === ctx.id && ctx.tick - seg.createdTick < ctx.selfGraceTicks) {
                continue;
              }
              const hitDist = ctx.radius + seg.r + 0.32;
              if (pointToSegmentDistSq(rx, rz, seg.x1, seg.z1, seg.x2, seg.z2) <= hitDist * hitDist) {
                hit = true;
                break;
              }
            }
            if (hit) {
              clearDist = d;
              break;
            }
          }
        }
      }
      raysDist.push(clearDist);
    }

    const centerDist = raysDist[4];
    const leftScore = raysDist[0] * 0.7 + raysDist[1] * 1.0 + raysDist[2] * 1.2 + raysDist[3] * 1.1;
    const rightScore = raysDist[8] * 0.7 + raysDist[7] * 1.0 + raysDist[6] * 1.2 + raysDist[5] * 1.1;

    let wantLeft = false;
    let wantRight = false;
    let wantJump = false;

    // Emergency jump if a trail (not outer wall) is right ahead
    if (centerDist < 3.4 && ctx.jumpCharges > 0 && ctx.y === 0 && !ctx.hasGhost) {
      const fx = ctx.x + Math.cos(ctx.angle) * (centerDist + 0.3);
      const fz = ctx.z + Math.sin(ctx.angle) * (centerDist + 0.3);
      const isOuterWall =
        !ctx.noWalls &&
        (Math.abs(fx) >= ctx.halfArena - ctx.radius - 0.9 || Math.abs(fz) >= ctx.halfArena - ctx.radius - 0.9);
      if (!isOuterWall) {
        wantJump = true;
      }
    }

    const dangerThreshold = lookAhead * 0.78;
    if (centerDist < dangerThreshold || raysDist[3] < dangerThreshold * 0.72 || raysDist[5] < dangerThreshold * 0.72) {
      if (leftScore > rightScore + 0.5) {
        wantLeft = true;
      } else if (rightScore > leftScore + 0.5) {
        wantRight = true;
      } else {
        wantLeft = (ctx.id.charCodeAt(ctx.id.length - 1) % 2) === 0;
        wantRight = !wantLeft;
      }
    } else if (ctx.powerups.length > 0 && !ctx.hasSquare) {
      // Seek attractive nearby power-up if path ahead is safe
      let bestOrb: PowerUpOrb | null = null;
      let bestScore = Infinity;
      for (const orb of ctx.powerups) {
        const dx = orb.x - ctx.x;
        const dz = orb.z - ctx.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 36) continue;
        const def = POWERUP_MAP[orb.type];
        const weight = def.category === 'self' || def.category === 'global' ? 0.85 : 1.0;
        const score = dist * weight;
        if (score < bestScore) {
          bestScore = score;
          bestOrb = orb;
        }
      }
      if (bestOrb) {
        const targetAngle = Math.atan2(bestOrb.z - ctx.z, bestOrb.x - ctx.x);
        const diff = normalizeAngle(targetAngle - ctx.angle);
        if (diff < -0.14) wantLeft = true;
        else if (diff > 0.14) wantRight = true;
      } else {
        const j = this.jitterOffset.get(ctx.id) ?? 0;
        if (j < -0.08) wantLeft = true;
        else if (j > 0.08) wantRight = true;
      }
    }

    // In square mode, throttle turns so bot doesn't spin in place every tick
    if (ctx.hasSquare && (wantLeft || wantRight)) {
      const lastTick = this.lastSquareActionTick.get(ctx.id) ?? -999;
      if (ctx.tick - lastTick < 16) {
        wantLeft = false;
        wantRight = false;
      } else {
        this.lastSquareActionTick.set(ctx.id, ctx.tick);
      }
    }

    // Apply reverse confusion or adaptation
    if (ctx.hasReverse) {
      const confusedUntil = this.reverseDelayUntil.get(ctx.id) ?? 0;
      if (ctx.tick >= confusedUntil) {
        // Bot adapts after initial confusion and compensates
        const tmp = wantLeft;
        wantLeft = wantRight;
        wantRight = tmp;
      }
    }

    return { left: wantLeft, right: wantRight, jump: wantJump };
  }
}
