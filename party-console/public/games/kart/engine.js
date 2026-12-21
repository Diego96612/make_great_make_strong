// 《旋風卡丁》遊戲邏輯：純函式風格，瀏覽器跟 Node 測試共用
import { WORLD, nearestOnTrack } from './tracks.js';

export const CONFIG = {
  laps: 3,
  countdown: 3,
  maxSpeed: 300,
  accel: 330,
  brakeDecel: 620,
  reverseMax: 90,
  coastDecel: 170,
  offroadFactor: 0.45,
  turnRate: 2.8,
  driftTurnBonus: 1.3,
  gripNormal: 14,
  gripDrift: 3.2,
  kartRadius: 13,
  driftMinSpeed: 140,
  driftLevel1: 0.55,
  driftLevel2: 1.35,
  boostSmall: 0.55,
  boostBig: 1.1,
  boostFactor: 1.38,
  spinTime: 1.1,
  boxRadius: 13,
  boxRespawn: 3,
  itemRollTime: 0.9,
  rocketTime: 1.7,
  shieldTime: 8,
  orbSpeed: 520,
  orbTurn: 4.5,
  orbLife: 5,
  trapRadius: 13,
  trapLife: 30,
  finishGrace: 30,
  maxRaceTime: 600,
  lostRespawn: 2.5,
  trackWindow: 12,
};

export const ITEMS = {
  rocket: { name: '渦輪火箭', icon: '🚀' },
  gum: { name: '泡泡糖陷阱', icon: '🍬' },
  orb: { name: '追蹤電球', icon: '🔮' },
  shield: { name: '護盾泡泡', icon: '🛡️' },
};

// 依照名次決定拿到道具的機率：落後越多，越容易拿到好道具
const ITEM_WEIGHTS = {
  front: { gum: 45, shield: 35, orb: 15, rocket: 5 },
  middle: { gum: 25, shield: 20, orb: 30, rocket: 25 },
  back: { gum: 5, shield: 15, orb: 35, rocket: 45 },
};

/** 可重現的亂數（mulberry32） */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function pickItem(placeIndex, total, rng) {
  const frac = total <= 1 ? 0 : placeIndex / (total - 1);
  const table = total <= 1 ? ITEM_WEIGHTS.middle : frac < 0.3 ? ITEM_WEIGHTS.front : frac > 0.7 ? ITEM_WEIGHTS.back : ITEM_WEIGHTS.middle;
  const entries = Object.entries(table);
  const sum = entries.reduce((s, [, w]) => s + w, 0);
  let r = rng() * sum;
  for (const [item, w] of entries) {
    r -= w;
    if (r < 0) return item;
  }
  return entries[entries.length - 1][0];
}

/** 起跑格位置：在終點線後方排排站，人數多就往後多排幾排 */
export function gridSlot(track, index, total) {
  const cols = total > 24 ? 4 : 3;
  const row = Math.floor(index / cols);
  const col = index % cols;
  const back = 3 + row * 3;
  const i = (((-back) % track.n) + track.n) % track.n;
  const p = track.pts[i];
  const lane = (col - (cols - 1) / 2) * (track.width / (cols + 0.6));
  const stagger = row % 2 ? 6 : -6;
  return {
    x: p.x + p.nx * (lane + stagger),
    y: p.y + p.ny * (lane + stagger),
    angle: p.angle,
    seg: i,
    progress: -back,
  };
}

function makeKart(p, slot) {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    bot: !!p.bot,
    connected: true,
    x: slot.x,
    y: slot.y,
    angle: slot.angle,
    moveAngle: slot.angle,
    speed: 0,
    input: { steer: 0, gas: false, brake: false, drift: false },
    drifting: 0,
    driftTime: 0,
    boostTime: 0,
    spinTime: 0,
    spinAngle: 0,
    shieldTime: 0,
    item: null,
    rolling: 0,
    seg: slot.seg,
    t: 0,
    progress: slot.progress,
    offroad: false,
    lostTime: 0,
    lastGood: { x: slot.x, y: slot.y, seg: slot.seg },
    finished: false,
    finishTime: 0,
    place: 0,
    lap: 1,
    bestLapStart: 0,
    botBrain: null,
  };
}

