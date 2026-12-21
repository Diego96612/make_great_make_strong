// HTTP 靜態檔案 + WebSocket 轉送伺服器
// 主畫面（screen）負責跑遊戲，手機（controller）只送按鍵，伺服器只做轉送與房間管理
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { RoomManager, publicPlayer, normalizeCode } from './rooms.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PUBLIC_DIR = path.resolve(HERE, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const ROUTES = { '/': '/index.html', '/play': '/play.html', '/p': '/play.html' };

/** 把網址路徑對應到 public 內的檔案，擋掉 ../ 之類的跳脫 */
export function resolveStatic(urlPath, root = PUBLIC_DIR) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const mapped = ROUTES[decoded] ?? decoded;
  const full = path.resolve(root, '.' + path.posix.normalize('/' + mapped));
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

/** 找出本機的區網 IPv4，HOST_IP 放第一個 */
export function lanAddresses(hostIp, interfaces = os.networkInterfaces()) {
  const list = [];
  for (const addrs of Object.values(interfaces)) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) list.push(a.address);
    }
  }
  // 常見的私人網段排前面（家用路由器多半是 192.168.x.x）
  const score = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  list.sort((a, b) => score(a) - score(b));
  if (hostIp) return [hostIp, ...list.filter((ip) => ip !== hostIp)];
  return list;
}

function sendJson(ws, obj) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
}

/**
 * @param {object} [opts]
 * @param {number} [opts.port]
 * @param {string} [opts.host]
 * @param {string} [opts.publicUrl]
 * @param {string} [opts.hostIp]
 * @param {number} [opts.maxPlayers]
 * @param {boolean} [opts.inDocker] 預設偵測 /.dockerenv
 * @param {number} [opts.screenGraceMs] 主畫面斷線後保留房間的時間
 * @param {number} [opts.heartbeatMs]
 * @param {(msg:string)=>void} [opts.log]
 */
