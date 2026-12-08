import { CATEGORY_COLORS, POWERUP_LIST, POWERUP_MAP, type PowerUpType } from '../shared/powerups.js';
import {
  PLAYER_COLORS,
  type ActiveEffect,
  type GameEventPayload,
  type GamePhase,
  type PlayerNetState,
  type RoomSettings,
  type RoomState,
  type RoomSummary
} from '../shared/types.js';
import type { MobileControls, TiltSensitivity } from './MobileControls.js';
import type { NetworkClient } from './NetworkClient.js';

export class UIController {
  private root: HTMLElement;
  private net: NetworkClient;
  private mobile: MobileControls;
  private localPlayerId: string | null = null;
  private currentRoom: RoomState | null = null;
  private rooms: RoomSummary[] = [];
  private connected = false;
  private rttMs = 0;

  private nickname: string;
  private color: string;
  private encyclopediaOpen = false;
  private toasts: { id: number; text: string; color: string; expiresAt: number }[] = [];
  private nextToastId = 1;

  // Exposed callbacks
  onMuteToggle?: () => boolean;
  onCameraToggle?: () => void;

  // Cached DOM references
  private menuEl!: HTMLElement;
  private lobbyEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private roomsListEl!: HTMLElement;
  private connBadgeEl!: HTMLElement;

  // Lobby refs
  private lobbyCodeEl!: HTMLElement;
  private lobbyPlayersEl!: HTMLElement;
  private lobbySettingsEl!: HTMLElement;
  private lobbyChatEl!: HTMLElement;
  private lobbyActionBtn!: HTMLButtonElement;
  private lobbyReadyBtn!: HTMLButtonElement;
  private addBotBtn!: HTMLButtonElement;
  private encyclopediaEl!: HTMLElement;

  // HUD refs
  private hudScoreListEl!: HTMLElement;
  private hudTargetEl!: HTMLElement;
  private hudPingEl!: HTMLElement;
  private hudMuteBtn!: HTMLButtonElement;
  private hudFeedEl!: HTMLElement;
  private hudCountdownEl!: HTMLElement;
  private hudEffectsEl!: HTMLElement;
  private hudSpectateEl!: HTMLElement;
  private modalOverlayEl!: HTMLElement;
  private modalCardEl!: HTMLElement;
  private vigGhost!: HTMLElement;
  private vigReverse!: HTMLElement;
  private vigEraser!: HTMLElement;
  private vigBlind!: HTMLElement;

  // Mobile & Fullscreen refs
  private touchZoneLeft!: HTMLElement;
  private touchZoneRight!: HTMLElement;
  private touchJumpBtn!: HTMLButtonElement;
  private touchJumpCountEl!: HTMLElement;
  private rotateHintEl!: HTMLElement;
  private mobileModalEl!: HTMLElement;
  private tiltCheckboxEl!: HTMLInputElement;
  private tiltSensEl!: HTMLSelectElement;
  private tiltInvertEl!: HTMLInputElement;
  private tiltErrorEl!: HTMLElement;
  private tiltAngleTextEl!: HTMLElement;
  private tiltDeadzoneEl!: HTMLElement;
  private tiltThumbEl!: HTMLElement;
  private fsButtons: HTMLButtonElement[] = [];

  constructor(root: HTMLElement, net: NetworkClient, mobile: MobileControls) {
    this.root = root;
    this.net = net;
    this.mobile = mobile;
    this.nickname = localStorage.getItem('achtung_fp_nick') || `Pilot-${Math.floor(100 + Math.random() * 899)}`;
    this.color = localStorage.getItem('achtung_fp_color') || PLAYER_COLORS[0].hex;

    this.buildDOM();
    this.bindEvents();
  }

  getTouchElements(): { leftEl: HTMLElement; rightEl: HTMLElement; jumpEl: HTMLElement } {
    return {
      leftEl: this.touchZoneLeft,
      rightEl: this.touchZoneRight,
      jumpEl: this.touchJumpBtn
    };
  }

  syncFullscreenState(isFs: boolean): void {
    for (const btn of this.fsButtons) {
      if (btn.id === 'btn-hud-fs') {
        btn.textContent = isFs ? '🗗' : '⛶';
      } else {
        btn.textContent = isFs ? '🗗 Wyjdź z Pełnego Ekranu' : '⛶ Pełny Ekran (Poziomo)';
      }
    }
  }

  updateTiltMeter(deg: number, threshold: number, left: boolean, right: boolean): void {
    if (!this.tiltThumbEl) return;
    const clamped = Math.max(-45, Math.min(45, deg));
    const pct = ((clamped + 45) / 90) * 100;
    this.tiltThumbEl.style.left = `${pct}%`;
    this.tiltThumbEl.classList.toggle('turning', left || right);

    const deadPct = (threshold / 45) * 50;
    this.tiltDeadzoneEl.style.left = `${50 - deadPct}%`;
    this.tiltDeadzoneEl.style.width = `${deadPct * 2}%`;

    const dirLabel = left ? '◀ LEWO' : right ? 'PRAWO ▶' : 'PROSTO';
    this.tiltAngleTextEl.textContent = `${deg.toFixed(1)}° (${dirLabel})`;
  }

  getProfile(): { name: string; color: string } {
    return { name: this.nickname, color: this.color };
  }

  getMinimapCanvas(): HTMLCanvasElement {
    return this.minimapCanvas;
  }

  setLocalPlayerId(id: string): void {
    this.localPlayerId = id;
  }

