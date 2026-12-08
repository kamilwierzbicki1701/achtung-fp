import './styles.css';
import { POWERUP_MAP } from '../shared/powerups.js';
import type { GamePhase, RoomState } from '../shared/types.js';
import { MinimapRenderer } from './MinimapRenderer.js';
import { MobileControls } from './MobileControls.js';
import { NetworkClient } from './NetworkClient.js';
import { SceneRenderer } from './SceneRenderer.js';
import { SoundEngine } from './SoundEngine.js';
import { UIController } from './UIController.js';

const canvasContainer = document.getElementById('canvas-container')!;
const appRoot = document.getElementById('app')!;

if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
  document.body.classList.add('is-touch');
}
window.addEventListener(
  'touchstart',
  () => {
    document.body.classList.add('is-touch');
    sound.init();
  },
  { once: true, passive: true }
);

const net = new NetworkClient();
const sound = new SoundEngine();
const scene = new SceneRenderer(canvasContainer);
const mobile = new MobileControls();
const ui = new UIController(appRoot, net, mobile);
const minimap = new MinimapRenderer(ui.getMinimapCanvas());

const touchEls = ui.getTouchElements();
mobile.attachTouchZones(touchEls.leftEl, touchEls.rightEl, touchEls.jumpEl);

const updateMinimapSize = (): void => {
  const compact = window.innerHeight <= 520 || window.innerWidth <= 640;
  minimap.resize(compact ? 120 : 200);
};
updateMinimapSize();
window.addEventListener('resize', updateMinimapSize);
window.addEventListener('orientationchange', updateMinimapSize);

let localPlayerId: string | null = null;
let currentRoom: RoomState | null = null;
let currentPhase: GamePhase = 'lobby';
let lastCountdownSec = 0;
let seq = 0;

// Keyboard + Mobile Input State
const keys = new Set<string>();
let lastSentLeft = false;
let lastSentRight = false;
let lastSentJump = false;

function sendInputIfNeeded(force = false): void {
  if (!currentRoom || (currentPhase !== 'playing' && currentPhase !== 'countdown')) return;
  const activeEl = document.activeElement;
  const typing = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

  const mob = mobile.getCombinedMobileInput();
  const left = !typing && (keys.has('KeyA') || keys.has('ArrowLeft') || mob.left);
  const right = !typing && (keys.has('KeyD') || keys.has('ArrowRight') || mob.right);
  const jump = !typing && (keys.has('Space') || keys.has('KeyW') || keys.has('ArrowUp') || mob.jump);

  if (force || left !== lastSentLeft || right !== lastSentRight || jump !== lastSentJump) {
    lastSentLeft = left;
    lastSentRight = right;
    lastSentJump = jump;
    net.send({ type: 'input', left, right, jump, seq: ++seq });
  }
}

window.addEventListener('keydown', (e) => {
  sound.init();
  const activeEl = document.activeElement;
  const typing = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
  if (typing) return;

  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space'].includes(e.code)) {
    e.preventDefault();
  }

  if (!e.repeat) {
    if (e.code === 'KeyM') {
      const muted = sound.toggleMute();
      const btn = document.getElementById('btn-hud-mute');
      if (btn) btn.textContent = muted ? '🔇' : '🔊';
    } else if (e.code === 'KeyV') {
      if (!currentRoom || currentRoom.settings.allowCameraToggle) {
        scene.toggleCameraMode();
      }
    } else if (e.code === 'KeyQ') {
      scene.cycleSpectateTarget(-1);
    } else if (e.code === 'KeyE') {
      scene.cycleSpectateTarget(1);
    }
  }

  keys.add(e.code);
  sendInputIfNeeded();
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  sendInputIfNeeded();
});

window.addEventListener('blur', () => {
  keys.clear();
  sendInputIfNeeded(true);
});

window.addEventListener('pointerdown', () => sound.init(), { once: true });

ui.onMuteToggle = () => {
  sound.init();
  return sound.toggleMute();
};

ui.onCameraToggle = () => {
  if (!currentRoom || currentRoom.settings.allowCameraToggle) {
    scene.toggleCameraMode();
  }
};

mobile.onInputChange = () => {
  sound.init();
  sendInputIfNeeded();
};

mobile.onTiltVisual = (deg, threshold, left, right) => {
  ui.updateTiltMeter(deg, threshold, left, right);
};

mobile.onFullscreenChange = (isFs) => {
  ui.syncFullscreenState(isFs);
};

net.onStatus((connected, rtt) => {
  ui.setConnectionStatus(connected, rtt);
});

