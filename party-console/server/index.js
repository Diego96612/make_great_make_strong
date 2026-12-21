// 啟動入口：設定一律從環境變數讀取
import { existsSync } from 'node:fs';
import { createApp, lanAddresses } from './app.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({
  port,
  host: process.env.HOST || '0.0.0.0',
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/+$/, ''),
  hostIp: process.env.HOST_IP || '',
  maxPlayers: Number(process.env.MAX_PLAYERS || 0),
  log: (msg) => console.log(`[${new Date().toLocaleTimeString('zh-TW', { hour12: false })}] ${msg}`),
});

let actualPort;
try {
  actualPort = await app.start();
} catch (err) {
  if (err.code === 'EADDRINUSE') console.error(`連接埠 ${port} 已被其他程式使用，請關掉它或用 PORT 環境變數換一個`);
  else console.error('啟動失敗：', err.message);
  process.exit(1);
}
const ips = existsSync('/.dockerenv') && !process.env.HOST_IP ? [] : lanAddresses(process.env.HOST_IP);
console.log('派對主機已啟動！');
console.log(`  主畫面（電腦/電視）：http://localhost:${actualPort}`);
for (const ip of ips) console.log(`  區網網址：http://${ip}:${actualPort}`);
if (process.env.PUBLIC_URL) console.log(`  手機加入網址：${process.env.PUBLIC_URL}`);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    console.log('關閉中…');
    await app.stop();
    process.exit(0);
  });
}
