// server/config.js — PROXIES / STATIC_MOUNTS tahlili (sandbox sozlamalari).
const test = require('node:test');
const assert = require('node:assert');
const { parseProxies, parseStaticMounts } = require('../server/config');

test('PROXIES: bo\'sh — hech narsa ulanmaydi (rootweb standarti)', () => {
  assert.deepStrictEqual(parseProxies('', '/savdo', 0), []);
  assert.deepStrictEqual(parseProxies(undefined, '/savdo', 0), []);
});

test('PROXIES: bir nechta yozuv', () => {
  assert.deepStrictEqual(parseProxies('/savdo:3212, /kassa:3216', '/savdo', 0), [
    { prefix: '/savdo', port: 3212 },
    { prefix: '/kassa', port: 3216 },
  ]);
});

test('PROXIES: eski PROXY_PORT/PROXY_PREFIX ham ishlaydi', () => {
  assert.deepStrictEqual(parseProxies('', '/savdo', 3212), [{ prefix: '/savdo', port: 3212 }]);
  // bir xil prefiks PROXIES'da bo'lsa — ikki marta qo'shilmaydi
  assert.deepStrictEqual(parseProxies('/savdo:3300', '/savdo', 3212), [{ prefix: '/savdo', port: 3300 }]);
});

test('PROXIES: noto\'g\'ri yozuv server ishga tushishini to\'xtatadi', () => {
  for (const bad of ['savdo:3212', '/savdo', '/savdo:abc', '/savdo:70000', '/api:3000', '/ws:1', '/a/b:3000', '/x y:3000', '/savdo:3212,/savdo:3213']) {
    assert.throws(() => parseProxies(bad, '/savdo', 0), Error, bad);
  }
});

test('STATIC_MOUNTS: bo\'sh, to\'g\'ri va noto\'g\'ri yozuvlar', () => {
  assert.deepStrictEqual(parseStaticMounts(''), []);
  assert.deepStrictEqual(parseStaticMounts('/kassir-pos:/root/vps/claudeweb/polat2/kassir-pos/dist'), [
    { prefix: '/kassir-pos', dir: '/root/vps/claudeweb/polat2/kassir-pos/dist' },
  ]);
  for (const bad of ['/kassir-pos:dist', 'kassir-pos:/a', '/api:/a', '/kassir-pos']) {
    assert.throws(() => parseStaticMounts(bad), Error, bad);
  }
});
