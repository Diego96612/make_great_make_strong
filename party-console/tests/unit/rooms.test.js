import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, colorFor, sanitizeName, normalizeCode, publicPlayer, COLORS } from '../../server/rooms.js';

test('房間代碼是 4 個大寫字母，不含 I 和 O', () => {
  const rm = new RoomManager();
  for (let i = 0; i < 200; i++) {
    const { code } = rm.createRoom();
    assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  }
  assert.equal(rm.rooms.size, 200);
});

test('代碼重複時會重新產生', () => {
  let n = 0;
  const seq = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1];
  const rm = new RoomManager({ randomInt: () => seq[n++ % seq.length] });
  const a = rm.createRoom();
  const b = rm.createRoom();
  assert.notEqual(a.code, b.code);
});

test('一直撞代碼會丟出錯誤', () => {
  const rm = new RoomManager({ randomInt: () => 0 });
  rm.createRoom();
  assert.throws(() => rm.createRoom(), /無法產生房間代碼/);
});

test('預設沒有人數上限：100 人都能加入且顏色不重複', () => {
  const rm = new RoomManager();
  const room = rm.createRoom();
  const colors = new Set();
  for (let i = 0; i < 100; i++) {
    const r = rm.join(room.code, { clientId: `c${i}`, name: `P${i}` });
    assert.ok(!('error' in r));
    colors.add(r.player.color);
  }
  assert.equal(rm.connectedPlayers(room).length, 100);
  assert.equal(colors.size, 100);
});

test('有設上限時會回 ROOM_FULL', () => {
  const rm = new RoomManager({ maxPlayers: 2 });
  const room = rm.createRoom();
  rm.join(room.code, { clientId: 'a' });
  rm.join(room.code, { clientId: 'b' });
  assert.deepEqual(rm.join(room.code, { clientId: 'c' }), { error: 'ROOM_FULL' });
});

test('找不到房間回 NO_ROOM', () => {
  const rm = new RoomManager();
  assert.deepEqual(rm.join('ZZZZ', { clientId: 'a' }), { error: 'NO_ROOM' });
});

test('同一個 clientId 重新連線會拿回同一個玩家與顏色', () => {
  const rm = new RoomManager();
  const room = rm.createRoom();
  const first = rm.join(room.code, { clientId: 'phone1', name: '阿明' });
  rm.join(room.code, { clientId: 'phone2', name: '小華' });
  rm.disconnect(room.code, 'phone1');
  assert.equal(rm.connectedPlayers(room).length, 1);
  const again = rm.join(room.code.toLowerCase(), { clientId: 'phone1', name: '阿明2' });
  assert.equal(again.rejoined, true);
  assert.equal(again.player.id, first.player.id);
  assert.equal(again.player.color, first.player.color);
  assert.equal(again.player.name, '阿明2');
});

test('沒給 clientId 也能加入', () => {
  const rm = new RoomManager();
  const room = rm.createRoom();
  const r = rm.join(room.code, {});
  assert.ok(r.player.clientId.length > 10);
  assert.equal(r.player.name, '玩家1');
});

test('disconnect 不存在的玩家回 null', () => {
  const rm = new RoomManager();
  const room = rm.createRoom();
  assert.equal(rm.disconnect(room.code, 'nope'), null);
  assert.equal(rm.disconnect('XXXX', 'nope'), null);
});

test('listRooms 與 deleteRoom', () => {
  const rm = new RoomManager();
  const room = rm.createRoom();
  rm.join(room.code, { clientId: 'a' });
  assert.deepEqual(rm.listRooms(), [{ code: room.code, players: 1 }]);
  assert.equal(rm.deleteRoom(room.code), true);
  assert.deepEqual(rm.listRooms(), []);
});

test('名字清理：去掉 HTML 與控制字元、最多 12 字', () => {
  assert.equal(sanitizeName('<b>阿明</b>', 'x'), 'b阿明/b');
  assert.equal(sanitizeName('  a\u0000b   c ', 'x'), 'ab c');
  assert.equal(sanitizeName('一二三四五六七八九十十一十二', 'x').length, 12);
  assert.equal(sanitizeName('   ', '預設'), '預設');
  assert.equal(sanitizeName(undefined, '預設'), '預設');
  assert.equal(Array.from(sanitizeName('😀😀😀😀😀😀😀😀😀😀😀😀😀😀', 'x')).length, 12);
});

test('代碼正規化', () => {
  assert.equal(normalizeCode(' ab-cd '), 'ABCD');
  assert.equal(normalizeCode(null), '');
});

test('顏色：前 12 個用固定色票，之後自動產生', () => {
  assert.equal(colorFor(0), COLORS[0]);
  assert.match(colorFor(12), /^hsl\(\d+, 80%, 58%\)$/);
  assert.notEqual(colorFor(12), colorFor(13));
});

test('publicPlayer 不會外洩 clientId', () => {
  const p = publicPlayer({ id: 1, clientId: 'secret', name: 'a', color: '#fff', order: 1, connected: true, colorIndex: 0 });
  assert.deepEqual(Object.keys(p).sort(), ['color', 'connected', 'id', 'name', 'order']);
});
