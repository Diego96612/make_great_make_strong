import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRACKS, getTrack, nearestOnTrack, buildTrack, SAMPLE_SPACING, WORLD } from '../../public/games/kart/tracks.js';
import {
  CONFIG, ITEMS, makeRng, angleDiff, pickItem, gridSlot, createRace, step, setInput, useItem,
  setConnected, standings, results, getKart, addLateKart, finishRace, botThink,
} from '../../public/games/kart/engine.js';

const P = (n, bot = false) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `P${i + 1}`, color: '#fff', bot }));

function runSteps(race, n) {
  const events = [];
  for (let i = 0; i < n && !race.ended; i++) events.push(...step(race));
  return events;
}

function skipCountdown(race) {
  return runSteps(race, Math.ceil(CONFIG.countdown * 60) + 2);
}

test('三條賽道都在畫面內、取樣間距接近 10px', () => {
  assert.equal(TRACKS.length, 3);
  for (const t of TRACKS) {
    assert.ok(t.n > 200);
    assert.ok(Math.abs(t.spacing - SAMPLE_SPACING) < 0.5);
    for (const p of t.pts) {
      assert.ok(p.x > t.width / 2 - 10 && p.x < WORLD.w - t.width / 2 + 10, `${t.id} x=${p.x}`);
      assert.ok(p.y > t.width / 2 - 10 && p.y < WORLD.h - t.width / 2 + 10, `${t.id} y=${p.y}`);
      assert.ok(Math.abs(Math.hypot(p.nx, p.ny) - 1) < 1e-9);
    }
  }
});

test('getTrack 找不到時回傳第一條', () => {
  assert.equal(getTrack('forest').id, 'forest');
  assert.equal(getTrack('nope').id, TRACKS[0].id);
});

test('nearestOnTrack：中心線上的點距離為 0，全域與區域搜尋一致', () => {
  const t = TRACKS[0];
  const p = t.pts[50];
  const g = nearestOnTrack(t, p.x, p.y);
  assert.ok(g.dist < 1e-6);
  const l = nearestOnTrack(t, p.x + p.nx * 20, p.y + p.ny * 20, 48, 6);
  assert.ok(Math.abs(l.dist - 20) < 1);
  assert.ok(Math.abs(l.seg - 50) <= 1);
  // window 太大時退回全域搜尋
  const big = nearestOnTrack(t, p.x, p.y, 0, t.n);
  assert.ok(big.dist < 1e-6);
});

test('buildTrack 處理重複控制點不會壞', () => {
  const t = buildTrack({ id: 'x', name: 'x', width: 100, theme: {}, boxes: [0.5], points: [[100, 100], [500, 100], [500, 100], [500, 500], [100, 500]] });
  assert.ok(t.n > 100);
  for (const p of t.pts) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.angle));
});

test('亂數可重現', () => {
  const a = makeRng(42);
  const b = makeRng(42);
  for (let i = 0; i < 10; i++) assert.equal(a(), b());
  const c = makeRng();
  assert.ok(c() >= 0);
});

test('angleDiff 會回到 -π..π', () => {
  assert.ok(Math.abs(angleDiff(0, Math.PI * 3) - Math.PI) < 1e-9 || Math.abs(angleDiff(0, Math.PI * 3) + Math.PI) < 1e-9);
  assert.ok(Math.abs(angleDiff(Math.PI * 3, 0) - Math.PI) < 1e-9 || Math.abs(angleDiff(Math.PI * 3, 0) + Math.PI) < 1e-9);
  assert.ok(Math.abs(angleDiff(0.1, -0.1) + 0.2) < 1e-9);
});

test('道具機率：最後一名比較容易拿到火箭，第一名拿不太到', () => {
  const rng = makeRng(3);
  const count = (place, total) => {
    const c = { rocket: 0, gum: 0, orb: 0, shield: 0 };
    for (let i = 0; i < 4000; i++) c[pickItem(place, total, rng)]++;
    return c;
  };
  const first = count(0, 10);
  const last = count(9, 10);
  const mid = count(5, 10);
  assert.ok(last.rocket > first.rocket * 4);
  assert.ok(first.gum > last.gum * 4);
  assert.ok(mid.orb > 0);
  const solo = count(0, 1);
  assert.ok(solo.rocket > 0 && solo.gum > 0);
  assert.equal(pickItem(0, 1, () => 0.999999), 'rocket');
});

test('起跑格：50 人也不會重疊，而且都在起跑線後面', () => {
  const t = TRACKS[0];
  const slots = Array.from({ length: 50 }, (_, i) => gridSlot(t, i, 50));
  for (let i = 0; i < slots.length; i++) {
    assert.ok(slots[i].progress < 0);
    for (let j = i + 1; j < slots.length; j++) {
      const d = Math.hypot(slots[i].x - slots[j].x, slots[i].y - slots[j].y);
      assert.ok(d >= CONFIG.kartRadius * 1.5, `slot ${i} & ${j} too close: ${d}`);
    }
  }
});

