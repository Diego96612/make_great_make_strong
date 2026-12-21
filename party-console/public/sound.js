// 簡單的合成音效，不需要音檔
let ctx = null;
let enabled = true;

export function unlockAudio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    ctx = null;
  }
  return !!ctx && ctx.state !== 'closed';
}

export function setSoundEnabled(on) {
  enabled = on;
}

export function isSoundEnabled() {
  return enabled;
}

function tone(freq, dur = 0.12, type = 'square', vol = 0.08, slide = 0) {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export const sfx = {
  count: () => tone(440, 0.18, 'square', 0.1),
  go: () => tone(880, 0.4, 'square', 0.1),
  join: () => tone(660, 0.1, 'triangle', 0.1, 300),
  item: () => tone(990, 0.08, 'triangle', 0.08, 400),
  hit: () => tone(200, 0.3, 'sawtooth', 0.08, -150),
  boost: () => tone(300, 0.25, 'sawtooth', 0.05, 500),
  lap: () => tone(700, 0.15, 'triangle', 0.1, 200),
  finish: () => {
    tone(523, 0.15, 'square', 0.08);
    setTimeout(() => tone(659, 0.15, 'square', 0.08), 150);
    setTimeout(() => tone(784, 0.3, 'square', 0.08), 300);
  },
};
