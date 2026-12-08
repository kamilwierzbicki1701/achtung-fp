import {
  ARENA_SIZE_VALUES,
  BASE_RADIUS,
  BASE_SPEED,
  BASE_TURN_RATE,
  DT,
  TICK_RATE,
  type ActiveEffect,
  type GameEventPayload,
  type GamePhase,
  type PlayerLobbyInfo,
  type PlayerNetState,
  type PowerUpOrb,
  type RoomSettings,
  type RoomState,
  type ServerMessage,
  type TrailSegment
} from '../shared/types.js';
import { POWERUP_LIST, POWERUP_MAP, type PowerUpType } from '../shared/powerups.js';
import { BotAI } from './BotAI.js';
import { pointToSegmentDistSq, SpatialGrid } from './SpatialGrid.js';

const JUMP_VY = 18.5;
const JUMP_GRAVITY = -38;
const SEGMENT_MIN_LEN = 0.42;
const COUNTDOWN_TICKS = TICK_RATE * 3; // 3 seconds
const ROUND_OVER_TICKS = Math.round(TICK_RATE * 3.5);
const GRACE_START_TICKS = Math.round(TICK_RATE * 0.65);

interface PlayerInternal {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  ready: boolean;
  score: number;
  roundPoints: number;
  x: number;
  y: number;
  z: number;
  vy: number;
  angle: number;
  speed: number;
  radius: number;
  alive: boolean;
  jumpCharges: number;
  invulnTicks: number;
  effects: ActiveEffect[];
  // Input state
  inputLeft: boolean;
  inputRight: boolean;
  inputJump: boolean;
  prevTurnDir: number; // -1, 0, 1 for square rising-edge detection
  prevJumpInput: boolean;
  squareCooldownTicks: number;
  // Trail & gap state
  lastTrailPos: { x: number; z: number } | null;
  gapActive: boolean;
  gapTimerTicks: number;
  wasCheese: boolean;
}

export interface RoomBroadcastCallbacks {
  sendToRoom: (msg: ServerMessage) => void;
}

export class GameEngine {
  readonly code: string;
  hostId: string;
  settings: RoomSettings;
  phase: GamePhase = 'lobby';
  roundNumber = 0;

  private players = new Map<string, PlayerInternal>();
  private playerOrder: string[] = [];
  private grid = new SpatialGrid(4);
  private botAI = new BotAI();
  private powerups: PowerUpOrb[] = [];
  private globalEffects: ActiveEffect[] = [];

  private tick = 0;
  private phaseTimerTicks = 0;
  private roundPlayTicks = 0;
  private nextPowerupSpawnTicks = 120;
  private nextSegmentId = 1;
  private nextOrbId = 1;

  private pendingNewSegments: TrailSegment[] = [];
  private pendingErasedIds: number[] = [];
  private callbacks: RoomBroadcastCallbacks;

  constructor(code: string, hostId: string, settings: RoomSettings, callbacks: RoomBroadcastCallbacks) {
    this.code = code;
    this.hostId = hostId;
    this.settings = { ...settings };
    this.callbacks = callbacks;
  }

  getPlayerCount(): number {
    return this.players.size;
  }

  getHumanCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) count++;
    }
    return count;
  }

  getEffectiveTargetScore(): number {
    if (this.settings.targetScore > 0) return this.settings.targetScore;
    return Math.max(10, (this.players.size - 1) * 10);
  }

  getRoomState(): RoomState {
    const playersInfo: PlayerLobbyInfo[] = [];
    for (const id of this.playerOrder) {
      const p = this.players.get(id);
      if (!p) continue;
      playersInfo.push({
        id: p.id,
        name: p.name,
        color: p.color,
        isBot: p.isBot,
        isHost: p.id === this.hostId,
        ready: p.isBot ? true : p.ready,
        score: p.score
      });
    }
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      settings: { ...this.settings },
      players: playersInfo,
      roundNumber: this.roundNumber,
      targetScore: this.getEffectiveTargetScore()
    };
  }

  getAllTrails(): TrailSegment[] {
    return this.grid.getAll();
  }

  addPlayer(id: string, name: string, color: string, isBot: boolean): void {
    if (this.players.has(id)) return;
    const p: PlayerInternal = {
      id,
      name,
      color,
      isBot,
      ready: isBot,
      score: 0,
      roundPoints: 0,
      x: 0,
      y: 0,
      z: 0,
      vy: 0,
      angle: 0,
      speed: BASE_SPEED,
      radius: BASE_RADIUS,
      alive: false,
      jumpCharges: 0,
      invulnTicks: 0,
      effects: [],
      inputLeft: false,
      inputRight: false,
      inputJump: false,
      prevTurnDir: 0,
      prevJumpInput: false,
      squareCooldownTicks: 0,
      lastTrailPos: null,
      gapActive: true,
      gapTimerTicks: 100,
      wasCheese: false
    };
    this.players.set(id, p);
    this.playerOrder.push(id);
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    if (p.alive && this.phase === 'playing') {
      this.killPlayer(p, 'wall');
    }
    this.players.delete(id);
    this.playerOrder = this.playerOrder.filter((pid) => pid !== id);

    if (this.hostId === id) {
      const nextHuman = this.playerOrder.find((pid) => {
        const cand = this.players.get(pid);
        return cand && !cand.isBot;
      });
      if (nextHuman) {
        this.hostId = nextHuman;
      }
    }
  }

  updatePlayerProfile(id: string, name: string, color: string): void {
    const p = this.players.get(id);
    if (!p) return;
    p.name = name;
    p.color = color;
  }

  toggleReady(id: string): void {
    const p = this.players.get(id);
    if (!p || p.isBot) return;
    p.ready = !p.ready;
  }

  setInput(id: string, left: boolean, right: boolean, jump: boolean): void {
    const p = this.players.get(id);
    if (!p || p.isBot) return;
    p.inputLeft = left;
    p.inputRight = right;
    p.inputJump = jump;
  }

  getPlayersSnapshot(): PlayerLobbyInfo[] {
    return this.getRoomState().players;
  }

  startMatch(): void {
    if (this.players.size === 0) return;
    this.roundNumber = 0;
    for (const p of this.players.values()) {
      p.score = 0;
      p.roundPoints = 0;
    }
    this.startRound();
  }

  returnToLobby(): void {
    this.phase = 'lobby';
    this.grid.clear();
    this.powerups = [];
    this.globalEffects = [];
    this.pendingNewSegments = [];
    this.pendingErasedIds = [];
    for (const p of this.players.values()) {
      p.alive = false;
      p.effects = [];
      p.score = 0;
      p.roundPoints = 0;
      p.ready = p.isBot;
    }
    this.emitRoomUpdate();
  }

  private startRound(): void {
    this.roundNumber += 1;
    this.grid.clear();
    this.botAI.reset();
    this.powerups = [];
    this.globalEffects = [];
    this.pendingNewSegments = [];
    this.pendingErasedIds = [];
    this.phase = 'countdown';
    this.phaseTimerTicks = COUNTDOWN_TICKS;
    this.roundPlayTicks = 0;
    this.nextPowerupSpawnTicks = this.getPowerupSpawnIntervalTicks();

    const arenaSize = ARENA_SIZE_VALUES[this.settings.arenaSize];
    const spawnRadius = arenaSize * 0.27;
    const count = this.playerOrder.length;
    const baseRotation = Math.random() * Math.PI * 2;

    for (let i = 0; i < count; i++) {
      const p = this.players.get(this.playerOrder[i]);
      if (!p) continue;
      const theta = baseRotation + (i / Math.max(1, count)) * Math.PI * 2;
      const jitterR = spawnRadius * (0.85 + Math.random() * 0.25);
      p.x = Math.cos(theta) * jitterR;
      p.z = Math.sin(theta) * jitterR;
      p.y = 0;
      p.vy = 0;
      // Face roughly inward toward center with slight angle variance
      const inwardAngle = Math.atan2(-p.z, -p.x);
      p.angle = inwardAngle + (Math.random() - 0.5) * 0.7;
      p.speed = BASE_SPEED;
      p.radius = BASE_RADIUS;
      p.alive = true;
      p.roundPoints = 0;
      p.jumpCharges = 0;
      p.invulnTicks = 0;
      p.effects = [];
      p.inputLeft = false;
      p.inputRight = false;
      p.inputJump = false;
      p.prevTurnDir = 0;
      p.prevJumpInput = false;
      p.squareCooldownTicks = 0;
      p.lastTrailPos = null;
      p.gapActive = false;
      p.gapTimerTicks = Math.round(TICK_RATE * (2 + Math.random() * 2.2));
      p.wasCheese = false;
    }

    this.emitRoomUpdate();
    this.emitEvent({ kind: 'round_start', roundNumber: this.roundNumber });
    this.broadcastStateTick();
  }

  step(): void {
    if (this.phase === 'lobby' || this.phase === 'match_over') return;

    this.tick += 1;

    if (this.phase === 'countdown') {
      this.phaseTimerTicks -= 1;
      if (this.phaseTimerTicks <= 0) {
        this.phase = 'playing';
        this.roundPlayTicks = 0;
        this.emitRoomUpdate();
      }
      if (this.tick % 2 === 0) {
        this.broadcastStateTick();
      }
      return;
    }

    if (this.phase === 'round_over') {
      this.phaseTimerTicks -= 1;
      if (this.phaseTimerTicks <= 0) {
        this.startRound();
        return;
      }
      if (this.tick % 2 === 0) {
        this.broadcastStateTick();
      }
      return;
    }

    // Playing phase
    this.roundPlayTicks += 1;
    this.updateEffects();
    this.updatePowerupSpawning();

    const arenaSize = ARENA_SIZE_VALUES[this.settings.arenaSize];
    const halfArena = arenaSize / 2;
    const noWalls = this.hasGlobalEffect('no_walls');
    const noGaps = this.hasGlobalEffect('no_gaps');
    const cheeseAll = this.hasGlobalEffect('cheese_all');

    // Step each alive player
    for (const id of this.playerOrder) {
      const p = this.players.get(id);
      if (!p || !p.alive) continue;

      if (p.invulnTicks > 0) p.invulnTicks -= 1;
      if (p.squareCooldownTicks > 0) p.squareCooldownTicks -= 1;

      const hasGhost = this.hasPlayerEffect(p, 'ghost_self');
      const hasEraser = this.hasPlayerEffect(p, 'eraser_self');
      const hasSquare = this.hasPlayerEffect(p, 'square_self') || this.hasPlayerEffect(p, 'square_others');
      const hasReverse = this.hasPlayerEffect(p, 'reverse_others');

      // Compute speed and radius
      let speedMul = 1;
      if (this.hasPlayerEffect(p, 'speed_self') || this.hasPlayerEffect(p, 'speed_others')) speedMul *= 1.55;
      if (this.hasPlayerEffect(p, 'slow_self') || this.hasPlayerEffect(p, 'slow_others')) speedMul *= 0.6;
      p.speed = Math.max(7, Math.min(34, BASE_SPEED * speedMul));

      let radiusMul = 1;
      if (this.hasPlayerEffect(p, 'thin_self')) radiusMul *= 0.52;
      if (this.hasPlayerEffect(p, 'thick_others')) radiusMul *= 2.15;
      p.radius = BASE_RADIUS * radiusMul;

      const selfGraceTicks = Math.max(18, Math.ceil((p.radius * 3.8) / (p.speed * DT)));

      // Obtain input (Bot or Human)
      let left = p.inputLeft;
      let right = p.inputRight;
      let jump = p.inputJump;

      if (p.isBot) {
        const botInp = this.botAI.computeInput({
          id: p.id,
          x: p.x,
          y: p.y,
          z: p.z,
          angle: p.angle,
          speed: p.speed,
          radius: p.radius,
          jumpCharges: p.jumpCharges,
          hasGhost,
          hasEraser,
          hasSquare,
          hasReverse,
          noWalls,
          halfArena,
          tick: this.tick,
          selfGraceTicks,
          powerups: this.powerups,
          grid: this.grid
        });
        left = botInp.left;
        right = botInp.right;
        jump = botInp.jump;
      }

      if (hasReverse) {
        const tmp = left;
        left = right;
        right = tmp;
      }

      // Jump activation on rising edge
      if (jump && !p.prevJumpInput && p.jumpCharges > 0 && p.y === 0) {
        p.jumpCharges -= 1;
        p.vy = JUMP_VY;
        this.emitEvent({ kind: 'jump', playerId: p.id, x: p.x, z: p.z });
      }
      p.prevJumpInput = jump;

      // Steering
      let turnDir = (right ? 1 : 0) - (left ? 1 : 0);
      if (hasSquare) {
        if (turnDir !== 0 && (turnDir !== p.prevTurnDir || p.squareCooldownTicks === 0)) {
          // Flush current trail right at the sharp corner
          if (p.lastTrailPos !== null) {
            this.emitTrailSegment(p, p.lastTrailPos.x, p.lastTrailPos.z, p.x, p.z);
            p.lastTrailPos = { x: p.x, z: p.z };
          }
          p.angle += turnDir * (Math.PI / 2);
          p.squareCooldownTicks = 12; // ~0.2s hold cooldown
        }
      } else {
        const turnRate = BASE_TURN_RATE * (speedMul > 1.2 ? 1.12 : 1.0);
        p.angle += turnDir * turnRate * DT;
      }
      p.prevTurnDir = turnDir;

      // Vertical physics
      if (p.y > 0 || p.vy > 0) {
        p.y += p.vy * DT;
        p.vy += JUMP_GRAVITY * DT;
        if (p.y <= 0) {
          p.y = 0;
          p.vy = 0;
        }
      }

      // Horizontal movement
      p.x += Math.cos(p.angle) * p.speed * DT;
      p.z += Math.sin(p.angle) * p.speed * DT;

      // Boundary wall check / wrap
      if (noWalls || hasGhost) {
        let wrapped = false;
        const wrapLimit = halfArena - 0.15;
        if (p.x > wrapLimit) {
          p.x = -wrapLimit + 0.3;
          wrapped = true;
        } else if (p.x < -wrapLimit) {
          p.x = wrapLimit - 0.3;
          wrapped = true;
        }
        if (p.z > wrapLimit) {
          p.z = -wrapLimit + 0.3;
          wrapped = true;
        } else if (p.z < -wrapLimit) {
          p.z = wrapLimit - 0.3;
          wrapped = true;
        }
        if (wrapped) {
          p.lastTrailPos = null;
        }
      } else {
        if (Math.abs(p.x) >= halfArena - p.radius || Math.abs(p.z) >= halfArena - p.radius) {
          this.killPlayer(p, 'wall');
          continue;
        }
      }

      // Power-up orb pickup
      this.checkPowerupPickup(p, halfArena);

      // Gap timer & trail emission
      this.updatePlayerGapAndTrail(p, hasGhost, noGaps, cheeseAll);

      // Trail collision / eraser
      if (!hasGhost && p.invulnTicks === 0 && p.y <= 2.25) {
        if (hasEraser) {
          const erased = this.grid.removeInRadius(
            p.x,
            p.z,
            p.radius * 2.6,
            (seg) => seg.playerId === p.id && this.tick - seg.createdTick < selfGraceTicks
          );
          if (erased.length > 0) {
            this.pendingErasedIds.push(...erased);
          }
        } else {
          const candidates = this.grid.queryCircle(p.x, p.z, p.radius + 1.4);
          let hitTrail = false;
          for (const seg of candidates) {
            if (seg.playerId === p.id && this.tick - seg.createdTick < selfGraceTicks) {
              continue;
            }
            const limit = p.radius + seg.r * 0.86;
            if (pointToSegmentDistSq(p.x, p.z, seg.x1, seg.z1, seg.x2, seg.z2) < limit * limit) {
              hitTrail = true;
              break;
            }
          }
          if (hitTrail) {
            this.killPlayer(p, 'trail');
            continue;
          }
        }
      }
    }

    // Head-on player-to-player collisions
    const alivePlayers = this.getAlivePlayers();
    const headonVictims = new Set<PlayerInternal>();
    for (let i = 0; i < alivePlayers.length; i++) {
      const a = alivePlayers[i];
      if (this.hasPlayerEffect(a, 'ghost_self') || a.invulnTicks > 0) continue;
      for (let j = i + 1; j < alivePlayers.length; j++) {
        const b = alivePlayers[j];
        if (this.hasPlayerEffect(b, 'ghost_self') || b.invulnTicks > 0) continue;
        if (Math.abs(a.y - b.y) > 1.8) continue;
        const dx = a.x - b.x;
        const dz = a.z - b.z;
        const minDist = a.radius + b.radius;
        if (dx * dx + dz * dz < minDist * minDist) {
          headonVictims.add(a);
          headonVictims.add(b);
        }
      }
    }
    for (const v of headonVictims) {
      if (v.alive) this.killPlayer(v, 'headon');
    }

    // Check round end
    this.checkRoundEnd();

    if (this.tick % 2 === 0) {
      this.broadcastStateTick();
    }
  }

  private updateEffects(): void {
    this.globalEffects = this.globalEffects.filter((e) => e.expiresAtTick > this.tick);
    for (const p of this.players.values()) {
      if (p.effects.length > 0) {
        p.effects = p.effects.filter((e) => e.expiresAtTick > this.tick);
      }
    }
  }

  private hasGlobalEffect(type: PowerUpType): boolean {
    return this.globalEffects.some((e) => e.type === type && e.expiresAtTick > this.tick);
  }

  private hasPlayerEffect(p: PlayerInternal, type: PowerUpType): boolean {
    return p.effects.some((e) => e.type === type && e.expiresAtTick > this.tick);
  }

  private applyEffectList(list: ActiveEffect[], type: PowerUpType, durationSec: number): void {
    const durationTicks = Math.round(durationSec * TICK_RATE);
    const existing = list.find((e) => e.type === type);
    if (existing) {
      existing.expiresAtTick = this.tick + durationTicks;
      existing.durationTicks = durationTicks;
    } else {
      list.push({
        type,
        expiresAtTick: this.tick + durationTicks,
        durationTicks
      });
    }
  }

  private getPowerupSpawnIntervalTicks(): number {
    switch (this.settings.powerupRate) {
      case 'off':
        return Infinity;
      case 'low':
        return Math.round(TICK_RATE * 6.5);
      case 'normal':
        return Math.round(TICK_RATE * 3.6);
      case 'insane':
        return Math.round(TICK_RATE * 1.6);
    }
  }

  private getMaxPowerupsOnArena(): number {
    switch (this.settings.powerupRate) {
      case 'off':
        return 0;
      case 'low':
        return 4;
      case 'normal':
        return 7;
      case 'insane':
        return 12;
    }
  }

  private updatePowerupSpawning(): void {
    if (this.settings.powerupRate === 'off') return;
    this.nextPowerupSpawnTicks -= 1;
    if (this.nextPowerupSpawnTicks <= 0) {
      this.nextPowerupSpawnTicks = this.getPowerupSpawnIntervalTicks();
      if (this.powerups.length < this.getMaxPowerupsOnArena()) {
        this.spawnRandomPowerup();
      }
    }
  }

  private spawnRandomPowerup(): void {
    const arenaSize = ARENA_SIZE_VALUES[this.settings.arenaSize];
    const margin = 7;
    const range = Math.max(10, arenaSize - margin * 2);
    const x = (Math.random() - 0.5) * range;
    const z = (Math.random() - 0.5) * range;
    const def = POWERUP_LIST[Math.floor(Math.random() * POWERUP_LIST.length)];
    this.powerups.push({
      id: this.nextOrbId++,
      type: def.id,
      x,
      z
    });
  }

  private checkPowerupPickup(p: PlayerInternal, _halfArena: number): void {
    if (p.y > 2.4) return;
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const orb = this.powerups[i];
      const dx = p.x - orb.x;
      const dz = p.z - orb.z;
      const pickupRadius = p.radius + 1.55;
      if (dx * dx + dz * dz <= pickupRadius * pickupRadius) {
        this.powerups.splice(i, 1);
        this.activatePowerup(p, orb.type, orb.x, orb.z);
      }
    }
  }

  private activatePowerup(collector: PlayerInternal, type: PowerUpType, ox: number, oz: number): void {
    const def = POWERUP_MAP[type];
    this.emitEvent({
      kind: 'powerup_pickup',
      playerId: collector.id,
      playerName: collector.name,
      playerColor: collector.color,
      powerup: type,
      x: ox,
      z: oz
    });

    switch (type) {
      // SELF
      case 'speed_self':
      case 'slow_self':
      case 'thin_self':
      case 'square_self':
      case 'eraser_self':
        this.applyEffectList(collector.effects, type, def.durationSec);
        break;

      case 'ghost_self':
        this.applyEffectList(collector.effects, type, def.durationSec);
        collector.lastTrailPos = null;
        break;

      case 'jump_self':
        collector.jumpCharges = Math.min(3, collector.jumpCharges + 1);
        break;

      // OTHERS
      case 'speed_others':
      case 'slow_others':
      case 'thick_others':
      case 'reverse_others':
      case 'square_others':
      case 'blind_others':
        for (const other of this.players.values()) {
          if (other.id !== collector.id && other.alive) {
            this.applyEffectList(other.effects, type, def.durationSec);
          }
        }
        break;

      case 'swap_positions': {
        const others = this.getAlivePlayers().filter((o) => o.id !== collector.id);
        if (others.length > 0) {
          const target = others[Math.floor(Math.random() * others.length)];
          const tx = target.x;
          const tz = target.z;
          const ta = target.angle;
          target.x = collector.x;
          target.z = collector.z;
          target.angle = collector.angle;
          target.lastTrailPos = null;
          target.invulnTicks = 45;

          collector.x = tx;
          collector.z = tz;
          collector.angle = ta;
          collector.lastTrailPos = null;
          collector.invulnTicks = 45;

          this.emitEvent({
            kind: 'swap',
            p1Name: collector.name,
            p2Name: target.name,
            x1: collector.x,
            z1: collector.z,
            x2: target.x,
            z2: target.z
          });
        }
        break;
      }

      // GLOBAL
      case 'clear_all':
        this.grid.clear();
        for (const pl of this.players.values()) {
          pl.lastTrailPos = null;
        }
        this.pendingNewSegments = [];
        this.pendingErasedIds = [];
        this.emitEvent({ kind: 'clear_board', playerName: collector.name });
        break;

      case 'no_walls':
      case 'no_gaps':
      case 'cheese_all':
        this.applyEffectList(this.globalEffects, type, def.durationSec);
        break;

      case 'more_powerups':
        for (let k = 0; k < 4; k++) {
          if (this.powerups.length < 18) {
            this.spawnRandomPowerup();
          }
        }
        break;
    }
  }

  private updatePlayerGapAndTrail(
    p: PlayerInternal,
    hasGhost: boolean,
    noGaps: boolean,
    cheeseAll: boolean
  ): void {
    if (this.roundPlayTicks <= GRACE_START_TICKS) {
      p.lastTrailPos = null;
      return;
    }

    if (cheeseAll && !p.wasCheese) {
      p.gapTimerTicks = Math.min(p.gapTimerTicks, 20);
    }
    p.wasCheese = cheeseAll;

    if (noGaps) {
      p.gapActive = false;
    } else {
      p.gapTimerTicks -= 1;
      if (p.gapTimerTicks <= 0) {
        p.gapActive = !p.gapActive;
        if (cheeseAll) {
          p.gapTimerTicks = p.gapActive
            ? Math.round(TICK_RATE * (0.55 + Math.random() * 0.3))
            : Math.round(TICK_RATE * (0.45 + Math.random() * 0.45));
        } else {
          p.gapTimerTicks = p.gapActive
            ? Math.round(TICK_RATE * 0.42)
            : Math.round(TICK_RATE * (2.2 + Math.random() * 2.4));
        }
      }
    }

    const drawing = !p.gapActive && !hasGhost && p.y < 0.5 && p.invulnTicks === 0;
    if (!drawing) {
      p.lastTrailPos = null;
      return;
    }

    if (p.lastTrailPos === null) {
      p.lastTrailPos = { x: p.x, z: p.z };
      return;
    }

    const dx = p.x - p.lastTrailPos.x;
    const dz = p.z - p.lastTrailPos.z;
    if (dx * dx + dz * dz >= SEGMENT_MIN_LEN * SEGMENT_MIN_LEN) {
      this.emitTrailSegment(p, p.lastTrailPos.x, p.lastTrailPos.z, p.x, p.z);
      p.lastTrailPos = { x: p.x, z: p.z };
    }
  }

  private emitTrailSegment(p: PlayerInternal, x1: number, z1: number, x2: number, z2: number): void {
    const seg: TrailSegment = {
      id: this.nextSegmentId++,
      playerId: p.id,
      color: p.color,
      x1,
      z1,
      x2,
      z2,
      r: p.radius
    };
    this.grid.add({ ...seg, createdTick: this.tick });
    this.pendingNewSegments.push(seg);
  }

  private killPlayer(victim: PlayerInternal, reason: 'wall' | 'trail' | 'headon'): void {
    if (!victim.alive) return;
    victim.alive = false;
    victim.lastTrailPos = null;

    // Award +1 to every other alive player
    for (const other of this.players.values()) {
      if (other.id !== victim.id && other.alive) {
        other.score += 1;
        other.roundPoints += 1;
      }
    }

    this.emitEvent({
      kind: 'player_died',
      playerId: victim.id,
      playerName: victim.name,
      playerColor: victim.color,
      reason,
      x: victim.x,
      z: victim.z
    });
  }

  private getAlivePlayers(): PlayerInternal[] {
    const res: PlayerInternal[] = [];
    for (const id of this.playerOrder) {
      const p = this.players.get(id);
      if (p && p.alive) res.push(p);
    }
    return res;
  }

  private checkRoundEnd(): void {
    if (this.phase !== 'playing') return;
    const total = this.players.size;
    const alive = this.getAlivePlayers();

    const roundFinished = total >= 2 ? alive.length <= 1 : alive.length === 0;
    if (!roundFinished) return;

    const winner = alive.length === 1 ? alive[0] : null;
    const sorted = Array.from(this.players.values()).sort((a, b) => b.score - a.score);
    const target = this.getEffectiveTargetScore();

    let matchWinner: PlayerInternal | null = null;
    if (total >= 2 && sorted.length >= 2) {
      const top = sorted[0];
      const second = sorted[1];
      if (top.score >= target && (top.score - second.score >= 2 || top.score >= target + 10)) {
        matchWinner = top;
      }
    }

    if (matchWinner) {
      this.phase = 'match_over';
      this.emitRoomUpdate();
      this.emitEvent({
        kind: 'match_over',
        winnerId: matchWinner.id,
        winnerName: matchWinner.name,
        winnerColor: matchWinner.color,
        standings: sorted.map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color,
          score: s.score
        }))
      });
    } else {
      this.phase = 'round_over';
      this.phaseTimerTicks = ROUND_OVER_TICKS;
      this.emitRoomUpdate();
      this.emitEvent({
        kind: 'round_over',
        winnerId: winner ? winner.id : null,
        winnerName: winner ? winner.name : null,
        winnerColor: winner ? winner.color : null,
        standings: sorted.map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color,
          score: s.score,
          roundPoints: s.roundPoints
        }))
      });
    }
    this.broadcastStateTick();
  }

  private emitRoomUpdate(): void {
    this.callbacks.sendToRoom({
      type: 'room_updated',
      roomState: this.getRoomState()
    });
  }

  private emitEvent(event: GameEventPayload): void {
    this.callbacks.sendToRoom({
      type: 'game_event',
      event
    });
  }

  private broadcastStateTick(): void {
    const playersNet: PlayerNetState[] = [];
    for (const id of this.playerOrder) {
      const p = this.players.get(id);
      if (!p) continue;
      playersNet.push({
        id: p.id,
        name: p.name,
        color: p.color,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        angle: Math.round(p.angle * 1000) / 1000,
        speed: Math.round(p.speed * 100) / 100,
        radius: Math.round(p.radius * 100) / 100,
        alive: p.alive,
        score: p.score,
        jumpCharges: p.jumpCharges,
        gapActive: p.gapActive,
        invulnTicks: p.invulnTicks,
        effects: p.effects.map((e) => ({ ...e }))
      });
    }

    const countdownSec = this.phase === 'countdown' ? Math.ceil(this.phaseTimerTicks / TICK_RATE) : 0;

    this.callbacks.sendToRoom({
      type: 'state_tick',
      tick: this.tick,
      phase: this.phase,
      countdownSec,
      roundNumber: this.roundNumber,
      targetScore: this.getEffectiveTargetScore(),
      arenaSize: ARENA_SIZE_VALUES[this.settings.arenaSize],
      globalEffects: this.globalEffects.map((e) => ({ ...e })),
      players: playersNet,
      powerups: this.powerups.map((o) => ({ ...o })),
      newSegments: this.pendingNewSegments,
      erasedSegmentIds: this.pendingErasedIds
    });

    this.pendingNewSegments = [];
    this.pendingErasedIds = [];
  }
}