test('倒數 3 秒後才開跑，倒數期間不能動', () => {
  const race = createRace({ track: TRACKS[0], players: P(2), seed: 1 });
  setInput(race, 1, { steer: 0, gas: true });
  const start = { x: race.karts[0].x, y: race.karts[0].y };
  const ev = runSteps(race, 62);
  assert.equal(race.phase, 'countdown');
  assert.equal(ev[0].value, 3);
  assert.deepEqual([race.karts[0].x, race.karts[0].y], [start.x, start.y]);
  assert.ok(ev.some((e) => e.type === 'count' && e.value === 2));
  const ev2 = runSteps(race, 128);
  assert.ok(ev2.some((e) => e.type === 'go'));
  assert.equal(race.phase, 'race');
  runSteps(race, 30);
  assert.ok(race.karts[0].speed > 50);
});

test('油門加速、煞車減速、倒車有上限、放開會慢慢停', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  setInput(race, 1, { gas: true });
  runSteps(race, 40);
  const fast = k.speed;
  assert.ok(fast > 100);
  setInput(race, 1, { brake: true });
  runSteps(race, 120);
  assert.ok(k.speed < 0 && k.speed >= -CONFIG.reverseMax);
  setInput(race, 1, {});
  runSteps(race, 120);
  assert.equal(k.speed, 0);
});

test('setInput 會把轉向限制在 -1..1，未知玩家忽略', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  setInput(race, 1, { steer: 5, gas: 1 });
  assert.equal(race.karts[0].input.steer, 1);
  assert.equal(race.karts[0].input.gas, true);
  setInput(race, 1, { steer: 'abc' });
  assert.equal(race.karts[0].input.steer, 0);
  setInput(race, 99, { steer: 1 });
  setConnected(race, 99, false);
  assert.equal(getKart(race, 99), undefined);
});

test('甩尾夠久放開會加速（藍火 → 橘火）', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  setInput(race, 1, { gas: true });
  runSteps(race, 50);
  // 放到寬廣的地方測，避免跑出賽道
  k.offroad = false;
  setInput(race, 1, { gas: true, drift: true, steer: 1 });
  const ev = runSteps(race, 2);
  assert.ok(ev.some((e) => e.type === 'drift'));
  assert.equal(k.drifting, 1);
  k.driftTime = CONFIG.driftLevel2 + 0.1;
  setInput(race, 1, { gas: true });
  const ev2 = runSteps(race, 1);
  assert.ok(ev2.some((e) => e.type === 'boost' && e.level === 2));
  assert.ok(k.boostTime > 1);
  // 小加速
  k.boostTime = 0;
  k.speed = 250;
  setInput(race, 1, { gas: true, drift: true, steer: -1 });
  runSteps(race, 1);
  k.driftTime = CONFIG.driftLevel1 + 0.01;
  k.offroad = false;
  setInput(race, 1, { gas: true });
  const ev3 = runSteps(race, 1);
  assert.ok(ev3.some((e) => e.type === 'boost' && e.level === 1));
  // 太短的甩尾沒有加速
  k.boostTime = 0;
  k.speed = 250;
  setInput(race, 1, { gas: true, drift: true, steer: 1 });
  runSteps(race, 2);
  setInput(race, 1, { gas: true });
  const ev4 = runSteps(race, 1);
  assert.ok(!ev4.some((e) => e.type === 'boost'));
});

test('跑出賽道會變慢', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.x = 800;
  k.y = 420; // 海灣中間（草地 / 水）
  k.seg = 0;
  k.angle = 0;
  k.moveAngle = 0;
  setInput(race, 1, { gas: true });
  runSteps(race, 10);
  assert.ok(k.offroad);
  runSteps(race, 40);
  assert.ok(k.speed <= CONFIG.maxSpeed * CONFIG.offroadFactor + 1);
});

test('離賽道太遠會被放回賽道', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.x = 800;
  k.y = 450;
  const ev = runSteps(race, Math.ceil(CONFIG.lostRespawn * 60) + 5);
  assert.ok(ev.some((e) => e.type === 'respawn'));
  const near = nearestOnTrack(race.track, k.x, k.y);
  assert.ok(near.dist < race.track.width / 2);
});

test('撞到畫面邊界會被擋住', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.x = 5;
  k.y = -10;
  runSteps(race, 1);
  assert.ok(k.x >= CONFIG.kartRadius && k.y >= CONFIG.kartRadius);
});

