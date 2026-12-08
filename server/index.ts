import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import type { ClientMessage } from '../shared/types.js';
import { RoomManager } from './RoomManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root whether running via tsx (server/index.ts) or compiled (dist-server/server/index.js)
const projectRoot = fs.existsSync(path.resolve(__dirname, '../../dist'))
  ? path.resolve(__dirname, '../..')
  : path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');

const app = express();
const server = http.createServer(app);
const roomManager = new RoomManager();

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: roomManager.getRoomCount() });
});

if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const clientId = roomManager.registerClient(ws);

  ws.on('message', (data) => {
    try {
      const parsed = JSON.parse(data.toString()) as ClientMessage;
      if (parsed && typeof parsed.type === 'string') {
        roomManager.handleMessage(clientId, parsed);
      }
    } catch {
      // Ignore malformed payloads
    }
  });

  ws.on('close', () => {
    roomManager.disconnectClient(clientId);
  });

  ws.on('error', () => {
    roomManager.disconnectClient(clientId);
  });
});

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
  console.log(`[ACHTUNG! FP] Serwer uruchomiony na http://localhost:${PORT}`);
});
