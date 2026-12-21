// 功能測試：啟動真的伺服器，用 WebSocket 模擬主畫面與大量手機
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../../server/app.js';

let app;
let base;
let wsBase;

before(async () => {
  app = createApp({ port: 0, host: '127.0.0.1', screenGraceMs: 300, heartbeatMs: 200, publicUrl: 'http://example.test:3000' });
  const port = await app.start();
  base = `http://127.0.0.1:${port}`;
  wsBase = `ws://127.0.0.1:${port}/ws`;
});

after(async () => {
  await app.stop();
});

/** 開一條連線並把收到的訊息排隊 */
function client(query) {
  const ws = new WebSocket(`${wsBase}?${new URLSearchParams(query)}`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const i = waiters.findIndex((w) => w.pred(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else queue.push(msg);
  });
  const closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)));
  return {
    ws,
    closed,
    next(pred = () => true, ms = 3000) {
      const i = queue.findIndex(pred);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        waiters.push(w);
        setTimeout(() => {
          const k = waiters.indexOf(w);
          if (k >= 0) {
            waiters.splice(k, 1);
            reject(new Error('等不到訊息'));
          }
        }, ms);
      });
    },
    send(obj) {
      ws.send(JSON.stringify(obj));
    },
    close() {
      ws.close();
      return closed;
    },
  };
}

const type = (t) => (m) => m.type === t;

