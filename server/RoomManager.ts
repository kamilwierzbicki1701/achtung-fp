import type { WebSocket } from 'ws';
import {
  DEFAULT_ROOM_SETTINGS,
  MAX_PLAYERS_PER_ROOM,
  PLAYER_COLORS,
  TICK_RATE,
  type ClientMessage,
  type RoomSettings,
  type RoomSummary,
  type ServerMessage
} from '../shared/types.js';
import { GameEngine } from './GameEngine.js';

interface ClientConn {
  id: string;
  ws: WebSocket;
  name: string;
  color: string;
  roomCode: string | null;
}

interface RoomInstance {
  code: string;
  engine: GameEngine;
  clients: Set<string>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BOT_NAMES = [
  'Bot-Alfa',
  'Bot-Neon',
  'Bot-Vortex',
  'Bot-Cyber',
  'Bot-Kobra',
  'Bot-Tytan',
  'Bot-Widmo',
  'Bot-Laser'
];

export class RoomManager {
  private clients = new Map<string, ClientConn>();
  private rooms = new Map<string, RoomInstance>();
  private nextClientNum = 1;
  private nextBotNum = 1;
  private tickInterval: NodeJS.Timeout;

  constructor() {
    const stepMs = 1000 / TICK_RATE;
    let lastTime = performance.now();
    let accumulator = 0;

    this.tickInterval = setInterval(() => {
      const now = performance.now();
      accumulator += Math.min(100, now - lastTime);
      lastTime = now;

      let steps = 0;
      while (accumulator >= stepMs && steps < 5) {
        accumulator -= stepMs;
        steps++;
        for (const room of this.rooms.values()) {
          room.engine.step();
        }
      }
    }, 10);
  }

  stop(): void {
    clearInterval(this.tickInterval);
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  registerClient(ws: WebSocket): string {
    const id = `p${this.nextClientNum++}`;
    const defaultColor = PLAYER_COLORS[(this.nextClientNum - 2) % PLAYER_COLORS.length].hex;
    const conn: ClientConn = {
      id,
      ws,
      name: `Gracz-${id.slice(1)}`,
      color: defaultColor,
      roomCode: null
    };
    this.clients.set(id, conn);
    this.send(ws, {
      type: 'welcome',
      playerId: id,
      rooms: this.getPublicRooms()
    });
    return id;
  }

  disconnectClient(clientId: string): void {
    const conn = this.clients.get(clientId);
    if (!conn) return;
    if (conn.roomCode) {
      this.leaveRoom(clientId);
    }
    this.clients.delete(clientId);
  }

  handleMessage(clientId: string, msg: ClientMessage): void {
    const conn = this.clients.get(clientId);
    if (!conn) return;

    switch (msg.type) {
      case 'hello':
        conn.name = this.sanitizeName(msg.name) || conn.name;
        conn.color = this.sanitizeColor(msg.color) || conn.color;
        this.send(conn.ws, { type: 'rooms_list', rooms: this.getPublicRooms() });
        break;

      case 'list_rooms':
        this.send(conn.ws, { type: 'rooms_list', rooms: this.getPublicRooms() });
        break;

      case 'create_room':
        this.createRoom(conn, msg.settings, msg.quickBotCount ?? 0, Boolean(msg.autoStart));
        break;

      case 'join_room':
        conn.name = this.sanitizeName(msg.name) || conn.name;
        conn.color = this.sanitizeColor(msg.color) || conn.color;
        this.joinRoom(conn, msg.code.trim().toUpperCase());
        break;

      case 'leave_room':
        this.leaveRoom(clientId);
        this.send(conn.ws, { type: 'room_left' });
        this.send(conn.ws, { type: 'rooms_list', rooms: this.getPublicRooms() });
        break;

      case 'update_profile':
        conn.name = this.sanitizeName(msg.name) || conn.name;
        conn.color = this.sanitizeColor(msg.color) || conn.color;
        if (conn.roomCode) {
          const room = this.rooms.get(conn.roomCode);
          if (room) {
            room.engine.updatePlayerProfile(conn.id, conn.name, conn.color);
            this.broadcastRoomUpdated(room);
          }
        }
        break;

      case 'toggle_ready': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.phase !== 'lobby') return;
        room.engine.toggleReady(conn.id);
        this.broadcastRoomUpdated(room);
        break;
      }

      case 'update_settings': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.hostId !== conn.id || room.engine.phase !== 'lobby') return;
        room.engine.settings = this.mergeSettings(room.engine.settings, msg.settings);
        this.broadcastRoomUpdated(room);
        break;
      }

