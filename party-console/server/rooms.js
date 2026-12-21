// 房間與玩家管理（純邏輯，不碰網路，方便測試）
import { randomInt, randomUUID } from 'node:crypto';

// 排除容易看錯的 I、O
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// 前 12 位玩家用這組好分辨的顏色，之後用黃金角自動產生，所以人數沒有上限
export const COLORS = [
  '#ff4d4d', '#3d8bff', '#ffd23f', '#2ecc71', '#b05cff', '#ff8c1a',
  '#1ad1d1', '#ff5cc8', '#8bd346', '#ffffff', '#7a5cff', '#c48a3a',
];

export function colorFor(index) {
  if (index < COLORS.length) return COLORS[index];
  const hue = Math.round((index * 137.508) % 360);
  return `hsl(${hue}, 80%, 58%)`;
}

export function sanitizeName(raw, fallback) {
  const cleaned = String(raw ?? '')
    // 去掉控制字元與角括號，名字只會被當純文字顯示，這裡再多一層保險
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(cleaned).slice(0, 12).join('');
  return chars || fallback;
}

export function normalizeCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '');
}

export class RoomManager {
  /**
   * @param {object} [opts]
   * @param {number} [opts.maxPlayers] 0 代表不限人數
   * @param {number} [opts.codeLength]
   * @param {(n:number)=>number} [opts.randomInt]
   */
  constructor({ maxPlayers = 0, codeLength = 4, randomInt: rnd = randomInt } = {}) {
    this.maxPlayers = maxPlayers;
    this.codeLength = codeLength;
    this.randomInt = rnd;
    /** @type {Map<string, any>} */
    this.rooms = new Map();
  }

  newCode() {
    for (let attempt = 0; attempt < 1000; attempt++) {
      let code = '';
      for (let i = 0; i < this.codeLength; i++) code += CODE_CHARS[this.randomInt(CODE_CHARS.length)];
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('無法產生房間代碼');
  }

  createRoom() {
    const code = this.newCode();
    const room = {
      code,
      hostToken: randomUUID(),
      createdAt: Date.now(),
      players: new Map(), // clientId -> player
      nextId: 1,
    };
    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    return this.rooms.get(normalizeCode(code));
  }

  deleteRoom(code) {
    return this.rooms.delete(normalizeCode(code));
  }

  connectedPlayers(room) {
    return [...room.players.values()].filter((p) => p.connected);
  }

  /**
   * 加入或重新連線。
   * @returns {{player:any, rejoined:boolean} | {error:string}}
   */
  join(code, { clientId, name }) {
    const room = this.getRoom(code);
    if (!room) return { error: 'NO_ROOM' };
    const cid = String(clientId || '').slice(0, 64) || randomUUID();
    const existing = room.players.get(cid);
    if (existing) {
      existing.connected = true;
      existing.name = sanitizeName(name, existing.name);
      return { player: existing, rejoined: true };
    }
    if (this.maxPlayers > 0 && this.connectedPlayers(room).length >= this.maxPlayers) {
      return { error: 'ROOM_FULL' };
    }
    const used = new Set([...room.players.values()].map((p) => p.colorIndex));
    let colorIndex = 0;
    while (used.has(colorIndex)) colorIndex++;
    const id = room.nextId++;
    const player = {
      id,
      clientId: cid,
      name: sanitizeName(name, `玩家${id}`),
      colorIndex,
      color: colorFor(colorIndex),
      connected: true,
      order: id,
    };
    room.players.set(cid, player);
    return { player, rejoined: false };
  }

  disconnect(code, clientId) {
    const room = this.getRoom(code);
    const player = room?.players.get(clientId);
    if (!player) return null;
    player.connected = false;
    return player;
  }

  listRooms() {
    return [...this.rooms.values()].map((r) => ({
      code: r.code,
      players: this.connectedPlayers(r).length,
    }));
  }
}

export function publicPlayer(p) {
  return { id: p.id, name: p.name, color: p.color, order: p.order, connected: p.connected };
}