function makeBoxes(track) {
  const boxes = [];
  for (const f of track.boxes) {
    const i = Math.floor(f * track.n) % track.n;
    const p = track.pts[i];
    const count = 4;
    for (let c = 0; c < count; c++) {
      const off = (c - (count - 1) / 2) * (track.width / (count + 0.5));
      boxes.push({ x: p.x + p.nx * off, y: p.y + p.ny * off, active: true, respawn: 0 });
    }
  }
  return boxes;
}

/**
 * 建立一場比賽
 * @param {{track:any, players:Array<{id:number,name:string,color:string,bot?:boolean}>, laps?:number, seed?:number, config?:object}} opts
 */
export function createRace({ track, players, laps, seed = Date.now() & 0xffff, config = {} }) {
  const cfg = { ...CONFIG, ...config };
  if (laps) cfg.laps = laps;
  const order = [...players];
  const karts = order.map((p, idx) => makeKart(p, gridSlot(track, idx, order.length)));
  return {
    track,
    cfg,
    rng: makeRng(seed),
    karts,
    boxes: makeBoxes(track),
    traps: [],
    orbs: [],
    phase: 'countdown',
    countdown: cfg.countdown,
    time: 0,
    firstFinishAt: null,
    finishCount: 0,
    ended: false,
  };
}

export function getKart(race, id) {
  return race.karts.find((k) => k.id === id);
}

export function setInput(race, id, input) {
  const k = getKart(race, id);
  if (!k) return;
  k.input = {
    steer: clamp(Number(input.steer) || 0, -1, 1),
    gas: !!input.gas,
    brake: !!input.brake,
    drift: !!input.drift,
  };
}

export function setConnected(race, id, connected) {
  const k = getKart(race, id);
  if (!k) return;
  k.connected = connected;
  if (!connected) k.input = { steer: 0, gas: false, brake: false, drift: false };
}

export function addLateKart(race, p) {
  // 比賽中途加入的人先觀戰，下一場才上場；這個函式保留給機器人補位用
  const slot = gridSlot(race.track, race.karts.length, race.karts.length + 1);
  const k = makeKart(p, slot);
  race.karts.push(k);
  return k;
}

/** 依名次排序：先完賽的在前，其餘看跑的距離 */
export function standings(race) {
  return [...race.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress + b.t - (a.progress + a.t);
  });
}

function hitKart(race, k, events, cause) {
  if (k.finished) return false;
  if (k.shieldTime > 0) {
    k.shieldTime = 0;
    events.push({ type: 'block', id: k.id, cause });
    return false;
  }
  if (k.spinTime > 0) return false;
  k.spinTime = race.cfg.spinTime;
  k.drifting = 0;
  k.driftTime = 0;
  k.boostTime = 0;
  k.speed *= 0.3;
  events.push({ type: 'hit', id: k.id, cause });
  return true;
}

export function useItem(race, id, events = []) {
  const k = getKart(race, id);
  if (!k || !k.item || race.phase !== 'race' || k.finished) return events;
  const item = k.item;
  k.item = null;
  const cfg = race.cfg;
  if (item === 'rocket') {
    k.boostTime = Math.max(k.boostTime, cfg.rocketTime);
    k.speed = Math.max(k.speed, cfg.maxSpeed);
  } else if (item === 'shield') {
    k.shieldTime = cfg.shieldTime;
  } else if (item === 'gum') {
    race.traps.push({
      x: k.x - Math.cos(k.angle) * 28,
      y: k.y - Math.sin(k.angle) * 28,
      owner: k.id,
      age: 0,
    });
  } else if (item === 'orb') {
    const order = standings(race);
    const idx = order.findIndex((o) => o.id === k.id);
    let target = null;
    for (let i = idx - 1; i >= 0; i--) {
      if (!order[i].finished) {
        target = order[i];
        break;
      }
    }
    race.orbs.push({
      x: k.x + Math.cos(k.angle) * 22,
      y: k.y + Math.sin(k.angle) * 22,
      angle: k.angle,
      owner: k.id,
      target: target ? target.id : null,
      age: 0,
    });
  }
  events.push({ type: 'use', id: k.id, item });
  return events;
}

