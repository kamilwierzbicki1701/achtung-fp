import type { ClientMessage, ServerMessage } from '../shared/types.js';

export type ServerMessageHandler = (msg: ServerMessage) => void;
export type ConnectionStatusHandler = (connected: boolean, rttMs: number) => void;

export class NetworkClient {
  private ws: WebSocket | null = null;
  private handlers = new Set<ServerMessageHandler>();
  private statusHandlers = new Set<ConnectionStatusHandler>();
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private rttMs = 0;
  private connected = false;
  private pendingName = 'Gracz';
  private pendingColor = '#00f5ff';

  connect(name: string, color: string): void {
    this.pendingName = name;
    this.pendingColor = color;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.connected = true;
      this.notifyStatus();
      this.send({ type: 'hello', name: this.pendingName, color: this.pendingColor });
      if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        this.send({ type: 'ping', t: performance.now() });
      }, 3000);
      this.send({ type: 'ping', t: performance.now() });
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.type === 'pong') {
          this.rttMs = Math.max(1, Math.round(performance.now() - msg.t));
          this.notifyStatus();
          return;
        }
        for (const h of this.handlers) {
          h(msg);
        }
      } catch {
        // Ignore bad packet
      }
    });

    ws.addEventListener('close', () => {
      this.connected = false;
      this.notifyStatus();
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = window.setTimeout(() => {
        this.openSocket();
      }, 2000);
    });
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  onMessage(handler: ServerMessageHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  onStatus(handler: ConnectionStatusHandler): () => void {
    this.statusHandlers.add(handler);
    handler(this.connected, this.rttMs);
    return () => this.statusHandlers.delete(handler);
  }

  private notifyStatus(): void {
    for (const h of this.statusHandlers) {
      h(this.connected, this.rttMs);
    }
  }
}
