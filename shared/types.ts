import type { PowerUpType } from './powerups.js';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const WALL_HEIGHT = 2.2;
export const BASE_SPEED = 16;
export const BASE_TURN_RATE = 2.45;
export const BASE_RADIUS = 0.45;
export const MAX_PLAYERS_PER_ROOM = 8;

export type ArenaSizePreset = 'small' | 'medium' | 'large';
export type PowerUpRatePreset = 'off' | 'low' | 'normal' | 'insane';

export const ARENA_SIZE_VALUES: Record<ArenaSizePreset, number> = {
  small: 90,
  medium: 120,
  large: 160
};

export interface NeonColorOption {
  hex: string;
  namePl: string;
}

export const PLAYER_COLORS: NeonColorOption[] = [
  { hex: '#00f5ff', namePl: 'Cyjan' },
  { hex: '#ff2a85', namePl: 'Magenta' },
  { hex: '#39ff14', namePl: 'Limonka' },
  { hex: '#ff7b00', namePl: 'Pomarańcz' },
  { hex: '#ffe600', namePl: 'Żółty' },
  { hex: '#4d79ff', namePl: 'Elektryczny' },
  { hex: '#ff3838', namePl: 'Karmazyn' },
  { hex: '#b967ff', namePl: 'Fiolet' }
];

export interface RoomSettings {
  arenaSize: ArenaSizePreset;
  powerupRate: PowerUpRatePreset;
  targetScore: number; // 0 = auto: max(10, (playerCount - 1) * 10)
  minimapEnabled: boolean;
  allowCameraToggle: boolean;
  isPublic: boolean;
  roomName: string;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  arenaSize: 'medium',
  powerupRate: 'normal',
  targetScore: 0,
  minimapEnabled: true,
  allowCameraToggle: true,
  isPublic: true,
  roomName: 'Arena Neonowa'
};

export type GamePhase = 'lobby' | 'countdown' | 'playing' | 'round_over' | 'match_over';

export interface PlayerLobbyInfo {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  score: number;
}

export interface RoomState {
  code: string;
  phase: GamePhase;
  hostId: string;
  settings: RoomSettings;
  players: PlayerLobbyInfo[];
  roundNumber: number;
  targetScore: number;
}

export interface RoomSummary {
  code: string;
  name: string;
  playerCount: number;
  maxPlayers: number;
  phase: GamePhase;
  arenaSize: ArenaSizePreset;
  powerupRate: PowerUpRatePreset;
}

export interface ActiveEffect {
  type: PowerUpType;
  expiresAtTick: number;
  durationTicks: number;
}

export interface PlayerNetState {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  angle: number;
  speed: number;
  radius: number;
  alive: boolean;
  score: number;
  jumpCharges: number;
  gapActive: boolean;
  invulnTicks: number;
  effects: ActiveEffect[];
}

export interface TrailSegment {
  id: number;
  playerId: string;
  color: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  r: number;
}

export interface PowerUpOrb {
  id: number;
  type: PowerUpType;
  x: number;
  z: number;
}

export type GameEventPayload =
  | { kind: 'round_start'; roundNumber: number }
  | {
      kind: 'powerup_pickup';
      playerId: string;
      playerName: string;
      playerColor: string;
      powerup: PowerUpType;
      x: number;
      z: number;
    }
  | {
      kind: 'player_died';
      playerId: string;
      playerName: string;
      playerColor: string;
      reason: 'wall' | 'trail' | 'headon';
      x: number;
      z: number;
    }
  | { kind: 'clear_board'; playerName: string }
  | { kind: 'swap'; p1Name: string; p2Name: string; x1: number; z1: number; x2: number; z2: number }
  | { kind: 'jump'; playerId: string; x: number; z: number }
  | {
      kind: 'round_over';
      winnerId: string | null;
      winnerName: string | null;
      winnerColor: string | null;
      standings: { id: string; name: string; color: string; score: number; roundPoints: number }[];
    }
  | {
      kind: 'match_over';
      winnerId: string | null;
      winnerName: string | null;
      winnerColor: string | null;
      standings: { id: string; name: string; color: string; score: number }[];
    };

export type ClientMessage =
  | { type: 'hello'; name: string; color: string }
  | { type: 'list_rooms' }
  | { type: 'create_room'; settings?: Partial<RoomSettings>; quickBotCount?: number; autoStart?: boolean }
  | { type: 'join_room'; code: string; name: string; color: string }
  | { type: 'leave_room' }
  | { type: 'update_profile'; name: string; color: string }
  | { type: 'toggle_ready' }
  | { type: 'update_settings'; settings: Partial<RoomSettings> }
  | { type: 'add_bot' }
  | { type: 'remove_bot'; botId: string }
  | { type: 'start_match' }
  | { type: 'return_to_lobby' }
  | { type: 'input'; left: boolean; right: boolean; jump: boolean; seq: number }
  | { type: 'chat'; text: string }
  | { type: 'ping'; t: number };

export type ServerMessage =
  | { type: 'welcome'; playerId: string; rooms: RoomSummary[] }
  | { type: 'rooms_list'; rooms: RoomSummary[] }
  | { type: 'room_joined'; code: string; roomState: RoomState; fullTrails: TrailSegment[] }
  | { type: 'room_updated'; roomState: RoomState }
  | { type: 'room_left' }
  | { type: 'error'; message: string }
  | {
      type: 'state_tick';
      tick: number;
      phase: GamePhase;
      countdownSec: number;
      roundNumber: number;
      targetScore: number;
      arenaSize: number;
      globalEffects: ActiveEffect[];
      players: PlayerNetState[];
      powerups: PowerUpOrb[];
      newSegments: TrailSegment[];
      erasedSegmentIds: number[];
    }
  | { type: 'game_event'; event: GameEventPayload }
  | { type: 'chat_msg'; id: string; senderName: string; senderColor: string; text: string; ts: number }
  | { type: 'pong'; t: number };