test('兩台車重疊會被推開', () => {
  const race = createRace({ track: TRACKS[0], players: P(2), seed: 1 });
  skipCountdown(race);
  const [a, b] = race.karts;
  b.x = a.x;
  b.y = a.y;
  runSteps(race, 1);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 0);
  b.x = a.x + 5;
  b.y = a.y;
  runSteps(race, 1);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= CONFIG.kartRadius * 2 - 0.01);
});

test('吃到道具箱會抽道具，抽完才拿得到，而且箱子會重生', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 5 });
  skipCountdown(race);
  const k = race.karts[0];
  const box = race.boxes[0];
  k.x = box.x;
  k.y = box.y;
  const ev = runSteps(race, 1);
  assert.ok(ev.some((e) => e.type === 'roll'));
  assert.equal(box.active, false);
  assert.equal(k.item, null);
  const ev2 = runSteps(race, Math.ceil(CONFIG.itemRollTime * 60) + 1);
  assert.ok(ev2.some((e) => e.type === 'item'));
  assert.ok(Object.keys(ITEMS).includes(k.item));
  k.x = 20;
  k.y = 20;
  runSteps(race, Math.ceil(CONFIG.boxRespawn * 60));
  assert.equal(box.active, true);
});

test('道具：火箭加速、護盾擋一次', () => {
  const race = createRace({ track: TRACKS[0], players: P(2), seed: 1 });
  skipCountdown(race);
  const [a, b] = race.karts;
  a.item = 'rocket';
  const ev = useItem(race, 1);
  assert.ok(ev.some((e) => e.type === 'use' && e.item === 'rocket'));
  assert.ok(a.boostTime > 0 && a.speed >= CONFIG.maxSpeed);
  assert.equal(a.item, null);
  // 沒道具時不做事
  assert.deepEqual(useItem(race, 1), []);
  assert.deepEqual(useItem(race, 999), []);

  b.item = 'shield';
  useItem(race, 2);
  assert.ok(b.shieldTime > 0);
  b.item = 'gum';
  useItem(race, 2);
  // 換 a 撞上 b 的泡泡糖
  const trap = race.traps[0];
  a.x = trap.x;
  a.y = trap.y;
  a.boostTime = 0;
  const hit = runSteps(race, 1);
  assert.ok(hit.some((e) => e.type === 'hit' && e.id === 1));
  assert.ok(a.spinTime > 0);
  assert.equal(race.traps.length, 0);
});

test('泡泡糖：護盾會擋掉、自己剛放的不會黏到自己', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.item = 'gum';
  useItem(race, 1);
  const tr = race.traps[0];
  k.x = tr.x;
  k.y = tr.y;
  k.speed = 0;
  setInput(race, 1, {});
  runSteps(race, 5);
  assert.equal(k.spinTime, 0);
  k.shieldTime = 5;
  tr.age = 1;
  const ev = runSteps(race, 1);
  assert.ok(ev.some((e) => e.type === 'block'));
  assert.equal(k.shieldTime, 0);
});

test('泡泡糖時間到會消失', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  race.traps.push({ x: 10, y: 890, owner: 1, age: CONFIG.trapLife });
  runSteps(race, 1);
  assert.equal(race.traps.length, 0);
});

test('追蹤電球會追前一名並把他打轉', () => {
  const race = createRace({ track: TRACKS[0], players: P(2), seed: 1 });
  skipCountdown(race);
  const [a, b] = race.karts;
  // b 在前面
  b.progress = 40;
  a.progress = 0;
  a.item = 'orb';
  useItem(race, 1);
  assert.equal(race.orbs[0].target, 2);
  b.x = a.x + Math.cos(a.angle) * 200;
  b.y = a.y + Math.sin(a.angle) * 200;
  b.speed = 0;
  setInput(race, 2, {});
  let hit = false;
  for (let i = 0; i < 120 && !hit; i++) hit = step(race).some((e) => e.type === 'hit' && e.id === 2);
  assert.ok(hit);
  assert.equal(race.orbs.length, 0);
});

test('第一名丟電球會直直飛出去，飛出畫面就消失', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.item = 'orb';
  useItem(race, 1);
  assert.equal(race.orbs[0].target, null);
  runSteps(race, 400);
  assert.equal(race.orbs.length, 0);
});

test('電球壽命到了會消失', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  race.orbs.push({ x: 800, y: 450, angle: 0, owner: 1, target: null, age: CONFIG.orbLife });
  runSteps(race, 1);
  assert.equal(race.orbs.length, 0);
});

test('被打轉時不能控制、轉完恢復', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.spinTime = 0.2;
  const a0 = k.angle;
  setInput(race, 1, { steer: 1, gas: true });
  runSteps(race, 5);
  assert.ok(k.spinAngle > 0);
  assert.equal(k.angle, a0);
  runSteps(race, 20);
  assert.equal(k.spinTime, 0);
  assert.equal(k.spinAngle, 0);
});

