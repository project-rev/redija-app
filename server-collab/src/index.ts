import http from 'node:http';
import { WebSocketServer } from 'ws';
import {
  DEFAULT_MAX_MESSAGE_BYTES,
  DEFAULT_REVALIDATE_INTERVAL_MS,
  InMemoryCollabHub,
  type CollabServerMessage,
} from './collabRoomServer.ts';

const PORT = Number(process.env.PORT || 8080);
const MAX_MESSAGE_BYTES = Number(process.env.MAX_MESSAGE_BYTES || DEFAULT_MAX_MESSAGE_BYTES);
const REVALIDATE_INTERVAL_MS = Number(
  process.env.PERMISSION_REVALIDATE_INTERVAL_MS || DEFAULT_REVALIDATE_INTERVAL_MS,
);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const hub = new InMemoryCollabHub(undefined, { maxMessageBytes: MAX_MESSAGE_BYTES });

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', activeRooms: hub.getActiveRoomCount() }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({
  server,
  maxPayload: MAX_MESSAGE_BYTES,
});

wss.on('connection', (ws, req) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.length > 0 && origin && !ALLOWED_ORIGINS.includes(origin)) {
    ws.close(4403, 'Origin not allowed');
    return;
  }

  const urlPath = req.url ?? '';
  const match = /^\/collab\/([^/?]+)/.exec(urlPath);
  const roomId = match ? decodeURIComponent(match[1]) : '';
  if (!roomId) {
    ws.close(4400, 'Missing room id');
    return;
  }

  let authenticatedPeer: Awaited<ReturnType<InMemoryCollabHub['authenticatePeer']>> = null;

  ws.on('message', async (raw) => {
    const text = typeof raw === 'string' ? raw : raw.toString('utf8');
    if (!authenticatedPeer) {
      try {
        const msg = JSON.parse(text) as CollabServerMessage;
        if (msg.type !== 'auth' || !msg.token) {
          ws.close(4401, 'Auth required');
          return;
        }
        authenticatedPeer = await hub.authenticatePeer(roomId, msg.senderId, msg.token, ws);
      } catch {
        ws.close(4401, 'Invalid auth payload');
      }
      return;
    }

    hub.handleMessage(roomId, authenticatedPeer, text);
  });

  ws.on('close', () => {
    if (authenticatedPeer) {
      hub.removePeer(roomId, authenticatedPeer);
      authenticatedPeer = null;
    }
  });
});

const revalidateTimer = setInterval(() => {
  void hub.revalidateAllPeers();
}, REVALIDATE_INTERVAL_MS);
revalidateTimer.unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`redija-collab ouvindo na porta ${PORT} (somente memória, sem persistência)`);
});

const shutdown = () => {
  clearInterval(revalidateTimer);
  wss.close();
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