test('靜態頁面、API 與 QR Code', async () => {
  let r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(await r.text(), /拿出手機掃描加入/);

  r = await fetch(`${base}/play`);
  assert.match(await r.text(), /加入派對/);

  r = await fetch(`${base}/games/kart/engine.js`);
  assert.match(r.headers.get('content-type'), /javascript/);

  r = await fetch(`${base}/healthz`);
  assert.equal(await r.text(), 'ok');

  r = await fetch(`${base}/api/info`);
  const info = await r.json();
  assert.equal(info.publicUrl, 'http://example.test:3000');
  assert.ok(Array.isArray(info.lanIps));

  r = await fetch(`${base}/api/qr?text=${encodeURIComponent('http://x/play?room=ABCD')}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<svg/);

  r = await fetch(`${base}/api/qr`);
  assert.equal(r.status, 400);

  r = await fetch(`${base}/nope.html`);
  assert.equal(r.status, 404);

  r = await fetch(`${base}/games`);
  assert.equal(r.status, 404);

  r = await fetch(`${base}/%E0%A4%A`);
  assert.equal(r.status, 400);

  r = await fetch(`${base}/`, { method: 'POST' });
  assert.equal(r.status, 405);

  r = await fetch(`${base}/`, { method: 'HEAD' });
  assert.equal(r.status, 200);
});

test('未知角色會被斷線', async () => {
  const c = client({ role: 'hacker' });
  assert.equal(await c.closed, 4003);
});

test('房間不存在時手機收到 NO_ROOM', async () => {
  const c = client({ role: 'controller', room: 'ZZZZ', cid: 'x', name: 'x' });
  const m = await c.next(type('error'));
  assert.equal(m.code, 'NO_ROOM');
  assert.equal(await c.closed, 4002);
});

test('完整流程：開房、30 支手機加入、轉送輸入與訊息、離線與重連', async () => {
  const screen = client({ role: 'screen' });
  const room = await screen.next(type('room'));
  assert.match(room.code, /^[A-Z]{4}$/);
  assert.deepEqual(room.players, []);

  const rooms = await (await fetch(`${base}/api/rooms`)).json();
  assert.ok(rooms.some((r) => r.code === room.code));

  const phones = [];
  for (let i = 0; i < 30; i++) {
    const c = client({ role: 'controller', room: room.code.toLowerCase(), cid: `cid-${i}`, name: `玩家<${i}>` });
    const joined = await c.next(type('joined'));
    assert.equal(joined.screenOnline, true);
    assert.equal(joined.player.name, `玩家${i}`);
    phones.push({ c, player: joined.player });
    const j = await screen.next(type('join'));
    assert.equal(j.player.id, joined.player.id);
  }
  const ids = new Set(phones.map((p) => p.player.id));
  assert.equal(ids.size, 30);
  assert.equal(new Set(phones.map((p) => p.player.color)).size, 30);

  // 手機 → 主畫面
  phones[3].c.send({ t: 'ctl', s: 1, g: true });
  const input = await screen.next(type('input'));
  assert.equal(input.from, phones[3].player.id);
  assert.deepEqual(input.data, { t: 'ctl', s: 1, g: true });

  // 壞掉的 JSON 會被忽略
  phones[3].c.ws.send('not json');
  screen.ws.send('not json');
  screen.send({ type: 'other' });

  // 主畫面 → 指定手機
  screen.send({ type: 'send', to: phones[5].player.id, data: { kind: 'buzz', ms: 10 } });
  assert.deepEqual((await phones[5].c.next(type('msg'))).data, { kind: 'buzz', ms: 10 });
  // 主畫面 → 多支手機
  screen.send({ type: 'send', to: [phones[6].player.id, phones[7].player.id], data: { kind: 'x' } });
  await phones[6].c.next(type('msg'));
  await phones[7].c.next(type('msg'));
  // 主畫面 → 全部
  screen.send({ type: 'send', to: 'all', data: { kind: 'lobby' } });
  await Promise.all(phones.map((p) => p.c.next((m) => m.type === 'msg' && m.data.kind === 'lobby')));

  // 手機斷線 → 主畫面收到 leave；用同一個 cid 回來拿回同一個 id
  await phones[0].c.close();
  const leave = await screen.next(type('leave'));
  assert.equal(leave.id, phones[0].player.id);
  const back = client({ role: 'controller', room: room.code, cid: 'cid-0', name: '回來了' });
  const rejoined = await back.next(type('joined'));
  assert.equal(rejoined.player.id, phones[0].player.id);
  assert.equal(rejoined.player.color, phones[0].player.color);
  const rj = await screen.next(type('join'));
  assert.equal(rj.player.name, '回來了');

  // 同一支手機開第二個分頁：舊的被踢掉
  const dup = client({ role: 'controller', room: room.code, cid: 'cid-1', name: 'dup' });
  await dup.next(type('joined'));
  await phones[1].c.next(type('replaced'));
  assert.equal(await phones[1].c.closed, 4001);
  // 被取代的舊連線關閉時，不應該送 leave
  await screen.next(type('join'));

  // 主畫面重新整理（帶 token）→ 同一個房間、玩家都還在
  await screen.close();
  await phones[2].c.next((m) => m.type === 'screen' && m.online === false);
  const screen2 = client({ role: 'screen', room: room.code, token: room.token });
  const room2 = await screen2.next(type('room'));
  assert.equal(room2.code, room.code);
  assert.equal(room2.players.length, 30);
  await phones[2].c.next((m) => m.type === 'screen' && m.online === true);

  // 第二個主畫面用同一組 token 搶房間：舊的被取代
  const screen3 = client({ role: 'screen', room: room.code, token: room.token });
  await screen3.next(type('room'));
  await screen2.next(type('replaced'));

  // token 錯誤 → 開新房間
  const other = client({ role: 'screen', room: room.code, token: 'wrong' });
  const otherRoom = await other.next(type('room'));
  assert.notEqual(otherRoom.code, room.code);
  await other.close();

  // 主畫面離開超過寬限時間 → 房間關閉，手機收到 room-closed
  await screen3.close();
  const closed = await phones[4].c.next(type('room-closed'), 3000);
  assert.equal(closed.reason, 'screen-gone');
  assert.equal(await phones[4].c.closed, 4000);
  for (const p of phones) p.c.ws.terminate();
  back.ws.terminate();
  dup.ws.terminate();
});

test('有設人數上限時第 3 人收到 ROOM_FULL', async () => {
  const limited = createApp({ port: 0, host: '127.0.0.1', maxPlayers: 2 });
  const port = await limited.start();
  const url = `ws://127.0.0.1:${port}/ws`;
  const open = (q) => new WebSocket(`${url}?${new URLSearchParams(q)}`);
  const first = (ws) => new Promise((r) => ws.once('message', (m) => r(JSON.parse(m.toString()))));
  const s = open({ role: 'screen' });
  const { code } = await first(s);
  const a = open({ role: 'controller', room: code, cid: 'a' });
  await first(a);
  const b = open({ role: 'controller', room: code, cid: 'b' });
  await first(b);
  const c = open({ role: 'controller', room: code, cid: 'c' });
  assert.deepEqual(await first(c), { type: 'error', code: 'ROOM_FULL' });
  await limited.stop();
});

test('心跳：沒回 pong 的連線會被切斷', async () => {
  const hb = createApp({ port: 0, host: '127.0.0.1', heartbeatMs: 50 });
  const port = await hb.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=screen`, { autoPong: false });
  await new Promise((r) => ws.once('message', r));
  const code = await new Promise((r) => ws.on('close', r));
  assert.ok(code === 1006 || code === 1005);
  await hb.stop();
});

test('記錄函式會收到訊息、port 被占用時 start 會失敗', async () => {
  const logs = [];
  const a = createApp({ port: 0, host: '127.0.0.1', log: (m) => logs.push(m) });
  const port = await a.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?role=screen`);
  await new Promise((r) => ws.once('message', r));
  assert.ok(logs.some((l) => l.includes('主畫面連上房間')));
  const b = createApp({ port, host: '127.0.0.1' });
  await assert.rejects(b.start());
  ws.terminate();
  await a.stop();
});

test('在 Docker 裡沒指定 HOST_IP 時不回報容器內部 IP', async () => {
  const d = createApp({ port: 0, host: '127.0.0.1', inDocker: true });
  const port = await d.start();
  const info = await (await fetch(`http://127.0.0.1:${port}/api/info`)).json();
  assert.deepEqual(info.lanIps, []);
  assert.equal(info.inDocker, true);
  await d.stop();
  const h = createApp({ port: 0, host: '127.0.0.1', inDocker: true, hostIp: '192.168.1.77' });
  const port2 = await h.start();
  const info2 = await (await fetch(`http://127.0.0.1:${port2}/api/info`)).json();
  assert.equal(info2.lanIps[0], '192.168.1.77');
  await h.stop();
});
