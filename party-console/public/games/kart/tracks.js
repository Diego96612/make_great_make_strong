// 原創賽道：用控制點描述中心線，再用 Catmull-Rom 平滑並以固定間距重新取樣
export const WORLD = { w: 1600, h: 900 };
export const SAMPLE_SPACING = 10;

function lemniscate(count, cx, cy, ax, ay) {
  const pts = [];
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2 + Math.PI / 2 + 0.75;
    const d = 1 + Math.sin(t) ** 2;
    pts.push([cx + (ax * Math.cos(t)) / d, cy + (ay * Math.sin(t) * Math.cos(t)) / d]);
  }
  return pts;
}

export const TRACK_DEFS = [
  {
    id: 'bay',
    name: '海灣環道',
    desc: '寬敞好跑，適合新手',
    width: 130,
    theme: { ground: '#3e9e55', ground2: '#46ad5e', road: '#5b5f6b', edge: '#f4f4f4', curb: '#e84a4a', deco: 'water' },
    points: [
      [300, 170], [800, 140], [1300, 170], [1460, 330], [1440, 560], [1300, 730],
      [1020, 740], [820, 600], [620, 740], [320, 730], [150, 560], [160, 300],
    ],
    boxes: [0.2, 0.52, 0.8],
  },
  {
    id: 'forest',
    name: '森林S彎',
    desc: '連續彎道，甩尾的好地方',
    width: 108,
    theme: { ground: '#2f7a3b', ground2: '#2a6e35', road: '#6b5a4a', edge: '#e9dfc9', curb: '#f2b134', deco: 'trees' },
    points: [
      [220, 150], [640, 130], [880, 260], [700, 420], [880, 590], [1160, 470],
      [1090, 220], [1380, 140], [1500, 380], [1440, 760], [980, 800], [480, 790],
      [200, 700], [140, 420],
    ],
    boxes: [0.15, 0.45, 0.74],
  },
  {
    id: 'neon',
    name: '霓虹八字',
    desc: '中央交叉口，小心對撞',
    width: 112,
    theme: { ground: '#17142e', ground2: '#1d1940', road: '#2c2a4a', edge: '#30f2ff', curb: '#ff3df5', deco: 'neon' },
    points: lemniscate(18, 800, 450, 680, 760),
    boxes: [0.12, 0.38, 0.62, 0.88],
  },
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/** 把控制點轉成等距取樣的封閉中心線 */
export function buildTrack(def) {
  const cp = def.points;
  const n = cp.length;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const p0 = cp[(i - 1 + n) % n];
    const p1 = cp[i];
    const p2 = cp[(i + 1) % n];
    const p3 = cp[(i + 2) % n];
    for (let k = 0; k < 40; k++) dense.push(catmullRom(p0, p1, p2, p3, k / 40));
  }
  // 依弧長重新取樣
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[cum.length - 1];
  const count = Math.round(total / SAMPLE_SPACING);
  const step = total / count;
  const pts = [];
  let j = 0;
  for (let s = 0; s < count; s++) {
    const d = s * step;
    while (cum[j + 1] < d) j++;
    const a = dense[j];
    const b = dense[(j + 1) % dense.length];
    const f = (d - cum[j]) / (cum[j + 1] - cum[j] || 1);
    pts.push({ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f });
  }
  for (let i = 0; i < count; i++) {
    const a = pts[(i - 1 + count) % count];
    const b = pts[(i + 1) % count];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    pts[i].angle = ang;
    pts[i].nx = -Math.sin(ang);
    pts[i].ny = Math.cos(ang);
  }
  return { ...def, pts, n: count, length: total, spacing: step };
}

/**
 * 在 hint 附近 ±window 個取樣點內找最近的中心線線段
 * @returns {{seg:number, t:number, dist:number, x:number, y:number}}
 */
export function nearestOnTrack(track, x, y, hint = 0, window = -1) {
  const { pts, n } = track;
  let best = { seg: 0, t: 0, dist: Infinity, x: 0, y: 0 };
  const full = window < 0 || window * 2 + 1 >= n;
  const from = full ? 0 : hint - window;
  const to = full ? n - 1 : hint + window;
  for (let k = from; k <= to; k++) {
    const i = ((k % n) + n) % n;
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((x - a.x) * dx + (y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const dist = Math.hypot(x - px, y - py);
    if (dist < best.dist) best = { seg: i, t, dist, x: px, y: py };
  }
  return best;
}

export const TRACKS = TRACK_DEFS.map(buildTrack);

export function getTrack(id) {
  return TRACKS.find((t) => t.id === id) || TRACKS[0];
}
