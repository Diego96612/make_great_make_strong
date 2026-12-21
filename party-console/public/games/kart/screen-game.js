// 主畫面上跑一場比賽：遊戲迴圈、手機輸入、回傳狀態給手機
import { getTrack } from './tracks.js';
import { createRace, step, setInput, useItem, setConnected, standings, results, ITEMS, getKart } from './engine.js';
import { drawTrackLayer, drawFrame } from './render.js';
import { sfx } from '../../sound.js';

const BOT_NAMES = ['電腦阿福', '電腦小美', '電腦阿強', '電腦豆豆', '電腦旺旺', '電腦米粒', '電腦飛飛', '電腦胖虎'];

export function makeBots(count, startId = 10000) {
  return Array.from({ length: count }, (_, i) => ({
    id: startId + i,
    name: BOT_NAMES[i % BOT_NAMES.length] + (i >= BOT_NAMES.length ? Math.floor(i / BOT_NAMES.length) + 1 : ''),
    color: `hsl(${(i * 47 + 200) % 360}, 25%, 70%)`,
    bot: true,
  }));
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {Array<{id:number,name:string,color:string}>} o.players
 * @param {{trackId:string, laps:number, bots:number}} o.settings
 * @param {(to:number|'all', data:object)=>void} o.send
 * @param {(res:Array<object>)=>void} o.onEnd
 * @param {number} [o.simSpeed] 測試用：每一幀跑幾倍
 */
export function startKartRace({ canvas, players, settings, send, onEnd, simSpeed = 1 }) {
  const track = getTrack(settings.trackId);
  const all = [...players, ...makeBots(settings.bots || 0)];
  const race = createRace({ track, players: all, laps: settings.laps });
  const ctx = canvas.getContext('2d');
  let layer = null;
  let layerScale = 0;
  let running = true;
  let last = performance.now();
  let acc = 0;
  let stateTimer = 0;
  let endTimer = null;
  const toasts = [];
  const humanIds = new Set(players.map((p) => p.id));

  function toast(text, color) {
    toasts.unshift({ text, color, life: 2.5 });
    if (toasts.length > 3) toasts.pop();
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const want = Math.min(2, Math.max(0.5, (h * dpr) / 900));
    if (!layer || Math.abs(want - layerScale) > 0.05) {
      layerScale = want;
      layer = drawTrackLayer(track, want);
    }
  }
  resize();
  window.addEventListener('resize', resize);

  function nameOf(id) {
    return getKart(race, id)?.name ?? '';
  }

  function handleEvents(events) {
    for (const e of events) {
      switch (e.type) {
        case 'count':
          sfx.count();
          send('all', { kind: 'count', value: e.value });
          break;
        case 'go':
          sfx.go();
          send('all', { kind: 'go' });
          break;
        case 'hit':
          if (humanIds.has(e.id)) send(e.id, { kind: 'buzz', ms: 300 });
          sfx.hit();
          break;
        case 'item':
          if (humanIds.has(e.id)) send(e.id, { kind: 'buzz', ms: 40 });
          sfx.item();
          break;
        case 'boost':
          if (humanIds.has(e.id)) send(e.id, { kind: 'buzz', ms: 60 });
          sfx.boost();
          break;
        case 'lap': {
          const k = getKart(race, e.id);
          if (e.lap === race.cfg.laps) toast(`${k.name} 進入最後一圈！`, k.color);
          sfx.lap();
          break;
        }
        case 'finish': {
          const k = getKart(race, e.id);
          toast(`${k.name} 第 ${e.place} 名抵達終點！`, k.color);
          sfx.finish();
          break;
        }
        case 'use':
          if (e.item === 'orb') toast(`${nameOf(e.id)} 放出追蹤電球`, '#d9b3ff');
          break;
        default:
          break;
      }
    }
  }

  function pushState() {
    const order = standings(race);
    order.forEach((k, i) => {
      if (!humanIds.has(k.id)) return;
      send(k.id, {
        kind: 'race',
        phase: race.phase,
        rank: i + 1,
        total: order.length,
        lap: k.lap,
        laps: race.cfg.laps,
        item: k.item,
        itemName: k.item ? ITEMS[k.item].name : '',
        rolling: k.rolling > 0,
        drift: k.drifting ? (k.driftTime >= race.cfg.driftLevel2 ? 2 : k.driftTime >= race.cfg.driftLevel1 ? 1 : 0) : -1,
        shield: k.shieldTime > 0,
        finished: k.finished,
        place: k.place,
      });
    });
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt * simSpeed;
    const fixed = 1 / 60;
    let guard = 0;
    while (acc >= fixed && guard < 600) {
      acc -= fixed;
      guard++;
      handleEvents(step(race, fixed));
      if (race.ended) break;
    }
    for (const t of toasts) t.life -= dt;
    while (toasts.length && toasts[toasts.length - 1].life <= 0) toasts.pop();
    stateTimer -= dt;
    if (stateTimer <= 0) {
      stateTimer = 0.15;
      pushState();
    }
    const dpr = canvas.width / (canvas.clientWidth || 1);
    drawFrame(ctx, race, layer, { w: canvas.width / dpr, h: canvas.height / dpr }, now / 1000, toasts);
    // drawFrame 以 CSS 像素繪製，這裡用整體縮放處理高解析度
    if (race.ended && !endTimer) {
      pushState();
      endTimer = setTimeout(() => {
        running = false;
        window.removeEventListener('resize', resize);
        onEnd(results(race));
      }, 2500);
    }
    requestAnimationFrame(frame);
  }

  // 高解析度螢幕：讓 drawFrame 的座標用 CSS 像素
  const origSet = ctx.setTransform.bind(ctx);
  ctx.setTransform = (a, b, c, d, e, f) => {
    const dpr = canvas.width / (canvas.clientWidth || 1);
    origSet(a * dpr, b * dpr, c * dpr, d * dpr, e * dpr, f * dpr);
  };

  requestAnimationFrame(frame);
  pushState();

  return {
    race,
    input(id, data) {
      if (!humanIds.has(id) || !data) return;
      if (data.t === 'ctl') setInput(race, id, { steer: data.s, gas: data.g, brake: data.b, drift: data.d });
      else if (data.t === 'item') handleEvents(useItem(race, id));
    },
    playerLeft(id) {
      setConnected(race, id, false);
    },
    playerBack(id) {
      setConnected(race, id, true);
    },
    stop() {
      running = false;
      clearTimeout(endTimer);
      window.removeEventListener('resize', resize);
    },
  };
}
