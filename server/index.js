import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { RoomManager } from './roomManager.js';
import { buildScalingTable, MAX_PLAYERS } from './scaling.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const HTTP_CLIENT_TTL_MS = 12_000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const addrs = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        addrs.push({ interface: name, address: info.address });
      }
    }
  }
  return addrs;
}

function readJsonBody(req, maxBytes = 32_768) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export function createAppServer({ port = PORT, host = HOST } = {}) {
  const roomManager = new RoomManager();
  const httpSessions = new Map(); // cid -> { cid, roomCode, playerId, queue, lastSeen, ws }

  function dispatchMessage(session, msg) {
    if (!msg || typeof msg !== 'object') return;
    const send = (obj) => {
      if (session.ws && session.ws.readyState === 1) {
        session.ws.send(JSON.stringify(obj));
      }
    };

    switch (msg.type) {
      case 'create_room': {
        if (session.roomCode && session.playerId) {
          roomManager.removePlayer(session.roomCode, session.playerId);
        }
        const { room, player } = roomManager.createRoom({
          layout: msg.layout,
          hostName: msg.name,
          shipId: msg.shipId,
          ws: session.ws,
        });
        session.roomCode = room.code;
        session.playerId = player.id;
        send({ type: 'joined', code: room.code, playerId: player.id });
        roomManager.broadcastLobby(room);
        break;
      }

      case 'join_room': {
        if (session.roomCode && session.playerId) {
          roomManager.removePlayer(session.roomCode, session.playerId);
        }
        const result = roomManager.addPlayer(msg.code, {
          name: msg.name,
          shipId: msg.shipId,
          bot: !!msg.bot,
          ws: session.ws,
        });
        if (result.error) {
          send({ type: 'error', message: result.error });
          return;
        }
        session.roomCode = result.room.code;
        session.playerId = result.player.id;
        send({ type: 'joined', code: result.room.code, playerId: result.player.id });
        roomManager.broadcastLobby(result.room);
        break;
      }

      case 'update_choice': {
        if (!session.roomCode || !session.playerId) return;
        roomManager.updatePlayerChoice(session.roomCode, session.playerId, msg);
        break;
      }

      case 'set_layout': {
        if (!session.roomCode || !session.playerId) return;
        roomManager.setLayout(session.roomCode, session.playerId, msg.layout);
        break;
      }

      case 'reorder_slot': {
        if (!session.roomCode || !session.playerId) return;
        roomManager.reorderSlot(
          session.roomCode,
          session.playerId,
          msg.targetPlayerId,
          msg.direction
        );
        break;
      }

      case 'start_match': {
        if (!session.roomCode || !session.playerId) return;
        const res = roomManager.startMatch(session.roomCode, session.playerId);
        if (res.error) send({ type: 'error', message: res.error });
        break;
      }

      case 'return_lobby': {
        if (!session.roomCode || !session.playerId) return;
        roomManager.returnToLobby(session.roomCode, session.playerId);
        break;
      }

      case 'input': {
        if (!session.roomCode || !session.playerId) return;
        roomManager.handleInput(session.roomCode, session.playerId, msg);
        break;
      }

      case 'ping': {
        send({ type: 'pong', ts: msg.ts });
        break;
      }

      default:
        break;
    }
  }

  function getOrCreateHttpSession(cid) {
    const cleanId = String(cid || '').trim().slice(0, 64);
    if (!cleanId) return null;
    let session = httpSessions.get(cleanId);
    if (!session) {
      session = {
        cid: cleanId,
        roomCode: null,
        playerId: null,
        queue: [],
        waiter: null,
        lastSeen: Date.now(),
        ws: null,
      };
      // Duck-typed ws adapter so RoomManager broadcasts seamlessly into HTTP poll queues
      session.ws = {
        readyState: 1,
        send(raw) {
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            return;
          }
          if (parsed.type === 'state') {
            const idx = session.queue.findIndex((m) => m.type === 'state');
            if (idx !== -1) {
              parsed.events = [...(session.queue[idx].events || []), ...(parsed.events || [])];
              session.queue[idx] = parsed;
              if (session.waiter) session.waiter();
              return;
            }
          }
          session.queue.push(parsed);
          if (session.queue.length > 40) session.queue.shift();
          if (session.waiter) session.waiter();
        },
      };
      httpSessions.set(cleanId, session);
    }
    session.lastSeen = Date.now();
    return session;
  }

  function closeHttpSession(cid) {
    const session = httpSessions.get(cid);
    if (!session) return;
    session.ws.readyState = 3;
    if (session.waiter) session.waiter();
    if (session.roomCode && session.playerId) {
      roomManager.removePlayer(session.roomCode, session.playerId);
    }
    httpSessions.delete(cid);
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    // HTTP Fallback Transport: send command and drain queued messages
    if (pathname === '/api/send' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const session = getOrCreateHttpSession(body.cid);
        if (!session) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing cid' }));
          return;
        }
        if (body.msg) dispatchMessage(session, body.msg);
        const messages = session.queue.splice(0, session.queue.length);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ ok: true, messages }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
      return;
    }

    // HTTP Fallback Transport: smart long-poll (returns immediately when data is queued,
    // or waits up to 4s when idle in lobby to prevent proxy rate-limiting)
    if (pathname === '/api/poll' && req.method === 'GET') {
      const cid = reqUrl.searchParams.get('cid');
      const session = getOrCreateHttpSession(cid);
      if (!session) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing cid' }));
        return;
      }

      const flush = () => {
        if (res.writableEnded) return;
        session.lastSeen = Date.now();
        const messages = session.queue.splice(0, session.queue.length);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify({ ok: true, messages }));
      };

      const wantLongPoll = reqUrl.searchParams.get('wait') === '1';
      if (!wantLongPoll || session.queue.length > 0) {
        flush();
        return;
      }

      // Hold up to 4 seconds until an event arrives
      if (session.waiter) session.waiter();
      const timer = setTimeout(() => {
        session.waiter = null;
        flush();
      }, 4000);
      session.waiter = () => {
        clearTimeout(timer);
        session.waiter = null;
        flush();
      };
      req.on('close', () => {
        clearTimeout(timer);
        if (session.waiter) session.waiter = null;
      });
      return;
    }

    // HTTP Fallback Transport: explicit disconnect
    if (pathname === '/api/disconnect' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        if (body.cid) closeHttpSession(String(body.cid));
      } catch {
        // ignore
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }

    // API: LAN network info + active rooms
    if (pathname === '/api/network-info') {
      const addrs = getLanAddresses();
      const requestHost = req.headers.host || `localhost:${port}`;
      const primaryIp = addrs[0]?.address || null;
      const rawProto = String(req.headers['x-forwarded-proto'] || 'http');
      const protocol = rawProto.split(',')[0].trim() || 'http';
      const isLocalhost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requestHost);
      const lanUrl =
        isLocalhost && primaryIp ? `http://${primaryIp}:${port}` : `${protocol}://${requestHost}`;

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          port,
          maxPlayers: MAX_PLAYERS,
          lanAddresses: addrs,
          lanUrl,
          requestOrigin: `${protocol}://${requestHost}`,
          activeRooms: Array.from(roomManager.rooms.values()).map((r) => ({
            code: r.code,
            players: r.engine.getActivePlayers().length,
            maxPlayers: MAX_PLAYERS,
            layout: r.layout,
            state: r.engine.state,
          })),
        })
      );
      return;
    }

    // API: QR code SVG for easy phone Wi-Fi joining
    if (pathname === '/api/qr') {
      const targetUrl = reqUrl.searchParams.get('url') || `http://localhost:${port}`;
      try {
        const svg = await QRCode.toString(targetUrl, {
          type: 'svg',
          margin: 2,
          color: { dark: '#000000', light: '#FFFFFF' },
        });
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
        res.end(svg);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // API: Scaling curve preview for 1..10 players
    if (pathname === '/api/scaling') {
      const wave = Math.max(1, Number(reqUrl.searchParams.get('wave') || 1));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ wave, maxPlayers: MAX_PLAYERS, table: buildScalingTable(wave) }));
      return;
    }

    // Static file serving
    let relPath = pathname === '/' ? '/index.html' : pathname;
    if (relPath === '/sim') relPath = '/sim.html';
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    });
  });

  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    const session = { roomCode: null, playerId: null, ws };

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      dispatchMessage(session, msg);
    });

    ws.on('close', () => {
      if (session.roomCode && session.playerId) {
        roomManager.removePlayer(session.roomCode, session.playerId);
      }
    });
  });

  // 60 Hz authoritative fixed-timestep simulation loop + keepalive & reaper
  const TICK_MS = 1000 / 60;
  let reaperTick = 0;
  const interval = setInterval(() => {
    roomManager.tickAll(1 / 60);
    reaperTick += 1;
    if (reaperTick % 120 === 0) {
      const now = Date.now();
      for (const [cid, s] of httpSessions.entries()) {
        if (now - s.lastSeen > HTTP_CLIENT_TTL_MS) {
          closeHttpSession(cid);
        }
      }
      roomManager.pruneEmptyRooms(30_000, now);
    }
    // Send WebSocket ping every 20s so Render/cloud proxies never drop idle lobby connections
    if (reaperTick % 1200 === 0) {
      for (const client of wss.clients) {
        if (client.readyState === 1) client.ping();
      }
    }
  }, TICK_MS);
  interval.unref();

  server.on('close', () => {
    clearInterval(interval);
    for (const cid of Array.from(httpSessions.keys())) {
      closeHttpSession(cid);
    }
    for (const client of wss.clients) {
      client.terminate();
    }
    wss.close();
  });

  return { server, wss, roomManager };
}

// Start directly when executed as main entry
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const { server } = createAppServer({ port: PORT, host: HOST });
  server.listen(PORT, HOST, () => {
    const addrs = getLanAddresses();
    console.log('\n=== DUAL SQUAD — LAN Wi-Fi Co-op Server (1–10 Phones) ===');
    console.log(`  Local:     http://localhost:${PORT}`);
    console.log(`  Simulator: http://localhost:${PORT}/sim`);
    if (addrs.length > 0) {
      for (const a of addrs) {
        console.log(`  Wi-Fi LAN (${a.interface}): http://${a.address}:${PORT}`);
      }
    }
    console.log('=========================================================\n');
  });
}