function updateProgress(race, k, events) {
  const { track, cfg } = race;
  const near = nearestOnTrack(track, k.x, k.y, k.seg, cfg.trackWindow);
  let delta = near.seg - k.seg;
  if (delta > track.n / 2) delta -= track.n;
  if (delta < -track.n / 2) delta += track.n;
  k.seg = near.seg;
  k.t = near.t;
  k.progress += delta;
  k.offroad = near.dist > track.width / 2;

  if (near.dist < track.width / 2 - 4) {
    k.lostTime = 0;
    k.lastGood = { x: near.x, y: near.y, seg: near.seg };
  } else if (near.dist > track.width * 1.1) {
    k.lostTime += 1 / 60;
    if (k.lostTime > cfg.lostRespawn) {
      // 跑太遠：把車放回最後一次在賽道上的位置
      const p = track.pts[k.lastGood.seg];
      k.x = p.x;
      k.y = p.y;
      k.angle = p.angle;
      k.moveAngle = p.angle;
      k.speed = 0;
      k.seg = k.lastGood.seg;
      k.lostTime = 0;
      events.push({ type: 'respawn', id: k.id });
    }
  }

  const lap = Math.floor(Math.max(0, k.progress) / track.n) + 1;
  if (lap > k.lap && !k.finished) {
    k.lap = lap;
    if (lap > cfg.laps) {
      k.finished = true;
      k.finishTime = race.time;
      race.finishCount++;
      k.place = race.finishCount;
      k.lap = cfg.laps;
      k.drifting = 0;
      if (race.firstFinishAt === null) race.firstFinishAt = race.time;
      events.push({ type: 'finish', id: k.id, place: k.place, time: race.time });
    } else {
      events.push({ type: 'lap', id: k.id, lap });
    }
  } else if (lap < k.lap && !k.finished) {
    k.lap = Math.max(1, lap);
  }
}

function driveKart(race, k, dt, events) {
  const cfg = race.cfg;
  const inp = k.finished ? { steer: 0, gas: false, brake: false, drift: false } : k.input;

  if (k.spinTime > 0) {
    k.spinTime = Math.max(0, k.spinTime - dt);
    k.spinAngle += dt * 14;
    k.speed *= Math.pow(0.15, dt);
  } else {
    k.spinAngle = 0;
    const boosting = k.boostTime > 0;
    const maxS = cfg.maxSpeed * (k.offroad && !boosting ? cfg.offroadFactor : 1) * (boosting ? cfg.boostFactor : 1);

    if (boosting) {
      k.speed = Math.min(maxS, k.speed + cfg.accel * 3 * dt);
    } else if (inp.gas && !inp.brake) {
      if (k.speed < maxS) k.speed = Math.min(maxS, k.speed + cfg.accel * dt);
    } else if (inp.brake) {
      if (k.speed > 0) k.speed = Math.max(0, k.speed - cfg.brakeDecel * dt);
      else k.speed = Math.max(-cfg.reverseMax, k.speed - cfg.accel * 0.5 * dt);
    } else {
      const s = Math.sign(k.speed);
      k.speed -= s * Math.min(Math.abs(k.speed), cfg.coastDecel * dt);
    }
    if (k.speed > maxS) k.speed = Math.max(maxS, k.speed - 420 * dt);

    // 甩尾：按住甩尾鍵 + 轉向 + 速度夠快
    if (inp.drift && !k.drifting && Math.abs(inp.steer) > 0.3 && k.speed > cfg.driftMinSpeed && !k.offroad) {
      k.drifting = Math.sign(inp.steer);
      k.driftTime = 0;
      events.push({ type: 'drift', id: k.id });
    }
    if (k.drifting && (!inp.drift || k.speed < cfg.driftMinSpeed * 0.7)) {
      let boost = 0;
      if (k.driftTime >= cfg.driftLevel2) boost = cfg.boostBig;
      else if (k.driftTime >= cfg.driftLevel1) boost = cfg.boostSmall;
      if (boost) {
        k.boostTime = Math.max(k.boostTime, boost);
        events.push({ type: 'boost', id: k.id, level: boost === cfg.boostBig ? 2 : 1 });
      }
      k.drifting = 0;
      k.driftTime = 0;
    }

    const speedFactor = clamp(Math.abs(k.speed) / 110, 0, 1) * Math.sign(k.speed || 1);
    let turn;
    if (k.drifting) {
      if (!k.offroad) k.driftTime += dt;
      const eff = k.drifting * (0.75 + 0.45 * inp.steer * k.drifting);
      turn = eff * cfg.turnRate * cfg.driftTurnBonus;
    } else {
      turn = inp.steer * cfg.turnRate;
    }
    k.angle += turn * speedFactor * dt;
  }

  if (k.boostTime > 0) k.boostTime = Math.max(0, k.boostTime - dt);
  if (k.shieldTime > 0) k.shieldTime = Math.max(0, k.shieldTime - dt);

  // 車頭方向與實際移動方向之間有「抓地力」，甩尾時會滑
  const grip = k.drifting ? cfg.gripDrift : cfg.gripNormal;
  k.moveAngle += angleDiff(k.moveAngle, k.angle) * Math.min(1, grip * dt);
  k.x += Math.cos(k.moveAngle) * k.speed * dt;
  k.y += Math.sin(k.moveAngle) * k.speed * dt;

  const r = cfg.kartRadius;
  if (k.x < r || k.x > WORLD.w - r || k.y < r || k.y > WORLD.h - r) {
    k.x = clamp(k.x, r, WORLD.w - r);
    k.y = clamp(k.y, r, WORLD.h - r);
    k.speed *= 0.5;
  }

  if (k.rolling > 0) {
    k.rolling -= dt;
    if (k.rolling <= 0) {
      k.rolling = 0;
      const order = standings(race);
      k.item = pickItem(order.findIndex((o) => o.id === k.id), order.length, race.rng);
      events.push({ type: 'item', id: k.id, item: k.item });
    }
  }
}

