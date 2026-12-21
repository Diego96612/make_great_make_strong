// 主畫面繪圖：全部用 Canvas 畫，沒有外部圖檔
import { WORLD } from './tracks.js';
import { ITEMS, standings } from './engine.js';

function hash(i) {
  const x = Math.sin(i * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

function strokePath(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.stroke();
}

/** 預先畫好不會動的賽道背景 */
export function drawTrackLayer(track, scale = 1) {
  const c = document.createElement('canvas');
  c.width = Math.round(WORLD.w * scale);
  c.height = Math.round(WORLD.h * scale);
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  const th = track.theme;
  const { pts, width } = track;

  ctx.fillStyle = th.ground;
  ctx.fillRect(0, 0, WORLD.w, WORLD.h);
  // 地面花紋
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = th.ground2;
    const x = hash(i) * WORLD.w;
    const y = hash(i + 999) * WORLD.h;
    ctx.fillRect(x, y, 6 + hash(i + 3) * 10, 3);
  }

  if (th.deco === 'water') {
    const g = ctx.createLinearGradient(0, 0, 0, WORLD.h);
    g.addColorStop(0, '#2a8fd6');
    g.addColorStop(1, '#1a6fb3');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(800, 420, 470, 170, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f3dc9a';
    ctx.lineWidth = 18;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const x = 450 + hash(i + 50) * 700;
      const y = 320 + hash(i + 70) * 200;
      ctx.beginPath();
      ctx.arc(x, y, 14, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
  }

  // 路肩（紅白相間）
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = th.edge;
  ctx.lineWidth = width + 16;
  strokePath(ctx, pts);
  ctx.setLineDash([22, 22]);
  ctx.strokeStyle = th.curb;
  strokePath(ctx, pts);
  ctx.setLineDash([]);
  // 路面
  ctx.strokeStyle = th.road;
  ctx.lineWidth = width;
  strokePath(ctx, pts);
  // 中線
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 3;
  ctx.setLineDash([26, 30]);
  strokePath(ctx, pts);
  ctx.setLineDash([]);

  if (th.deco === 'neon') {
    ctx.shadowColor = th.edge;
    ctx.shadowBlur = 18;
    ctx.strokeStyle = th.edge;
    ctx.lineWidth = 2;
    for (const off of [-width / 2, width / 2]) {
      ctx.beginPath();
      pts.forEach((p, i) => {
        const x = p.x + p.nx * off;
        const y = p.y + p.ny * off;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.3 + hash(i + 7) * 0.6})`;
      ctx.fillRect(hash(i + 11) * WORLD.w, hash(i + 13) * WORLD.h, 2, 2);
    }
  }

  if (th.deco === 'trees') {
    for (let i = 0; i < 260; i++) {
      const x = hash(i + 300) * WORLD.w;
      const y = hash(i + 600) * WORLD.h;
      let tooClose = false;
      for (let j = 0; j < pts.length; j += 3) {
        if ((pts[j].x - x) ** 2 + (pts[j].y - y) ** 2 < (width / 2 + 34) ** 2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      const r = 12 + hash(i + 900) * 12;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.arc(x + 5, y + 6, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hash(i) > 0.5 ? '#1f5e2b' : '#24702f';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 起終點棋盤格
  const s = pts[0];
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.angle);
  const cells = 8;
  const cell = width / cells;
  for (let r = 0; r < 2; r++) {
    for (let c2 = 0; c2 < cells; c2++) {
      ctx.fillStyle = (r + c2) % 2 ? '#111' : '#fff';
      ctx.fillRect(-cell + r * cell, -width / 2 + c2 * cell, cell, cell);
    }
  }
  ctx.restore();
  return c;
}

function drawKart(ctx, k, time) {
  ctx.save();
  ctx.translate(k.x, k.y);
  const spin = k.spinTime > 0 ? k.spinAngle : 0;
  ctx.rotate(k.angle + spin);
  if (!k.connected && !k.bot) ctx.globalAlpha = 0.45;

  // 噴射火焰
  if (k.boostTime > 0) {
    const flick = 0.7 + Math.sin(time * 60) * 0.3;
    ctx.fillStyle = '#ffb11a';
    ctx.beginPath();
    ctx.moveTo(-14, -5);
    ctx.lineTo(-14 - 20 * flick, 0);
    ctx.lineTo(-14, 5);
    ctx.fill();
    ctx.fillStyle = '#fff3a0';
    ctx.beginPath();
    ctx.moveTo(-14, -3);
    ctx.lineTo(-14 - 10 * flick, 0);
    ctx.lineTo(-14, 3);
    ctx.fill();
  }
  // 甩尾火花：藍色 → 橘色
  if (k.drifting) {
    const lvl = k.driftTime >= 1.35 ? '#ff8a1a' : k.driftTime >= 0.55 ? '#3dc8ff' : 'rgba(255,255,255,0.6)';
    ctx.fillStyle = lvl;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const r = 2 + Math.random() * 3;
        ctx.beginPath();
        ctx.arc(-14 - Math.random() * 8, side * (9 + Math.random() * 3), r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // 影子
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(-12, -8, 28, 20);
  // 輪胎
  ctx.fillStyle = '#151515';
  ctx.fillRect(-12, -11, 8, 4);
  ctx.fillRect(-12, 7, 8, 4);
  ctx.fillRect(6, -11, 7, 4);
  ctx.fillRect(6, 7, 7, 4);
  // 車身
  ctx.fillStyle = k.color;
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-13, -8);
  ctx.lineTo(10, -8);
  ctx.quadraticCurveTo(17, 0, 10, 8);
  ctx.lineTo(-13, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 駕駛安全帽
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(-2, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#222';
  ctx.fillRect(0, -3, 3, 6);
  ctx.restore();

  if (k.shieldTime > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(120,220,255,0.9)';
    ctx.fillStyle = 'rgba(120,220,255,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(k.x, k.y, 22 + Math.sin(time * 8) * 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function drawLabel(ctx, k, place) {
  const text = `${place} ${k.name}`;
  ctx.font = 'bold 15px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  const w = ctx.measureText(text).width + 12;
  const x = k.x - w / 2;
  const y = k.y - 36;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 20, 6);
  ctx.fill();
  ctx.fillStyle = k.color;
  ctx.fillRect(x, y + 17, w, 3);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, k.x, y + 9);
}

function drawBox(ctx, b, time) {
  if (!b.active) return;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(time * 1.6);
  const hue = (time * 120) % 360;
  ctx.fillStyle = `hsla(${hue}, 90%, 60%, 0.85)`;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const r = 12;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.rotate(-time * 1.6);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★', 0, 1);
  ctx.restore();
}

/**
 * 每一幀的繪製
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawFrame(ctx, race, trackLayer, view, time, toasts = []) {
  const { w, h } = view;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0d0f1a';
  ctx.fillRect(0, 0, w, h);

  // 右側留給排行榜
  const panelW = Math.min(300, Math.max(220, w * 0.18));
  const avail = w - panelW;
  const scale = Math.min(avail / WORLD.w, h / WORLD.h);
  const ox = (avail - WORLD.w * scale) / 2;
  const oy = (h - WORLD.h * scale) / 2;
  ctx.setTransform(scale, 0, 0, scale, ox, oy);
  ctx.drawImage(trackLayer, 0, 0, WORLD.w, WORLD.h);

  for (const b of race.boxes) drawBox(ctx, b, time);
  for (const tr of race.traps) {
    ctx.fillStyle = '#ff6fcf';
    ctx.strokeStyle = '#b8338f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(tr.x, tr.y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.arc(tr.x - 4, tr.y - 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const o of race.orbs) {
    ctx.save();
    ctx.shadowColor = '#b46bff';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#d9b3ff';
    ctx.beginPath();
    ctx.arc(o.x, o.y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const order = standings(race);
  const placeOf = new Map(order.map((k, i) => [k.id, i + 1]));
  for (const k of race.karts) drawKart(ctx, k, time);
  for (const k of race.karts) drawLabel(ctx, k, placeOf.get(k.id));

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawStandings(ctx, order, race, w - panelW, panelW, h);

  // 倒數
  if (race.phase === 'countdown') {
    const n = Math.ceil(race.countdown);
    bigText(ctx, String(n), avail / 2, h / 2, Math.min(avail, h) * 0.3, '#ffd23f');
  } else if (race.phase === 'race' && race.time < 1) {
    ctx.globalAlpha = 1 - race.time;
    bigText(ctx, 'GO!', avail / 2, h / 2, Math.min(avail, h) * 0.25, '#2ecc71');
    ctx.globalAlpha = 1;
  }
  if (race.firstFinishAt !== null && race.phase === 'race') {
    const left = Math.ceil(race.cfg.finishGrace - (race.time - race.firstFinishAt));
    bigText(ctx, `剩下 ${left} 秒`, avail / 2, 40, 34, '#ffffff');
  }
  // 事件提示
  toasts.forEach((t, i) => {
    ctx.globalAlpha = Math.min(1, t.life);
    bigText(ctx, t.text, avail / 2, 90 + i * 40, 26, t.color || '#fff');
  });
  ctx.globalAlpha = 1;
}

function bigText(ctx, text, x, y, size, color) {
  ctx.font = `900 ${Math.round(size)}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(4, size / 10);
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawStandings(ctx, order, race, x, w, h) {
  ctx.fillStyle = 'rgba(12,14,28,0.92)';
  ctx.fillRect(x, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.font = '900 24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(race.track.name, x + 16, 16);
  ctx.font = '500 15px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  ctx.fillStyle = '#9aa3c7';
  ctx.fillText(`共 ${race.cfg.laps} 圈・${order.length} 台車`, x + 16, 48);

  const rowH = Math.max(22, Math.min(40, (h - 90) / Math.max(1, order.length)));
  const font = Math.round(Math.min(18, rowH * 0.5));
  order.forEach((k, i) => {
    const y = 80 + i * rowH;
    if (y > h - rowH) return;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.07)';
    ctx.fillRect(x + 8, y, w - 16, rowH - 3);
    ctx.fillStyle = k.color;
    ctx.fillRect(x + 8, y, 6, rowH - 3);
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${font}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    ctx.fillStyle = i === 0 ? '#ffd23f' : '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(String(i + 1), x + 20, y + rowH / 2);
    ctx.font = `600 ${font}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    ctx.fillStyle = !k.connected && !k.bot ? '#777' : '#fff';
    ctx.fillText(k.name, x + 50, y + rowH / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9aa3c7';
    const status = k.finished ? '🏁' : `${k.lap}/${race.cfg.laps}`;
    const item = k.item ? ITEMS[k.item].icon : k.rolling ? '🎲' : '';
    ctx.fillText(`${item} ${status}`, x + w - 16, y + rowH / 2);
  });
}
