// 手機手把：掃 QR Code 進來，按鈕狀態即時送到主畫面
import { ITEMS } from './games/kart/engine.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

function makeId() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`).replace(/[^a-zA-Z0-9-]/g, '');
}

const store = {
  get(k, d = '') {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      // 無痕模式可能不能存
    }
  },
};

let cid = store.get('party.cid');
if (!cid) {
  cid = makeId();
  store.set('party.cid', cid);
}

const state = {
  code: (params.get('room') || store.get('party.room')).toUpperCase().replace(/[^A-Z]/g, ''),
  name: store.get('party.name'),
  me: null,
  view: 'join',
  lobby: null,
  autoGas: store.get('party.autoGas', '1') === '1',
  keys: { left: false, right: false, gas: false, brake: false, drift: false },
  lastSent: '',
  stopped: false,
};
window.__pad = state;

let ws = null;
let retry = 0;
let wakeLock = null;

function show(view) {
  state.view = view;
  for (const v of ['join', 'lobby', 'pad', 'msg']) $(`${v}View`).hidden = v !== view;
}

function overlay(text) {
  $('overlay').hidden = !text;
  $('overlayText').textContent = text || '';
}

function message(icon, title, text, btn) {
  $('msgIcon').textContent = icon;
  $('msgTitle').textContent = title;
  $('msgText').textContent = text || '';
  const b = $('msgBtn');
  b.hidden = !btn;
  if (btn) {
    b.textContent = btn.label;
    b.onclick = btn.onClick;
  }
  show('msg');
}

function sendRaw(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function sendControls(force = false) {
  const k = state.keys;
  const ctl = {
    t: 'ctl',
    s: (k.right ? 1 : 0) - (k.left ? 1 : 0),
    g: (state.autoGas || k.gas) && !k.brake,
    b: k.brake,
    d: k.drift,
  };
  const key = JSON.stringify(ctl);
  if (!force && key === state.lastSent) return;
  state.lastSent = key;
  sendRaw(ctl);
}

function buzz(ms) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // iPhone 不支援震動
  }
}

async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
  } catch {
    wakeLock = null;
  }
}

// ---------- 加入 ----------
function setupJoin() {
  $('nameInput').value = state.name;
  $('codeInput').value = state.code;
  $('codeRow').hidden = !!params.get('room');
  const go = () => {
    const name = $('nameInput').value.trim();
    const code = $('codeInput').value.toUpperCase().replace(/[^A-Z]/g, '');
    if (!name) {
      $('joinError').textContent = '請先輸入名字';
      $('nameInput').focus();
      return;
    }
    if (!code) {
      $('joinError').textContent = '請輸入房間代碼';
      return;
    }
    state.name = name;
    state.code = code;
    store.set('party.name', name);
    store.set('party.room', code);
    $('joinError').textContent = '';
    try {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } catch {
      // 有些瀏覽器不支援全螢幕
    }
    keepAwake();
    connect();
  };
  $('joinBtn').addEventListener('click', go);
  $('nameInput').addEventListener('keydown', (e) => e.key === 'Enter' && go());
  $('codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && go());
}

async function guessRoom() {
  if (state.code) return;
  try {
    const rooms = await (await fetch('/api/rooms')).json();
    if (rooms.length === 1) {
      state.code = rooms[0].code;
      $('codeInput').value = state.code;
    }
  } catch {
    // 沒關係，讓玩家自己輸入
  }
}

// ---------- 大廳 ----------
function renderLobby(data) {
  state.lobby = data;
  show('lobby');
  $('leaderPanel').hidden = !data.leader;
  $('lobbyText').textContent = data.leader
    ? `目前 ${data.count} 位玩家`
    : `目前 ${data.count} 位玩家，等待隊長開始…`;
  const box = $('trackBtns');
  if (box.childElementCount !== data.tracks.length) {
    box.innerHTML = '';
    for (const t of data.tracks) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.track = t.id;
      b.textContent = t.name;
      b.addEventListener('click', () => sendRaw({ t: 'set', trackId: t.id }));
      box.append(b);
    }
  }
  for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.track === data.settings.trackId));
  $('lapsVal').textContent = String(data.settings.laps);
  $('botsVal').textContent = String(data.settings.bots);
}

function setupLobby() {
  for (const b of document.querySelectorAll('[data-step]')) {
    b.addEventListener('click', () => {
      if (!state.lobby) return;
      const field = b.dataset.step;
      const v = state.lobby.settings[field] + Number(b.dataset.d);
      sendRaw({ t: 'set', [field]: v });
    });
  }
  $('startBtn').addEventListener('click', () => sendRaw({ t: 'start' }));
}

// ---------- 手把 ----------
const pointers = new Map(); // pointerId -> key

function keyAt(x, y) {
  const el = document.elementFromPoint(x, y)?.closest('[data-key]');
  return el && !el.hidden ? el.dataset.key : null;
}

function refreshKeys() {
  const active = new Set(pointers.values());
  for (const k of Object.keys(state.keys)) state.keys[k] = active.has(k);
  for (const el of document.querySelectorAll('.pad [data-key]')) el.classList.toggle('on', active.has(el.dataset.key));
  sendControls();
}

function setupPad() {
  const pad = $('padView');
  pad.addEventListener('pointerdown', (e) => {
    const key = keyAt(e.clientX, e.clientY);
    if (!key) return;
    e.preventDefault();
    if (key === 'item') {
      sendRaw({ t: 'item' });
      buzz(20);
    }
    pointers.set(e.pointerId, key);
    refreshKeys();
  });
  pad.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const key = keyAt(e.clientX, e.clientY);
    // 只讓方向鍵可以滑動切換，避免誤觸道具
    const prev = pointers.get(e.pointerId);
    if (key && key !== prev && (key === 'left' || key === 'right') && (prev === 'left' || prev === 'right')) {
      pointers.set(e.pointerId, key);
      refreshKeys();
    }
  });
  const up = (e) => {
    if (pointers.delete(e.pointerId)) refreshKeys();
  };
  pad.addEventListener('pointerup', up);
  pad.addEventListener('pointercancel', up);
  pad.addEventListener('lostpointercapture', up);
  document.addEventListener('contextmenu', (e) => e.preventDefault());

  // 鍵盤也能玩（電腦上測試用）
  const keyMap = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'gas', ArrowDown: 'brake', ' ': 'drift', Shift: 'drift' };
  window.addEventListener('keydown', (e) => {
    if (state.view !== 'pad') return;
    if (e.key === 'z' || e.key === 'Z' || e.key === 'Enter') sendRaw({ t: 'item' });
    const k = keyMap[e.key];
    if (k) {
      pointers.set(`kb-${k}`, k);
      refreshKeys();
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = keyMap[e.key];
    if (k && pointers.delete(`kb-${k}`)) refreshKeys();
  });

  const autoBtn = $('autoGasBtn');
  const renderAuto = () => {
    autoBtn.setAttribute('aria-pressed', String(state.autoGas));
    autoBtn.textContent = `自動油門：${state.autoGas ? '開' : '關'}`;
    $('gasBtn').hidden = state.autoGas;
  };
  autoBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  autoBtn.addEventListener('click', () => {
    state.autoGas = !state.autoGas;
    store.set('party.autoGas', state.autoGas ? '1' : '0');
    renderAuto();
    sendControls(true);
  });
  renderAuto();

  // 保險：每秒重送一次目前狀態
  setInterval(() => {
    if (state.view === 'pad') sendControls(true);
  }, 1000);
}

function renderRace(d) {
  if (state.view !== 'pad') show('pad');
  if (d.finished) {
    $('rankText').textContent = `🏁 第 ${d.place} 名`;
  } else {
    $('rankText').textContent = `第 ${d.rank} 名 / ${d.total}`;
  }
  $('lapText').textContent = `圈 ${d.lap}/${d.laps}`;
  const itemBtn = $('itemBtn');
  itemBtn.classList.toggle('ready', !!d.item);
  itemBtn.classList.toggle('rolling', !!d.rolling);
  $('itemIcon').textContent = d.item ? ITEMS[d.item].icon : d.rolling ? '🎲' : '－';
  $('itemName').textContent = d.item ? d.itemName : d.rolling ? '抽道具中…' : '道具';
  const drift = $('driftBtn');
  drift.classList.remove('lv0', 'lv1', 'lv2');
  if (d.drift >= 0) drift.classList.add(`lv${d.drift}`);
}

function bigCount(text, ms = 800) {
  const el = $('bigCount');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(bigCount.t);
  bigCount.t = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

// ---------- 主畫面送來的訊息 ----------
function onGameMessage(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.kind) {
    case 'lobby':
      renderLobby(d);
      break;
    case 'race-start':
      pointers.clear();
      refreshKeys();
      show('pad');
      break;
    case 'race':
      renderRace(d);
      break;
    case 'count':
      if (state.view !== 'pad') show('pad');
      bigCount(String(d.value));
      buzz(30);
      break;
    case 'go':
      bigCount('GO!', 700);
      buzz(80);
      break;
    case 'buzz':
      buzz(d.ms);
      break;
    case 'spectate':
      message('👀', '比賽進行中', '看大螢幕觀戰，下一場就能上場！');
      break;
    case 'results': {
      const medal = ['🥇', '🥈', '🥉'][d.place - 1] || '🏁';
      message(medal, `第 ${d.place} 名`, d.finished ? `共 ${d.total} 台車` : `沒來得及完賽，共 ${d.total} 台車`);
      break;
    }
    case 'results-leader':
      $('msgBtn').hidden = false;
      $('msgBtn').textContent = '回到大廳';
      $('msgBtn').onclick = () => sendRaw({ t: 'next' });
      break;
    default:
      break;
  }
}

function connect() {
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  overlay('連線中…');
  const q = new URLSearchParams({ role: 'controller', room: state.code, cid, name: state.name });
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws?${q}`);
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    switch (msg.type) {
      case 'joined':
        retry = 0;
        state.me = msg.player;
        document.documentElement.style.setProperty('--me', msg.player.color);
        $('meName').textContent = msg.player.name;
        overlay(msg.screenOnline ? '' : '主畫面離線中，等它回來…');
        if (state.view === 'join') message('⏳', '已加入！', '等待主畫面…');
        break;
      case 'msg':
        onGameMessage(msg.data);
        break;
      case 'screen':
        overlay(msg.online ? '' : '主畫面離線中，等它回來…');
        break;
      case 'error':
        state.stopped = true;
        overlay('');
        show('join');
        $('codeRow').hidden = false;
        $('joinError').textContent = msg.code === 'NO_ROOM' ? '找不到這個房間，請重新掃描主畫面的 QR Code' : msg.code === 'ROOM_FULL' ? '房間已滿' : '無法加入';
        break;
      case 'room-closed':
        state.stopped = true;
        overlay('');
        message('👋', '房間已關閉', '主畫面已經離開，重新掃描新的 QR Code 就能再加入');
        break;
      case 'replaced':
        state.stopped = true;
        overlay('');
        message('📱', '已在其他分頁連線', '這支手機在別的分頁開了手把', { label: '改用這個分頁', onClick: () => { state.stopped = false; connect(); } });
        break;
      default:
        break;
    }
  };
  ws.onclose = () => {
    if (state.stopped) {
      state.stopped = false;
      return;
    }
    retry++;
    overlay('連線中斷，重新連線中…');
    setTimeout(connect, Math.min(5000, 400 * retry));
  };
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    keepAwake();
    if (state.me && ws && ws.readyState > 1) connect();
  }
});

setupJoin();
setupLobby();
setupPad();
show('join');
await guessRoom();
// 掃 QR Code 進來而且之前輸入過名字，就直接加入
if (state.code && state.name && params.get('room')) $('joinBtn').click();
