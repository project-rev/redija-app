import http from 'node:http';
import { WebSocketServer } from 'ws';
import { InMemoryCollabHub, type CollabServerMessage } from './collabRoomServer.ts';

const PORT = Number(process.env.PORT || 8080);
const hub = new InMemoryCollabHub();

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', activeRooms: hub.getActiveRoomCount() }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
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

server.listen(PORT, '0.0.0.0', () => {
  console.log(`redija-collab ouvindo na porta ${PORT} (somente memória, sem persistência)`);
});

const shutdown = () => {
  wss.close();
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
