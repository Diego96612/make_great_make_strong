import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveStatic, lanAddresses, PUBLIC_DIR } from '../../server/app.js';

test('首頁與手把路由對應到正確檔案', () => {
  assert.equal(resolveStatic('/'), path.join(PUBLIC_DIR, 'index.html'));
  assert.equal(resolveStatic('/play'), path.join(PUBLIC_DIR, 'play.html'));
  assert.equal(resolveStatic('/games/kart/engine.js'), path.join(PUBLIC_DIR, 'games', 'kart', 'engine.js'));
});

test('擋下跳出 public 資料夾的路徑', () => {
  for (const bad of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/etc/passwd', '/a/../../server/app.js']) {
    const r = resolveStatic(bad);
    assert.ok(r === null || r.startsWith(PUBLIC_DIR + path.sep), `${bad} -> ${r}`);
  }
  assert.equal(resolveStatic('/%E0%A4%A'), null);
  assert.equal(resolveStatic('/a%00b'), null);
});

test('區網 IP：192.168 優先、排除 internal 與 IPv6，HOST_IP 放第一', () => {
  const ifaces = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    docker0: [{ family: 'IPv4', address: '172.17.0.1', internal: false }],
    eth0: [
      { family: 'IPv6', address: 'fe80::1', internal: false },
      { family: 'IPv4', address: '10.0.0.5', internal: false },
    ],
    wlan0: [{ family: 4, address: '192.168.1.20', internal: false }],
    weird: [{ family: 'IPv4', address: '100.64.0.1', internal: false }],
    empty: undefined,
  };
  assert.deepEqual(lanAddresses('', ifaces), ['192.168.1.20', '10.0.0.5', '172.17.0.1', '100.64.0.1']);
  assert.deepEqual(lanAddresses('192.168.1.99', ifaces)[0], '192.168.1.99');
  assert.equal(lanAddresses('10.0.0.5', ifaces).filter((x) => x === '10.0.0.5').length, 1);
});

test('不傳 interfaces 時讀取本機網卡', () => {
  assert.ok(Array.isArray(lanAddresses()));
});