  setConnectionStatus(connected: boolean, rttMs: number): void {
    this.connected = connected;
    this.rttMs = rttMs;
    if (this.connBadgeEl) {
      this.connBadgeEl.textContent = connected ? `🟢 Połączono (${rttMs} ms)` : '🔴 Łączenie z serwerem...';
    }
    if (this.hudPingEl) {
      this.hudPingEl.textContent = connected ? `${rttMs} ms` : 'offline';
    }
  }

  setRoomsList(rooms: RoomSummary[]): void {
    this.rooms = rooms;
    this.renderRoomsList();
  }

  setRoomState(room: RoomState | null): void {
    this.currentRoom = room;
    if (!room) {
      this.menuEl.classList.remove('hidden');
      this.lobbyEl.classList.add('hidden');
      this.hudEl.classList.add('hidden');
      this.modalOverlayEl.classList.add('hidden');
      this.clearVignettes();
      return;
    }

    this.menuEl.classList.add('hidden');
    if (room.phase === 'lobby') {
      this.lobbyEl.classList.remove('hidden');
      this.hudEl.classList.add('hidden');
      this.modalOverlayEl.classList.add('hidden');
      this.clearVignettes();
      this.renderLobby();
    } else {
      this.lobbyEl.classList.add('hidden');
      this.hudEl.classList.remove('hidden');
    }
  }

  showError(msg: string): void {
    this.pushToast(`⚠️ ${msg}`, '#ff3355');
    if (!this.menuEl.classList.contains('hidden')) {
      window.alert(msg);
    }
  }

  addChatMessage(senderName: string, senderColor: string, text: string): void {
    const row = document.createElement('div');
    const nameSpan = document.createElement('strong');
    nameSpan.style.color = senderColor;
    nameSpan.textContent = `${senderName}: `;
    const textSpan = document.createElement('span');
    textSpan.textContent = text;
    row.appendChild(nameSpan);
    row.appendChild(textSpan);
    this.lobbyChatEl.appendChild(row);
    this.lobbyChatEl.scrollTop = this.lobbyChatEl.scrollHeight;
  }

  handleGameEvent(ev: GameEventPayload): void {
    switch (ev.kind) {
      case 'round_start':
        this.modalOverlayEl.classList.add('hidden');
        this.pushToast(`🏁 Runda ${ev.roundNumber} — Przygotuj się!`, '#00f5ff');
        break;
      case 'powerup_pickup': {
        const def = POWERUP_MAP[ev.powerup];
        this.pushToast(`${def.icon} ${ev.playerName}: ${def.namePl}`, CATEGORY_COLORS[def.category]);
        break;
      }
      case 'player_died': {
        const why = ev.reason === 'wall' ? 'uderzył w ścianę' : ev.reason === 'headon' ? 'zderzył się czołowo' : 'wjechał w ślad';
        this.pushToast(`💀 ${ev.playerName} ${why}`, ev.playerColor);
        break;
      }
      case 'clear_board':
        this.pushToast(`🧹 ${ev.playerName} wyczyścił całą planszę!`, '#ffcc22');
        break;
      case 'swap':
        this.pushToast(`🌀 Zamiana miejsc: ${ev.p1Name} ↔ ${ev.p2Name}`, '#ff3355');
        break;
      case 'round_over':
        this.showRoundOverModal(ev);
        break;
      case 'match_over':
        this.showMatchOverModal(ev);
        break;
    }
  }

  updateHud(
    tick: number,
    phase: GamePhase,
    countdownSec: number,
    roundNumber: number,
    targetScore: number,
    players: PlayerNetState[],
    globalEffects: ActiveEffect[],
    spectateName: string | null,
    minimapEnabled: boolean
  ): void {
    // Minimap visibility
    this.minimapCanvas.style.display = minimapEnabled ? 'block' : 'none';

    // Countdown banner
    if (phase === 'countdown' && countdownSec > 0) {
      this.hudCountdownEl.classList.remove('hidden');
      this.hudCountdownEl.textContent = String(countdownSec);
    } else {
      this.hudCountdownEl.classList.add('hidden');
    }

    // Scoreboard sorted descending
    this.hudTargetEl.textContent = `Runda ${roundNumber} • Cel: ${targetScore} pkt`;
    const sorted = [...players].sort((a, b) => b.score - a.score);
    this.hudScoreListEl.innerHTML = '';
    for (const p of sorted) {
      const row = document.createElement('div');
      row.className = `hud-score-row${p.alive ? '' : ' dead'}`;
      const left = document.createElement('div');
      left.className = 'row';
      left.style.gap = '6px';
      const dot = document.createElement('span');
      dot.className = 'color-dot';
      dot.style.background = p.color;
      const name = document.createElement('span');
      name.textContent = p.id === this.localPlayerId ? `${p.name} (Ty)` : p.name;
      if (p.id === this.localPlayerId) name.style.fontWeight = '800';
      left.append(dot, name);
      const pts = document.createElement('strong');
      pts.textContent = String(p.score);
      row.append(left, pts);
      this.hudScoreListEl.appendChild(row);
    }

    const local = players.find((p) => p.id === this.localPlayerId);
    const isAlive = Boolean(local?.alive);

    // Spectator banner
    if (!isAlive && phase === 'playing') {
      this.hudSpectateEl.classList.remove('hidden');
      this.hudSpectateEl.textContent = `👁 Obserwujesz: ${spectateName ?? 'Arena'}  •  [Q/E] zmień gracza  •  [V] kamera`;
    } else {
      this.hudSpectateEl.classList.add('hidden');
    }

    // Vignettes
    const hasEffect = (t: PowerUpType) => Boolean(local?.alive && local.effects.some((e) => e.type === t));
    this.vigGhost.classList.toggle('active', hasEffect('ghost_self'));
    this.vigReverse.classList.toggle('active', hasEffect('reverse_others'));
    this.vigEraser.classList.toggle('active', hasEffect('eraser_self'));
    this.vigBlind.classList.toggle('active', hasEffect('blind_others'));

    // Effects + Jump Charges bar + Mobile Jump button highlight
    const jumpCharges = local?.alive ? local.jumpCharges : 0;
    this.touchJumpBtn.classList.toggle('has-charges', jumpCharges > 0);
    this.touchJumpCountEl.textContent = jumpCharges > 0 ? `×${jumpCharges}` : 'SKOK';

    this.hudEffectsEl.innerHTML = '';
    if (local && local.jumpCharges > 0) {
      const pill = document.createElement('div');
      pill.className = 'effect-pill';
      pill.style.borderColor = '#22ff88';
      pill.innerHTML = `<span>🦘</span><span>SKOK [SPACJA] ×${local.jumpCharges}</span>`;
      this.hudEffectsEl.appendChild(pill);
    }

    const combinedEffects: ActiveEffect[] = [...(local?.alive ? local.effects : []), ...globalEffects];
    for (const ef of combinedEffects) {
      const rem = Math.max(0, ef.expiresAtTick - tick);
      if (rem <= 0) continue;
      const def = POWERUP_MAP[ef.type];
      const pct = Math.min(100, Math.round((rem / Math.max(1, ef.durationTicks)) * 100));
      const sec = (rem / 60).toFixed(1);
      const pill = document.createElement('div');
      pill.className = 'effect-pill';
      const color = CATEGORY_COLORS[def.category];
      pill.style.borderColor = color;
      pill.innerHTML = `
        <span>${def.icon}</span>
        <span>${def.namePl} (${sec}s)</span>
        <div class="effect-progress" style="width:${pct}%;background:${color}"></div>
      `;
      this.hudEffectsEl.appendChild(pill);
    }

    // Prune expired feed toasts
    const now = performance.now();
    const before = this.toasts.length;
    this.toasts = this.toasts.filter((t) => t.expiresAt > now);
    if (this.toasts.length !== before) {
      this.renderToasts();
    }
  }