test('全部電腦玩家都能在三條賽道跑完 3 圈', () => {
  for (const track of TRACKS) {
    const race = createRace({ track, players: P(8, true), laps: 3, seed: 11 });
    const ev = runSteps(race, 60 * 240);
    assert.ok(race.ended, `${track.id} 沒結束`);
    const res = results(race);
    assert.equal(res.filter((r) => r.finished).length, 8, `${track.id} 有車沒跑完`);
    assert.equal(ev.filter((e) => e.type === 'finish').length, 8);
    assert.ok(ev.some((e) => e.type === 'lap' && e.lap === 3));
    assert.deepEqual(res.map((r) => r.place), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (let i = 1; i < res.length; i++) assert.ok(res[i].time >= res[i - 1].time);
  }
});

test('倒著跑不會增加圈數', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1, laps: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  const t = race.track;
  // 一路往回走
  for (let s = 0; s < t.n; s++) {
    const p = t.pts[(t.n - (s % t.n) - 4 + t.n * 2) % t.n];
    k.x = p.x;
    k.y = p.y;
    step(race);
  }
  assert.equal(k.finished, false);
  assert.ok(k.progress < 0);
  assert.equal(k.lap, 1);
});

test('第一個人完賽後，剩下的人有時間限制', () => {
  const race = createRace({ track: TRACKS[0], players: [...P(1, true), { id: 50, name: '人', color: '#f00' }], laps: 1, seed: 2, config: { finishGrace: 2 } });
  const ev = runSteps(race, 60 * 60);
  assert.ok(race.ended);
  assert.ok(ev.some((e) => e.type === 'end'));
  const res = results(race);
  assert.equal(res[0].bot, true);
  assert.equal(res[1].finished, false);
  assert.equal(res[1].place, 2);
  // 結束後 step 不再產生事件
  assert.deepEqual(step(race), []);
});

test('斷線的玩家不擋比賽結束、輸入會被清空', () => {
  const race = createRace({ track: TRACKS[0], players: [...P(1, true), { id: 50, name: '人', color: '#f00' }], laps: 1, seed: 2 });
  setInput(race, 50, { gas: true, steer: 1 });
  setConnected(race, 50, false);
  assert.deepEqual(getKart(race, 50).input, { steer: 0, gas: false, brake: false, drift: false });
  runSteps(race, 60 * 60);
  assert.ok(race.ended);
  setConnected(race, 50, true);
  assert.equal(getKart(race, 50).connected, true);
});

test('沒有車的比賽會直接結束；比賽時間上限', () => {
  const empty = createRace({ track: TRACKS[0], players: [], seed: 1 });
  runSteps(empty, 200);
  assert.ok(empty.ended);
  const long = createRace({ track: TRACKS[0], players: P(1), seed: 1, config: { maxRaceTime: 1 } });
  runSteps(long, 60 * 5);
  assert.ok(long.ended);
});

test('名次排序：完賽者照時間，其他照距離', () => {
  const race = createRace({ track: TRACKS[0], players: P(3), seed: 1 });
  const [a, b, c] = race.karts;
  a.progress = 10;
  b.progress = 50;
  c.finished = true;
  c.finishTime = 30;
  assert.deepEqual(standings(race).map((k) => k.id), [3, 2, 1]);
  a.finished = true;
  a.finishTime = 20;
  assert.deepEqual(standings(race).map((k) => k.id), [1, 3, 2]);
  const order = finishRace(race);
  assert.deepEqual(order.map((k) => k.place), [1, 2, 3]);
  assert.equal(race.phase, 'finished');
});

test('addLateKart 加到最後面', () => {
  const race = createRace({ track: TRACKS[0], players: P(2), seed: 1 });
  const k = addLateKart(race, { id: 9, name: 'late', color: '#000' });
  assert.equal(race.karts.length, 3);
  assert.equal(k.id, 9);
});

test('電腦玩家卡住時會倒車', () => {
  const race = createRace({ track: TRACKS[0], players: P(1, true), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.angle += Math.PI; // 轉向反方向
  k.speed = 0;
  botThink(race, k);
  assert.equal(k.input.brake, true);
  assert.equal(k.input.gas, false);
});

test('完賽後不能再用道具', () => {
  const race = createRace({ track: TRACKS[0], players: P(1), seed: 1 });
  skipCountdown(race);
  const k = race.karts[0];
  k.item = 'rocket';
  k.finished = true;
  assert.deepEqual(useItem(race, 1), []);
  assert.equal(k.item, 'rocket');
});