net.onMessage((msg) => {
  switch (msg.type) {
    case 'welcome':
      localPlayerId = msg.playerId;
      scene.setLocalPlayerId(msg.playerId);
      ui.setLocalPlayerId(msg.playerId);
      ui.setRoomsList(msg.rooms);
      // Auto-join via ?room=CODE invite URL if present
      {
        const params = new URLSearchParams(window.location.search);
        const inviteCode = params.get('room')?.trim().toUpperCase();
        if (inviteCode) {
          const prof = ui.getProfile();
          net.send({ type: 'join_room', code: inviteCode, name: prof.name, color: prof.color });
          window.history.replaceState({}, '', window.location.pathname);
        }
      }
      break;

    case 'rooms_list':
      ui.setRoomsList(msg.rooms);
      break;

    case 'room_joined':
      currentRoom = msg.roomState;
      currentPhase = msg.roomState.phase;
      ui.setRoomState(msg.roomState);
      scene.setFullTrails(msg.fullTrails);
      minimap.setFullTrails(msg.fullTrails);
      break;

    case 'room_updated':
      currentRoom = msg.roomState;
      currentPhase = msg.roomState.phase;
      ui.setRoomState(msg.roomState);
      break;

    case 'room_left':
      currentRoom = null;
      currentPhase = 'lobby';
      scene.clearTrails();
      minimap.clearTrails();
      scene.updateGameState('lobby', 120, [], [], false);
      sound.updateEngineHum(false, 0, 0);
      ui.setRoomState(null);
      break;

    case 'error':
      ui.showError(msg.message);
      break;

    case 'chat_msg':
      ui.addChatMessage(msg.senderName, msg.senderColor, msg.text);
      break;

    case 'game_event': {
      const ev = msg.event;
      ui.handleGameEvent(ev);
      if (ev.kind === 'round_start') {
        lastCountdownSec = 0;
        scene.clearTrails();
        minimap.clearTrails();
      } else if (ev.kind === 'powerup_pickup') {
        const def = POWERUP_MAP[ev.powerup];
        sound.playPowerUp(def.category);
        scene.spawnExplosion(ev.x, 1.3, ev.z, def.auraColor, 18);
      } else if (ev.kind === 'jump') {
        sound.playJump();
        scene.spawnExplosion(ev.x, 0.6, ev.z, '#22ff88', 12);
      } else if (ev.kind === 'player_died') {
        sound.playDeath(ev.playerId === localPlayerId);
        scene.spawnExplosion(ev.x, 1.1, ev.z, ev.playerColor, 36);
      } else if (ev.kind === 'clear_board') {
        sound.playClearBoard();
        scene.clearTrails();
        minimap.clearTrails();
      } else if (ev.kind === 'swap') {
        sound.playSwap();
        scene.spawnExplosion(ev.x1, 1.3, ev.z1, '#ff3355', 22);
        scene.spawnExplosion(ev.x2, 1.3, ev.z2, '#ff3355', 22);
      } else if (ev.kind === 'match_over') {
        sound.playWin();
      }
      break;
    }

    case 'state_tick': {
      const prevPhase = currentPhase;
      currentPhase = msg.phase;
      if (currentRoom) {
        currentRoom.phase = msg.phase;
      }
      if (msg.phase === 'playing' && prevPhase !== 'playing') {
        (document.activeElement as HTMLElement | null)?.blur?.();
        lastSentLeft = false;
        lastSentRight = false;
        lastSentJump = false;
        sendInputIfNeeded(true);
      }

      if (msg.phase === 'countdown' && msg.countdownSec > 0 && msg.countdownSec !== lastCountdownSec) {
        lastCountdownSec = msg.countdownSec;
        sound.playCountdown(false);
      } else if (msg.phase === 'playing' && lastCountdownSec !== -1) {
        lastCountdownSec = -1;
        sound.playCountdown(true);
      }

      const noWalls = msg.globalEffects.some((e) => e.type === 'no_walls');
      if (msg.erasedSegmentIds.length > 0) {
        sound.playErase();
      }

      scene.applyTrailDeltas(msg.newSegments, msg.erasedSegmentIds);
      scene.updateGameState(msg.phase, msg.arenaSize, msg.players, msg.powerups, noWalls);

      minimap.setArenaSize(msg.arenaSize);
      minimap.applySegmentDeltas(msg.newSegments, msg.erasedSegmentIds);

      const local = msg.players.find((p) => p.id === localPlayerId);
      const isBlinded = Boolean(local?.alive && local.effects.some((e) => e.type === 'blind_others'));
      const minimapOn = currentRoom ? currentRoom.settings.minimapEnabled : true;
      if (minimapOn) {
        minimap.render(msg.players, msg.powerups, localPlayerId, noWalls, isBlinded);
      }

      sound.updateEngineHum(
        msg.phase === 'playing' && Boolean(local?.alive),
        local?.speed ?? 16,
        local?.y ?? 0
      );

      ui.updateHud(
        msg.tick,
        msg.phase,
        msg.countdownSec,
        msg.roundNumber,
        msg.targetScore,
        msg.players,
        msg.globalEffects,
        scene.getSpectateTargetName(),
        minimapOn
      );
      break;
    }
  }
});

// Connect on load
const initialProfile = ui.getProfile();
net.connect(initialProfile.name, initialProfile.color);

// Main 60/144fps Render Loop
function animate(): void {
  requestAnimationFrame(animate);
  scene.renderFrame();
}
requestAnimationFrame(animate);