  private clearVignettes(): void {
    this.vigGhost.classList.remove('active');
    this.vigReverse.classList.remove('active');
    this.vigEraser.classList.remove('active');
    this.vigBlind.classList.remove('active');
  }

  private pushToast(text: string, color: string): void {
    this.toasts.push({
      id: this.nextToastId++,
      text,
      color,
      expiresAt: performance.now() + 4200
    });
    if (this.toasts.length > 4) this.toasts.shift();
    this.renderToasts();
  }

  private renderToasts(): void {
    this.hudFeedEl.innerHTML = '';
    for (const t of this.toasts) {
      const div = document.createElement('div');
      div.className = 'feed-toast';
      div.style.borderColor = t.color;
      div.textContent = t.text;
      this.hudFeedEl.appendChild(div);
    }
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <div class="vignette vignette-ghost" id="vig-ghost"></div>
      <div class="vignette vignette-reverse" id="vig-reverse"></div>
      <div class="vignette vignette-eraser" id="vig-eraser"></div>
      <div class="vignette vignette-blind" id="vig-blind"></div>

      <!-- MAIN MENU -->
      <div class="screen-center" id="screen-menu">
        <div class="glass-panel menu-card">
          <div class="stack-col">
            <div>
              <div class="brand-title">ACHTUNG! FP</div>
              <div class="brand-sub">Pierwszoosobowa Arena 3D Online • Wszystkie 19 Supermocy</div>
            </div>

            <div>
              <label class="field-label">Twój Nick</label>
              <input type="text" id="input-nick" maxlength="18" />
            </div>

            <div>
              <label class="field-label">Kolor Neonowy</label>
              <div class="color-grid" id="menu-colors"></div>
            </div>

            <button class="btn btn-accent" id="btn-quick-play">⚡ Szybka Gra (vs 3 Boty)</button>
            <button class="btn btn-primary" id="btn-create-room">➕ Stwórz Własny Pokój</button>

            <div class="row" style="margin-top:4px;">
              <input type="text" id="input-join-code" placeholder="Kod pokoju (np. A7K2)" maxlength="6" style="text-transform:uppercase;" />
              <button class="btn" id="btn-join-code" style="white-space:nowrap;">🔑 Dołącz</button>
            </div>

            <div style="font-size:0.8rem;color:var(--muted);margin-top:4px;" id="conn-badge">🔴 Łączenie...</div>
            <div class="row" style="flex-wrap:wrap;gap:8px;margin-top:2px;">
              <button class="btn btn-sm js-fs-btn" id="btn-menu-fs">⛶ Pełny Ekran (Poziomo)</button>
              <button class="btn btn-sm js-mobile-settings-btn" id="btn-menu-mobile-settings">📱 Sterowanie Telefonem</button>
            </div>
          </div>

          <div class="rooms-box">
            <div class="row" style="justify-content:space-between;">
              <span class="panel-title">🌐 Publiczne Pokoje</span>
              <button class="btn btn-sm" id="btn-refresh-rooms">🔄 Odśwież</button>
            </div>
            <div class="rooms-list" id="rooms-list"></div>
            <div style="margin-top:auto;font-size:0.78rem;color:var(--muted);line-height:1.45;">
              <strong>Sterowanie FPP:</strong> A / D lub ← / → skręt • SPACJA skok • V kamera • M wyciszenie.<br/>
              Zbieraj zielone (dla siebie), czerwone (na wrogów) i niebieskie (globalne) supermoce!
            </div>
          </div>
        </div>
      </div>

      <!-- LOBBY -->
      <div class="screen-center hidden" id="screen-lobby">
        <div class="glass-panel lobby-card">
          <div class="lobby-header">
            <div class="row">
              <span style="font-weight:800;font-size:1.2rem;">POKÓJ:</span>
              <span class="room-code-badge" id="lobby-code">----</span>
              <button class="btn btn-sm" id="btn-copy-link">📋 Kopiuj Link Zaproszenia</button>
            </div>
            <div class="row" style="flex-wrap:wrap;">
              <button class="btn btn-sm js-fs-btn" id="btn-lobby-fs">⛶ Pełny Ekran (Poziomo)</button>
              <button class="btn btn-sm js-mobile-settings-btn" id="btn-lobby-mobile-settings">📱 Sterowanie</button>
              <button class="btn btn-sm" id="btn-toggle-encyclopedia">📖 Encyklopedia Supermocy (19)</button>
              <button class="btn btn-danger btn-sm" id="btn-leave-room">🚪 Wyjdź</button>
            </div>
          </div>

          <div class="encyclopedia-grid hidden" id="lobby-encyclopedia"></div>

          <div class="lobby-grid">
            <div class="panel-box">
              <div class="row" style="justify-content:space-between;">
                <span class="panel-title">👥 Gracze (maks. 8)</span>
                <button class="btn btn-sm" id="btn-add-bot">🤖 + Dodaj Bota</button>
              </div>
              <div class="stack-col" id="lobby-players"></div>
            </div>

            <div class="panel-box">
              <span class="panel-title">⚙️ Ustawienia Areny</span>
              <div class="settings-grid" id="lobby-settings"></div>
              <div class="row" style="margin-top:auto;padding-top:8px;">
                <button class="btn btn-green" id="btn-ready" style="flex:1;">✅ Gotowy</button>
                <button class="btn btn-primary" id="btn-start-match" style="flex:1.2;">🚀 ROZPOCZNIJ GRĘ</button>
              </div>
            </div>

            <div class="panel-box">
              <span class="panel-title">💬 Czat Pokoju</span>
              <div class="chat-log" id="lobby-chat"></div>
              <form class="row" id="chat-form">
                <input type="text" id="chat-input" placeholder="Napisz wiadomość..." maxlength="200" />
                <button class="btn btn-sm btn-primary" type="submit">Wyślij</button>
              </form>
            </div>
          </div>
        </div>
      </div>

      <!-- IN-GAME HUD -->
      <div class="hud-root hidden" id="screen-hud">
        <div class="hud-top-left">
          <div class="hud-box">
            <div class="row" style="justify-content:space-between;margin-bottom:6px;">
              <strong style="font-size:0.82rem;color:var(--cyan);" id="hud-target">Runda 1</strong>
              <span style="font-size:0.74rem;color:var(--muted);" id="hud-ping">0 ms</span>
            </div>
            <div id="hud-score-list"></div>
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="btn-hud-mute">🔊</button>
            <button class="btn btn-sm" id="btn-hud-cam">📷 V</button>
            <button class="btn btn-sm js-fs-btn" id="btn-hud-fs" title="Pełny ekran (poziomo)">⛶</button>
            <button class="btn btn-sm js-mobile-settings-btn" id="btn-hud-mobile-settings" title="Ustawienia sterowania na telefonie">📱</button>
            <button class="btn btn-sm btn-danger" id="btn-hud-leave">Wyjdź</button>
          </div>
        </div>

        <div class="hud-top-right">
          <canvas id="minimap-canvas"></canvas>
        </div>

        <div class="hud-feed" id="hud-feed"></div>
        <div class="hud-countdown hidden" id="hud-countdown">3</div>
        <div class="hud-crosshair"></div>
        <div class="spectator-banner hidden" id="hud-spectate"></div>

        <div class="hud-bottom">
          <div class="effects-bar" id="hud-effects"></div>
          <div class="controls-hint">A / D lub ← / →: Skręt • SPACJA: Skok • V: Kamera • M: Dźwięk</div>
        </div>

        <div class="touch-zones">
          <div class="touch-zone touch-zone-left" id="touch-zone-left">
            <div class="touch-zone-glyph">◀</div>
          </div>
          <div class="touch-zone touch-zone-right" id="touch-zone-right">
            <div class="touch-zone-glyph">▶</div>
          </div>
        </div>

        <button class="touch-jump-btn" id="touch-jump" type="button">
          🦘<span id="touch-jump-count">SKOK</span>
        </button>

        <div class="rotate-hint" id="rotate-hint">
          <span>📱 Obróć telefon poziomo i kliknij ⛶</span>
          <button class="btn btn-sm" id="btn-dismiss-rotate" style="padding:2px 8px;">✕</button>
        </div>

        <div class="overlay-modal hidden" id="modal-overlay">
          <div class="glass-panel modal-card" id="modal-card"></div>
        </div>
      </div>

      <!-- MOBILE SETTINGS MODAL -->
      <div class="overlay-modal mobile-settings-modal hidden" id="mobile-settings-modal">
        <div class="glass-panel mobile-settings-card">
          <div class="row" style="justify-content:space-between;">
            <span class="panel-title" style="font-size:1rem;">📱 Sterowanie na Telefonie</span>
            <button class="btn btn-sm" id="btn-close-mobile-settings">✕</button>
          </div>

          <p style="font-size:0.84rem;color:var(--muted);line-height:1.45;">
            Dotknij <strong>lewej</strong> lub <strong>prawej połowy ekranu</strong>, aby skręcać.
            Opcjonalnie możesz włączyć skręcanie przez <strong>przechył telefonu</strong> (dotyk ekranu zawsze ma pierwszeństwo).
          </p>

          <label class="check-row" style="font-size:0.92rem;font-weight:700;">
            <input type="checkbox" id="set-tilt-enabled" />
            Sterowanie przechyłem telefonu (Żyroskop)
          </label>

          <div id="tilt-error" style="font-size:0.8rem;color:var(--red);display:none;"></div>

          <div class="settings-grid">
            <div>
              <label class="field-label">Czułość przechyłu</label>
              <select id="set-tilt-sens">
                <option value="low">Niska (17°)</option>
                <option value="medium">Średnia (11°)</option>
                <option value="high">Wysoka (7°)</option>
              </select>
            </div>
            <div style="display:flex;align-items:flex-end;padding-bottom:6px;">
              <label class="check-row">
                <input type="checkbox" id="set-tilt-invert" />
                Odwróć kierunek
              </label>
            </div>
          </div>

          <div class="tilt-meter-box">
            <div class="row" style="justify-content:space-between;font-size:0.78rem;color:var(--muted);">
              <span>Test przechyłu na żywo:</span>
              <strong id="tilt-angle-text" style="color:var(--cyan);">0.0° (PROSTO)</strong>
            </div>
            <div class="tilt-meter-track">
              <div class="tilt-meter-deadzone" id="tilt-deadzone"></div>
              <div class="tilt-meter-thumb" id="tilt-thumb" style="left:50%;"></div>
            </div>
          </div>

          <div class="row" style="justify-content:space-between;margin-top:4px;">
            <button class="btn btn-primary js-fs-btn" id="btn-modal-fs" style="flex:1;">⛶ Pełny Ekran (Poziomo)</button>
            <button class="btn" id="btn-ok-mobile-settings">Gotowe</button>
          </div>
        </div>
      </div>
    `;

    // Bind element refs
    this.menuEl = this.root.querySelector('#screen-menu')!;
    this.lobbyEl = this.root.querySelector('#screen-lobby')!;
    this.hudEl = this.root.querySelector('#screen-hud')!;
    this.minimapCanvas = this.root.querySelector('#minimap-canvas')!;
    this.roomsListEl = this.root.querySelector('#rooms-list')!;
    this.connBadgeEl = this.root.querySelector('#conn-badge')!;

    this.lobbyCodeEl = this.root.querySelector('#lobby-code')!;
    this.lobbyPlayersEl = this.root.querySelector('#lobby-players')!;
    this.lobbySettingsEl = this.root.querySelector('#lobby-settings')!;
    this.lobbyChatEl = this.root.querySelector('#lobby-chat')!;
    this.lobbyActionBtn = this.root.querySelector('#btn-start-match')!;
    this.lobbyReadyBtn = this.root.querySelector('#btn-ready')!;
    this.addBotBtn = this.root.querySelector('#btn-add-bot')!;
    this.encyclopediaEl = this.root.querySelector('#lobby-encyclopedia')!;

    this.hudScoreListEl = this.root.querySelector('#hud-score-list')!;
    this.hudTargetEl = this.root.querySelector('#hud-target')!;
    this.hudPingEl = this.root.querySelector('#hud-ping')!;
    this.hudMuteBtn = this.root.querySelector('#btn-hud-mute')!;
    this.hudFeedEl = this.root.querySelector('#hud-feed')!;
    this.hudCountdownEl = this.root.querySelector('#hud-countdown')!;
    this.hudEffectsEl = this.root.querySelector('#hud-effects')!;
    this.hudSpectateEl = this.root.querySelector('#hud-spectate')!;
    this.modalOverlayEl = this.root.querySelector('#modal-overlay')!;
    this.modalCardEl = this.root.querySelector('#modal-card')!;

    this.vigGhost = this.root.querySelector('#vig-ghost')!;
    this.vigReverse = this.root.querySelector('#vig-reverse')!;
    this.vigEraser = this.root.querySelector('#vig-eraser')!;
    this.vigBlind = this.root.querySelector('#vig-blind')!;

    this.touchZoneLeft = this.root.querySelector('#touch-zone-left')!;
    this.touchZoneRight = this.root.querySelector('#touch-zone-right')!;
    this.touchJumpBtn = this.root.querySelector('#touch-jump')!;
    this.touchJumpCountEl = this.root.querySelector('#touch-jump-count')!;
    this.rotateHintEl = this.root.querySelector('#rotate-hint')!;
    this.mobileModalEl = this.root.querySelector('#mobile-settings-modal')!;
    this.tiltCheckboxEl = this.root.querySelector('#set-tilt-enabled')!;
    this.tiltSensEl = this.root.querySelector('#set-tilt-sens')!;
    this.tiltInvertEl = this.root.querySelector('#set-tilt-invert')!;
    this.tiltErrorEl = this.root.querySelector('#tilt-error')!;
    this.tiltAngleTextEl = this.root.querySelector('#tilt-angle-text')!;
    this.tiltDeadzoneEl = this.root.querySelector('#tilt-deadzone')!;
    this.tiltThumbEl = this.root.querySelector('#tilt-thumb')!;
    this.fsButtons = Array.from(this.root.querySelectorAll('.js-fs-btn'));

    const mobSet = this.mobile.getSettings();
    this.tiltCheckboxEl.checked = mobSet.tiltEnabled;
    this.tiltSensEl.value = mobSet.tiltSensitivity;
    this.tiltInvertEl.checked = mobSet.tiltInvert;
    this.updateTiltMeter(0, this.mobile.getThresholdDeg(), false, false);
    this.syncFullscreenState(this.mobile.isFullscreen());

    this.renderColorPicker();
    this.renderEncyclopedia();
    this.renderRoomsList();
  }

  private renderColorPicker(): void {
    const container = this.root.querySelector('#menu-colors')!;
    container.innerHTML = '';
    for (const c of PLAYER_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch${c.hex === this.color ? ' selected' : ''}`;
      btn.style.background = c.hex;
      btn.style.color = c.hex;
      btn.title = c.namePl;
      btn.addEventListener('click', () => {
        this.color = c.hex;
        localStorage.setItem('achtung_fp_color', this.color);
        this.renderColorPicker();
        this.net.send({ type: 'update_profile', name: this.nickname, color: this.color });
      });
      container.appendChild(btn);
    }
  }

  private renderEncyclopedia(): void {
    this.encyclopediaEl.innerHTML = '';
    for (const p of POWERUP_LIST) {
      const card = document.createElement('div');
      card.className = `power-card cat-${p.category}`;
      const catLabel = p.category === 'self' ? 'Dla Ciebie' : p.category === 'others' ? 'Dla Wrogów' : 'Globalna';
      card.innerHTML = `
        <div style="font-weight:800;margin-bottom:2px;">${p.icon} ${p.namePl} <span class="tag">${catLabel}</span></div>
        <div style="color:var(--muted);line-height:1.35;">${p.descPl}</div>
      `;
      this.encyclopediaEl.appendChild(card);
    }
  }

  private renderRoomsList(): void {
    this.roomsListEl.innerHTML = '';
    if (this.rooms.length === 0) {
      this.roomsListEl.innerHTML =
        '<div style="color:var(--muted);font-size:0.86rem;padding:12px;text-align:center;">Brak aktywnych pokoi publicznych. Stwórz nowy lub uruchom Szybką Grę!</div>';
      return;
    }
    for (const r of this.rooms) {
      const row = document.createElement('div');
      row.className = 'room-row';
      const phasePl = r.phase === 'lobby' ? 'Lobby' : 'W trakcie gry';
      row.innerHTML = `
        <div>
          <div class="room-row-title">${this.escapeHtml(r.name)} <span style="color:var(--cyan);">[${r.code}]</span></div>
          <div class="room-row-meta">${r.playerCount}/${r.maxPlayers} graczy • ${phasePl} • Arena: ${r.arenaSize}</div>
        </div>
      `;
      const btn = document.createElement('button');
      btn.className = 'btn btn-sm btn-primary';
      btn.textContent = 'Dołącz';
      btn.addEventListener('click', () => {
        this.syncNickFromInput();
        this.net.send({ type: 'join_room', code: r.code, name: this.nickname, color: this.color });
      });
      row.appendChild(btn);
      this.roomsListEl.appendChild(row);
    }
  }

  private renderLobby(): void {
    if (!this.currentRoom) return;
    const room = this.currentRoom;
    const isHost = room.hostId === this.localPlayerId;

    this.lobbyCodeEl.textContent = room.code;
    this.addBotBtn.disabled = !isHost || room.players.length >= 8;
    this.lobbyActionBtn.classList.toggle('hidden', !isHost);

    const me = room.players.find((p) => p.id === this.localPlayerId);
    this.lobbyReadyBtn.textContent = me?.ready ? '❌ Cofnij Gotowość' : '✅ Jestem Gotowy';

    // Players list
    this.lobbyPlayersEl.innerHTML = '';
    for (const p of room.players) {
      const slot = document.createElement('div');
      slot.className = 'player-slot';
      const left = document.createElement('div');
      left.className = 'row';
      left.style.gap = '8px';
      left.innerHTML = `
        <span class="color-dot" style="background:${p.color};box-shadow:0 0 8px ${p.color};"></span>
        <strong>${this.escapeHtml(p.name)}</strong>
        ${p.isHost ? '<span class="tag tag-host">HOST</span>' : ''}
        ${p.isBot ? '<span class="tag">BOT AI</span>' : ''}
      `;
      const right = document.createElement('div');
      right.className = 'row';
      right.style.gap = '6px';
      const readyTag = document.createElement('span');
      readyTag.className = `tag${p.ready ? ' tag-ready' : ''}`;
      readyTag.textContent = p.ready ? 'GOTOWY' : 'CZEKA';
      right.appendChild(readyTag);
      if (isHost && p.isBot) {
        const rm = document.createElement('button');
        rm.className = 'btn btn-sm btn-danger';
        rm.textContent = '✕';
        rm.addEventListener('click', () => this.net.send({ type: 'remove_bot', botId: p.id }));
        right.appendChild(rm);
      }
      slot.append(left, right);
      this.lobbyPlayersEl.appendChild(slot);
    }

    // Settings
    const s = room.settings;
    const disabledAttr = isHost ? '' : 'disabled';
    this.lobbySettingsEl.innerHTML = `
      <div>
        <label class="field-label">Nazwa Pokoju</label>
        <input type="text" id="set-name" value="${this.escapeAttr(s.roomName)}" maxlength="28" ${disabledAttr} />
      </div>
      <div>
        <label class="field-label">Rozmiar Areny</label>
        <select id="set-arena" ${disabledAttr}>
          <option value="small" ${s.arenaSize === 'small' ? 'selected' : ''}>Mała (90m)</option>
          <option value="medium" ${s.arenaSize === 'medium' ? 'selected' : ''}>Średnia (120m)</option>
          <option value="large" ${s.arenaSize === 'large' ? 'selected' : ''}>Duża (160m)</option>
        </select>
      </div>
      <div>
        <label class="field-label">Supermoce</label>
        <select id="set-powerups" ${disabledAttr}>
          <option value="off" ${s.powerupRate === 'off' ? 'selected' : ''}>Wyłączone (Klasyk)</option>
          <option value="low" ${s.powerupRate === 'low' ? 'selected' : ''}>Rzadko</option>
          <option value="normal" ${s.powerupRate === 'normal' ? 'selected' : ''}>Normalnie</option>
          <option value="insane" ${s.powerupRate === 'insane' ? 'selected' : ''}>Szaleństwo!</option>
        </select>
      </div>
      <div>
        <label class="field-label">Punkty do Wygranej (0 = Auto)</label>
        <input type="number" id="set-score" min="0" max="200" value="${s.targetScore}" ${disabledAttr} />
      </div>
      <label class="check-row">
        <input type="checkbox" id="set-minimap" ${s.minimapEnabled ? 'checked' : ''} ${disabledAttr} />
        Minimapa taktyczna
      </label>
      <label class="check-row">
        <input type="checkbox" id="set-cam" ${s.allowCameraToggle ? 'checked' : ''} ${disabledAttr} />
        Przełączanie kamery (V)
      </label>
      <label class="check-row">
        <input type="checkbox" id="set-public" ${s.isPublic ? 'checked' : ''} ${disabledAttr} />
        Pokój publiczny na liście
      </label>
    `;

    if (isHost) {
      const sendPatch = (patch: Partial<RoomSettings>) => this.net.send({ type: 'update_settings', settings: patch });
      this.lobbySettingsEl.querySelector('#set-name')?.addEventListener('change', (e) => {
        sendPatch({ roomName: (e.target as HTMLInputElement).value });
      });
      this.lobbySettingsEl.querySelector('#set-arena')?.addEventListener('change', (e) => {
        sendPatch({ arenaSize: (e.target as HTMLSelectElement).value as RoomSettings['arenaSize'] });
      });
      this.lobbySettingsEl.querySelector('#set-powerups')?.addEventListener('change', (e) => {
        sendPatch({ powerupRate: (e.target as HTMLSelectElement).value as RoomSettings['powerupRate'] });
      });
      this.lobbySettingsEl.querySelector('#set-score')?.addEventListener('change', (e) => {
        sendPatch({ targetScore: Number((e.target as HTMLInputElement).value) || 0 });
      });
      this.lobbySettingsEl.querySelector('#set-minimap')?.addEventListener('change', (e) => {
        sendPatch({ minimapEnabled: (e.target as HTMLInputElement).checked });
      });
      this.lobbySettingsEl.querySelector('#set-cam')?.addEventListener('change', (e) => {
        sendPatch({ allowCameraToggle: (e.target as HTMLInputElement).checked });
      });
      this.lobbySettingsEl.querySelector('#set-public')?.addEventListener('change', (e) => {
        sendPatch({ isPublic: (e.target as HTMLInputElement).checked });
      });
    }
  }

  private showRoundOverModal(ev: Extract<GameEventPayload, { kind: 'round_over' }>): void {
    this.modalOverlayEl.classList.remove('hidden');
    const title = ev.winnerName
      ? `<span style="color:${ev.winnerColor ?? '#fff'}">🏆 Runda dla: ${this.escapeHtml(ev.winnerName)}!</span>`
      : '💥 Remis w rundzie!';
    const rows = ev.standings
      .map(
        (s) => `
      <div class="standing-row">
        <div class="row" style="gap:8px;">
          <span class="color-dot" style="background:${s.color}"></span>
          <strong>${this.escapeHtml(s.name)}</strong>
        </div>
        <div>${s.roundPoints > 0 ? `<span style="color:var(--green);margin-right:8px;">+${s.roundPoints}</span>` : ''}<strong>${s.score} pkt</strong></div>
      </div>`
      )
      .join('');
    this.modalCardEl.innerHTML = `
      <h2 style="font-size:1.5rem;">${title}</h2>
      <div class="standings-list">${rows}</div>
      <div style="color:var(--muted);font-size:0.86rem;">Kolejna runda wystartuje automatycznie...</div>
    `;
  }

  private showMatchOverModal(ev: Extract<GameEventPayload, { kind: 'match_over' }>): void {
    this.modalOverlayEl.classList.remove('hidden');
    const isHost = this.currentRoom?.hostId === this.localPlayerId;
    const rows = ev.standings
      .map(
        (s, idx) => `
      <div class="standing-row">
        <div class="row" style="gap:8px;">
          <span>${idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}</span>
          <span class="color-dot" style="background:${s.color}"></span>
          <strong>${this.escapeHtml(s.name)}</strong>
        </div>
        <strong>${s.score} pkt</strong>
      </div>`
      )
      .join('');

    this.modalCardEl.innerHTML = `
      <div style="font-size:2.4rem;">🏆</div>
      <h2 style="font-size:1.6rem;">Mecz Zakończony!</h2>
      <div style="font-size:1.1rem;font-weight:800;color:${ev.winnerColor ?? '#00f5ff'}">
        Zwycięzca: ${this.escapeHtml(ev.winnerName ?? 'Brak')}
      </div>
      <div class="standings-list">${rows}</div>
      ${
        isHost
          ? `<div class="row" style="justify-content:center;margin-top:8px;">
              <button class="btn btn-primary" id="btn-rematch">🔄 Zagraj Ponownie</button>
              <button class="btn" id="btn-back-lobby">🏠 Powrót do Lobby</button>
            </div>`
          : `<div style="color:var(--muted);font-size:0.85rem;">Oczekiwanie na decyzję hosta...</div>`
      }
    `;

    if (isHost) {
      this.modalCardEl.querySelector('#btn-rematch')?.addEventListener('click', () => {
        this.net.send({ type: 'start_match' });
      });
      this.modalCardEl.querySelector('#btn-back-lobby')?.addEventListener('click', () => {
        this.net.send({ type: 'return_to_lobby' });
      });
    }
  }

  private syncNickFromInput(): void {
    const inp = this.root.querySelector('#input-nick') as HTMLInputElement;
    const val = inp.value.trim().slice(0, 18);
    if (val) {
      this.nickname = val;
      localStorage.setItem('achtung_fp_nick', val);
    }
  }

  private bindEvents(): void {
    const nickInp = this.root.querySelector('#input-nick') as HTMLInputElement;
    nickInp.value = this.nickname;
    nickInp.addEventListener('change', () => {
      this.syncNickFromInput();
      this.net.send({ type: 'update_profile', name: this.nickname, color: this.color });
    });

    this.root.querySelector('#btn-quick-play')!.addEventListener('click', () => {
      this.syncNickFromInput();
      this.net.send({
        type: 'create_room',
        settings: { roomName: `Arena ${this.nickname}`, isPublic: false },
        quickBotCount: 3,
        autoStart: true
      });
    });

    this.root.querySelector('#btn-create-room')!.addEventListener('click', () => {
      this.syncNickFromInput();
      this.net.send({
        type: 'create_room',
        settings: { roomName: `Pokój ${this.nickname}`, isPublic: true },
        quickBotCount: 0,
        autoStart: false
      });
    });

    this.root.querySelector('#btn-join-code')!.addEventListener('click', () => {
      this.syncNickFromInput();
      const code = (this.root.querySelector('#input-join-code') as HTMLInputElement).value.trim().toUpperCase();
      if (!code) return;
      this.net.send({ type: 'join_room', code, name: this.nickname, color: this.color });
    });

    this.root.querySelector('#btn-refresh-rooms')!.addEventListener('click', () => {
      this.net.send({ type: 'list_rooms' });
    });

    // Lobby buttons
    this.root.querySelector('#btn-copy-link')!.addEventListener('click', async () => {
      if (!this.currentRoom) return;
      const link = `${window.location.origin}/?room=${this.currentRoom.code}`;
      try {
        await navigator.clipboard.writeText(link);
        this.pushToast('📋 Skopiowano link zaproszenia!', '#00f5ff');
      } catch {
        window.prompt('Skopiuj link zaproszenia:', link);
      }
    });

    this.root.querySelector('#btn-toggle-encyclopedia')!.addEventListener('click', () => {
      this.encyclopediaOpen = !this.encyclopediaOpen;
      this.encyclopediaEl.classList.toggle('hidden', !this.encyclopediaOpen);
    });

    this.root.querySelector('#btn-leave-room')!.addEventListener('click', () => {
      this.net.send({ type: 'leave_room' });
    });

    this.addBotBtn.addEventListener('click', () => {
      this.net.send({ type: 'add_bot' });
    });

    this.lobbyReadyBtn.addEventListener('click', () => {
      this.net.send({ type: 'toggle_ready' });
    });

    this.lobbyActionBtn.addEventListener('click', () => {
      this.net.send({ type: 'start_match' });
    });

    this.root.querySelector('#chat-form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = this.root.querySelector('#chat-input') as HTMLInputElement;
      const text = inp.value.trim();
      if (!text) return;
      this.net.send({ type: 'chat', text });
      inp.value = '';
    });

    // HUD buttons
    this.hudMuteBtn.addEventListener('click', () => {
      if (this.onMuteToggle) {
        const muted = this.onMuteToggle();
        this.hudMuteBtn.textContent = muted ? '🔇' : '🔊';
      }
    });

    this.root.querySelector('#btn-hud-cam')!.addEventListener('click', () => {
      this.onCameraToggle?.();
    });

    this.root.querySelector('#btn-hud-leave')!.addEventListener('click', () => {
      this.net.send({ type: 'leave_room' });
    });

    // Fullscreen buttons (Menu, Lobby, HUD, Modal)
    for (const btn of this.fsButtons) {
      btn.addEventListener('click', async () => {
        const isFs = await this.mobile.toggleFullscreen();
        this.syncFullscreenState(isFs);
      });
    }

    // Mobile Settings Modal open/close
    for (const btn of this.root.querySelectorAll('.js-mobile-settings-btn')) {
      btn.addEventListener('click', () => {
        this.tiltErrorEl.style.display = 'none';
        this.mobileModalEl.classList.remove('hidden');
      });
    }
    const closeMobileModal = () => this.mobileModalEl.classList.add('hidden');
    this.root.querySelector('#btn-close-mobile-settings')!.addEventListener('click', closeMobileModal);
    this.root.querySelector('#btn-ok-mobile-settings')!.addEventListener('click', closeMobileModal);

    this.tiltCheckboxEl.addEventListener('change', async () => {
      this.tiltErrorEl.style.display = 'none';
      const want = this.tiltCheckboxEl.checked;
      const res = await this.mobile.setTiltEnabled(want);
      if (!res.ok) {
        this.tiltCheckboxEl.checked = false;
        this.tiltErrorEl.textContent = res.error ?? 'Nie udało się włączyć czujnika przechyłu.';
        this.tiltErrorEl.style.display = 'block';
      }
    });

    this.tiltSensEl.addEventListener('change', () => {
      this.mobile.setSensitivity(this.tiltSensEl.value as TiltSensitivity);
      const st = this.mobile.getTiltState();
      this.updateTiltMeter(st.deg, st.threshold, st.left, st.right);
    });

    this.tiltInvertEl.addEventListener('change', () => {
      this.mobile.setInvert(this.tiltInvertEl.checked);
    });

    this.root.querySelector('#btn-dismiss-rotate')!.addEventListener('click', () => {
      this.rotateHintEl.classList.add('dismissed');
    });
  }

  private escapeHtml(str: string): string {
    return str.replace(/[&<>"']/g, (c) => {
      switch (c) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  private escapeAttr(str: string): string {
    return this.escapeHtml(str);
  }
}