function collideKarts(race) {
  const r2 = race.cfg.kartRadius * 2;
  const ks = race.karts;
  for (let i = 0; i < ks.length; i++) {
    for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i];
      const b = ks[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r2 * r2) continue;
      const d = Math.sqrt(d2) || 0.01;
      const push = (r2 - d) / 2;
      const nx = d2 ? dx / d : 1;
      const ny = d2 ? dy / d : 0;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
      a.speed *= 0.97;
      b.speed *= 0.97;
    }
  }
}

function updateBoxes(race, dt, events) {
  const { cfg } = race;
  for (const box of race.boxes) {
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) box.active = true;
      continue;
    }
    for (const k of race.karts) {
      if (k.finished) continue;
      const rr = cfg.kartRadius + cfg.boxRadius;
      if ((k.x - box.x) ** 2 + (k.y - box.y) ** 2 < rr * rr) {
        box.active = false;
        box.respawn = cfg.boxRespawn;
        if (!k.item && !k.rolling) {
          k.rolling = cfg.itemRollTime;
          events.push({ type: 'roll', id: k.id });
        }
        break;
      }
    }
  }
}

function updateTraps(race, dt, events) {
  const { cfg } = race;
  const rr = cfg.kartRadius + cfg.trapRadius;
  race.traps = race.traps.filter((tr) => {
    tr.age += dt;
    if (tr.age > cfg.trapLife) return false;
    for (const k of race.karts) {
      if (k.id === tr.owner && tr.age < 0.6) continue;
      if ((k.x - tr.x) ** 2 + (k.y - tr.y) ** 2 < rr * rr) {
        hitKart(race, k, events, 'gum');
        return false;
      }
    }
    return true;
  });
}

function updateOrbs(race, dt, events) {
  const { cfg } = race;
  race.orbs = race.orbs.filter((o) => {
    o.age += dt;
    if (o.age > cfg.orbLife) return false;
    const target = o.target != null ? getKart(race, o.target) : null;
    if (target && !target.finished) {
      const want = Math.atan2(target.y - o.y, target.x - o.x);
      o.angle += clamp(angleDiff(o.angle, want), -cfg.orbTurn * dt, cfg.orbTurn * dt);
    }
    o.x += Math.cos(o.angle) * cfg.orbSpeed * dt;
    o.y += Math.sin(o.angle) * cfg.orbSpeed * dt;
    if (o.x < 0 || o.y < 0 || o.x > WORLD.w || o.y > WORLD.h) return false;
    const rr = cfg.kartRadius + 9;
    for (const k of race.karts) {
      if (k.id === o.owner && o.age < 0.5) continue;
      if (k.finished) continue;
      if ((k.x - o.x) ** 2 + (k.y - o.y) ** 2 < rr * rr) {
        hitKart(race, k, events, 'orb');
        return false;
      }
    }
    return true;
  });
}