export function createApp(opts = {}) {
  const {
    port = 3000,
    host = '0.0.0.0',
    publicUrl = '',
    hostIp = '',
    maxPlayers = 0,
    inDocker = existsSync('/.dockerenv'),
    screenGraceMs = 60_000,
    heartbeatMs = 15_000,
    log = () => {},
  } = opts;

  const rooms = new RoomManager({ maxPlayers });
  let stopping = false;
  /** code -> { screen: ws|null, controllers: Map<clientId, ws>, closeTimer } */
  const live = new Map();

  function liveFor(code) {
    let l = live.get(code);
    if (!l) {
      l = { screen: null, controllers: new Map(), closeTimer: null };
      live.set(code, l);
    }
    return l;
  }

  function closeRoom(code, reason = 'room-closed') {
    const l = live.get(code);
    if (l) {
      clearTimeout(l.closeTimer);
      for (const ws of l.controllers.values()) {
        sendJson(ws, { type: 'room-closed', reason });
        ws.close(4000, reason);
      }
      live.delete(code);
    }
    rooms.deleteRoom(code);
    log(`房間 ${code} 已關閉`);
  }

  async function handleHttp(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/healthz') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        return res.end('ok');
      }
      if (p === '/api/info') {
        res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
        // 在 Docker 裡看到的是容器內部 IP，手機連不到，除非有指定 HOST_IP
        const lanIps = inDocker && !hostIp ? [] : lanAddresses(hostIp);
        return res.end(JSON.stringify({ publicUrl, lanIps, maxPlayers, inDocker }));
      }
      if (p === '/api/rooms') {
        res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
        return res.end(JSON.stringify(rooms.listRooms()));
      }
      if (p === '/api/qr') {
        const text = (url.searchParams.get('text') || '').slice(0, 500);
        if (!text) {
          res.writeHead(400);
          return res.end('missing text');
        }
        const svg = await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
        res.writeHead(200, { 'content-type': MIME['.svg'], 'cache-control': 'no-store' });
        return res.end(svg);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        return res.end();
      }
      const file = resolveStatic(p);
      if (!file) {
        res.writeHead(400);
        return res.end('bad path');
      }
      const st = await stat(file).catch(() => null);
      if (!st || !st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('找不到檔案');
      }
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch (err) {
      log(`HTTP 錯誤：${err.message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end('server error');
    }
  }

  const server = http.createServer(handleHttp);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
  // HTTP 伺服器的錯誤（例如連接埠被占用）由 start() 回報，這裡不要讓它變成未處理錯誤
  wss.on('error', () => {});

  function attachScreen(ws, url) {
    const wantCode = normalizeCode(url.searchParams.get('room'));
    const token = url.searchParams.get('token');
    let room = wantCode ? rooms.getRoom(wantCode) : null;
    if (!room || room.hostToken !== token) room = rooms.createRoom();
    const l = liveFor(room.code);
    clearTimeout(l.closeTimer);
    l.closeTimer = null;
    if (l.screen && l.screen !== ws) {
      sendJson(l.screen, { type: 'replaced' });
      l.screen.close(4001, 'replaced');
    }
    l.screen = ws;
    sendJson(ws, {
      type: 'room',
      code: room.code,
      token: room.hostToken,
      players: rooms.connectedPlayers(room).map(publicPlayer),
    });
    for (const c of l.controllers.values()) sendJson(c, { type: 'screen', online: true });
    log(`主畫面連上房間 ${room.code}`);

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg?.type !== 'send') return;
      const payload = { type: 'msg', data: msg.data };
      if (msg.to === 'all') {
        for (const c of l.controllers.values()) sendJson(c, payload);
        return;
      }
      const targets = Array.isArray(msg.to) ? msg.to : [msg.to];
      for (const p of room.players.values()) {
        if (targets.includes(p.id)) sendJson(l.controllers.get(p.clientId), payload);
      }
    });

    ws.on('close', () => {
      if (l.screen !== ws || stopping) return;
      l.screen = null;
      for (const c of l.controllers.values()) sendJson(c, { type: 'screen', online: false });
      l.closeTimer = setTimeout(() => closeRoom(room.code, 'screen-gone'), screenGraceMs);
      l.closeTimer.unref?.();
      log(`主畫面離開房間 ${room.code}，${screenGraceMs / 1000} 秒內沒回來就關閉`);
    });
  }

  function attachController(ws, url) {
    const code = normalizeCode(url.searchParams.get('room'));
    const result = rooms.join(code, {
      clientId: url.searchParams.get('cid'),
      name: url.searchParams.get('name'),
    });
    if ('error' in result) {
      sendJson(ws, { type: 'error', code: result.error });
      ws.close(4002, result.error);
      return;
    }
    const { player } = result;
    const l = liveFor(code);
    const old = l.controllers.get(player.clientId);
    if (old && old !== ws) {
      sendJson(old, { type: 'replaced' });
      old.close(4001, 'replaced');
    }
    l.controllers.set(player.clientId, ws);
    sendJson(ws, { type: 'joined', player: publicPlayer(player), code, screenOnline: !!l.screen });
    sendJson(l.screen, { type: 'join', player: publicPlayer(player) });
    log(`玩家 ${player.name} 加入 ${code}`);

    ws.on('message', (raw) => {
      let data;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        return;
      }
      sendJson(l.screen, { type: 'input', from: player.id, data });
    });

    ws.on('close', () => {
      if (l.controllers.get(player.clientId) !== ws) return;
      l.controllers.delete(player.clientId);
      rooms.disconnect(code, player.clientId);
      sendJson(l.screen, { type: 'leave', id: player.id });
      log(`玩家 ${player.name} 離開 ${code}`);
    });
  }

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('error', () => {});
    const url = new URL(req.url, 'http://localhost');
    const role = url.searchParams.get('role');
    if (role === 'screen') attachScreen(ws, url);
    else if (role === 'controller') attachController(ws, url);
    else ws.close(4003, 'unknown role');
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  return {
    server,
    rooms,
    closeRoom,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      });
    },
    stop() {
      stopping = true;
      clearInterval(heartbeat);
      for (const code of [...live.keys()]) closeRoom(code, 'server-stop');
      for (const ws of wss.clients) ws.terminate();
      return new Promise((resolve) => {
        wss.close(() => server.close(() => resolve()));
      });
    },
  };
}