      case 'add_bot': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.hostId !== conn.id || room.engine.phase !== 'lobby') return;
        this.addBotToRoom(room);
        this.broadcastRoomUpdated(room);
        break;
      }

      case 'remove_bot': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.hostId !== conn.id || room.engine.phase !== 'lobby') return;
        if (!msg.botId.startsWith('bot_')) return;
        room.engine.removePlayer(msg.botId);
        this.broadcastRoomUpdated(room);
        break;
      }

      case 'start_match': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.hostId !== conn.id) return;
        if (room.engine.phase === 'lobby' || room.engine.phase === 'match_over') {
          room.engine.startMatch();
        }
        break;
      }

      case 'return_to_lobby': {
        const room = this.getClientRoom(conn);
        if (!room || room.engine.hostId !== conn.id) return;
        room.engine.returnToLobby();
        break;
      }

      case 'input': {
        const room = this.getClientRoom(conn);
        if (!room) return;
        room.engine.setInput(conn.id, Boolean(msg.left), Boolean(msg.right), Boolean(msg.jump));
        break;
      }

      case 'chat': {
        const room = this.getClientRoom(conn);
        if (!room) return;
        const text = msg.text.trim().slice(0, 220);
        if (!text) return;
        this.broadcastToRoom(room, {
          type: 'chat_msg',
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          senderName: conn.name,
          senderColor: conn.color,
          text,
          ts: Date.now()
        });
        break;
      }

      case 'ping':
        this.send(conn.ws, { type: 'pong', t: msg.t });
        break;
    }
  }

  private getClientRoom(conn: ClientConn): RoomInstance | null {
    if (!conn.roomCode) return null;
    return this.rooms.get(conn.roomCode) ?? null;
  }

  private createRoom(
    conn: ClientConn,
    partialSettings?: Partial<RoomSettings>,
    quickBotCount = 0,
    autoStart = false
  ): void {
    if (this.rooms.size >= 50) {
      this.send(conn.ws, { type: 'error', message: 'Serwer osiągnął limit aktywnych pokoi (50).' });
      return;
    }
    if (conn.roomCode) {
      this.leaveRoom(conn.id);
    }

    const code = this.generateRoomCode();
    const settings = this.mergeSettings(DEFAULT_ROOM_SETTINGS, partialSettings);

    let roomRef: RoomInstance;
    const engine = new GameEngine(code, conn.id, settings, {
      sendToRoom: (msg) => {
        if (roomRef) this.broadcastToRoom(roomRef, msg);
      }
    });

    roomRef = {
      code,
      engine,
      clients: new Set([conn.id])
    };
    this.rooms.set(code, roomRef);
    conn.roomCode = code;

    engine.addPlayer(conn.id, conn.name, conn.color, false);

    const botsToAdd = Math.max(0, Math.min(MAX_PLAYERS_PER_ROOM - 1, quickBotCount));
    for (let i = 0; i < botsToAdd; i++) {
      this.addBotToRoom(roomRef);
    }

    this.send(conn.ws, {
      type: 'room_joined',
      code,
      roomState: engine.getRoomState(),
      fullTrails: engine.getAllTrails()
    });

    if (autoStart) {
      engine.startMatch();
    }
  }

  private joinRoom(conn: ClientConn, code: string): void {
    const room = this.rooms.get(code);
    if (!room) {
      this.send(conn.ws, { type: 'error', message: `Nie znaleziono pokoju o kodzie "${code}".` });
      return;
    }
    if (room.engine.getPlayerCount() >= MAX_PLAYERS_PER_ROOM) {
      this.send(conn.ws, { type: 'error', message: 'Pokój jest pełny (maks. 8 graczy).' });
      return;
    }
    if (conn.roomCode) {
      this.leaveRoom(conn.id);
    }

    conn.roomCode = code;
    room.clients.add(conn.id);
    const chosenColor = this.pickUniqueColor(room, conn.color);
    conn.color = chosenColor;
    room.engine.addPlayer(conn.id, conn.name, chosenColor, false);

    this.send(conn.ws, {
      type: 'room_joined',
      code,
      roomState: room.engine.getRoomState(),
      fullTrails: room.engine.getAllTrails()
    });

    this.broadcastRoomUpdated(room);
  }

  private leaveRoom(clientId: string): void {
    const conn = this.clients.get(clientId);
    if (!conn || !conn.roomCode) return;
    const room = this.rooms.get(conn.roomCode);
    conn.roomCode = null;
    if (!room) return;

    room.clients.delete(clientId);
    room.engine.removePlayer(clientId);

    if (room.engine.getHumanCount() === 0 || room.clients.size === 0) {
      this.rooms.delete(room.code);
    } else {
      this.broadcastRoomUpdated(room);
    }
  }

  private addBotToRoom(room: RoomInstance): void {
    if (room.engine.getPlayerCount() >= MAX_PLAYERS_PER_ROOM) return;
    const existing = room.engine.getPlayersSnapshot();
    const usedNames = new Set(existing.map((p) => p.name));
    const botName = BOT_NAMES.find((n) => !usedNames.has(n)) ?? `Bot-${this.nextBotNum}`;
    const botId = `bot_${this.nextBotNum++}`;
    const color = this.pickUniqueColor(room, PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)].hex);
    room.engine.addPlayer(botId, botName, color, true);
  }

  private pickUniqueColor(room: RoomInstance, preferred: string): string {
    const used = new Set(room.engine.getPlayersSnapshot().map((p) => p.color.toLowerCase()));
    if (!used.has(preferred.toLowerCase())) return preferred;
    for (const c of PLAYER_COLORS) {
      if (!used.has(c.hex.toLowerCase())) return c.hex;
    }
    return preferred;
  }

  private mergeSettings(base: RoomSettings, patch?: Partial<RoomSettings>): RoomSettings {
    if (!patch) return { ...base };
    const next: RoomSettings = { ...base };
    if (patch.arenaSize === 'small' || patch.arenaSize === 'medium' || patch.arenaSize === 'large') {
      next.arenaSize = patch.arenaSize;
    }
    if (
      patch.powerupRate === 'off' ||
      patch.powerupRate === 'low' ||
      patch.powerupRate === 'normal' ||
      patch.powerupRate === 'insane'
    ) {
      next.powerupRate = patch.powerupRate;
    }
    if (typeof patch.targetScore === 'number' && Number.isFinite(patch.targetScore)) {
      next.targetScore = Math.max(0, Math.min(200, Math.round(patch.targetScore)));
    }
    if (typeof patch.minimapEnabled === 'boolean') next.minimapEnabled = patch.minimapEnabled;
    if (typeof patch.allowCameraToggle === 'boolean') next.allowCameraToggle = patch.allowCameraToggle;
    if (typeof patch.isPublic === 'boolean') next.isPublic = patch.isPublic;
    if (typeof patch.roomName === 'string') {
      const cleaned = patch.roomName.trim().slice(0, 28);
      if (cleaned) next.roomName = cleaned;
    }
    return next;
  }

  private sanitizeName(name: string): string {
    if (typeof name !== 'string') return '';
    return name.trim().replace(/[<>]/g, '').slice(0, 18);
  }

  private sanitizeColor(color: string): string {
    if (typeof color !== 'string') return '';
    return /^#[0-9a-fA-F]{6}$/.test(color) ? color : '';
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `${Date.now().toString(36).toUpperCase().slice(-4)}`;
  }

  private getPublicRooms(): RoomSummary[] {
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.engine.settings.isPublic) continue;
      list.push({
        code: room.code,
        name: room.engine.settings.roomName,
        playerCount: room.engine.getPlayerCount(),
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        phase: room.engine.phase,
        arenaSize: room.engine.settings.arenaSize,
        powerupRate: room.engine.settings.powerupRate
      });
    }
    return list;
  }

  private broadcastRoomUpdated(room: RoomInstance): void {
    this.broadcastToRoom(room, {
      type: 'room_updated',
      roomState: room.engine.getRoomState()
    });
  }

  private broadcastToRoom(room: RoomInstance, msg: ServerMessage): void {
    const raw = JSON.stringify(msg);
    for (const cid of room.clients) {
      const conn = this.clients.get(cid);
      if (conn && conn.ws.readyState === 1) {
        conn.ws.send(raw);
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }
}