/** 電腦玩家：看前方賽道點轉向，偶爾甩尾、隨機用道具 */
export function botThink(race, k) {
  const { track } = race;
  if (!k.botBrain) {
    k.botBrain = { lane: (race.rng() - 0.5) * track.width * 0.5, itemDelay: 1 + race.rng() * 2, skill: 0.85 + race.rng() * 0.15 };
  }
  const brain = k.botBrain;
  const ahead = Math.round(5 + Math.abs(k.speed) / 45);
  const p = track.pts[(k.seg + ahead) % track.n];
  const tx = p.x + p.nx * brain.lane;
  const ty = p.y + p.ny * brain.lane;
  const want = Math.atan2(ty - k.y, tx - k.x);
  const diff = angleDiff(k.angle, want);
  const steer = clamp(diff * 2.4, -1, 1);
  const sharp = Math.abs(diff) > 0.45;
  const input = {
    steer,
    gas: Math.abs(diff) < 1.3 || k.speed < 80,
    brake: Math.abs(diff) > 1.3 && k.speed > 150,
    drift: sharp && k.speed > 170 && brain.skill > 0.9,
  };
  if (k.speed < 20 && race.phase === 'race' && Math.abs(diff) > 2) {
    // 卡住了就倒車一下
    input.gas = false;
    input.brake = true;
    input.steer = -steer;
  }
  k.input = input;
  if (k.item) {
    brain.itemDelay -= 1 / 60;
    if (brain.itemDelay <= 0) {
      brain.itemDelay = 1 + race.rng() * 3;
      return true;
    }
  }
  return false;
}

/**
 * 推進一個固定時間步（建議 1/60 秒）
 * @returns {Array<object>} 這一步發生的事件
 */
export function step(race, dt = 1 / 60) {
  const events = [];
  if (race.ended) return events;

  if (race.phase === 'countdown') {
    if (!race.countStarted) {
      race.countStarted = true;
      events.push({ type: 'count', value: Math.ceil(race.countdown) });
    }
    const before = Math.ceil(race.countdown);
    race.countdown -= dt;
    const after = Math.ceil(race.countdown);
    if (after !== before && after > 0) events.push({ type: 'count', value: after });
    if (race.countdown <= 0) {
      race.phase = 'race';
      events.push({ type: 'go' });
    }
    return events;
  }

  race.time += dt;
  for (const k of race.karts) {
    if (k.bot && !k.finished && botThink(race, k)) useItem(race, k.id, events);
  }
  for (const k of race.karts) {
    driveKart(race, k, dt, events);
  }
  collideKarts(race);
  for (const k of race.karts) updateProgress(race, k, events);
  updateBoxes(race, dt, events);
  updateTraps(race, dt, events);
  updateOrbs(race, dt, events);

  const active = race.karts.filter((k) => k.connected || k.bot);
  const allDone = active.length > 0 && active.every((k) => k.finished);
  const graceOver = race.firstFinishAt !== null && race.time - race.firstFinishAt >= race.cfg.finishGrace;
  if (allDone || graceOver || race.time >= race.cfg.maxRaceTime || race.karts.length === 0) {
    finishRace(race);
    events.push({ type: 'end' });
  }
  return events;
}

export function finishRace(race) {
  race.ended = true;
  race.phase = 'finished';
  const order = standings(race);
  order.forEach((k, i) => {
    k.place = i + 1;
  });
  return order;
}

/** 給結果畫面用的摘要 */
export function results(race) {
  return standings(race).map((k, i) => ({
    id: k.id,
    name: k.name,
    color: k.color,
    bot: k.bot,
    place: i + 1,
    finished: k.finished,
    time: k.finished ? k.finishTime : null,
  }));
}
