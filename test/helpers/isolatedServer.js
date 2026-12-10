'use strict';
// server/*.js'ni /tmp'dagi vaqtinchalik papkaga ko'chirib, ularni SOXTA SDK
// (standart: test/fakeSdk) va soxta zod bilan yuklaydi. Haqiqiy SDK, `claude`
// CLI, jonli credentials va production server/data'ga tegilmaydi.
//
//   const iso = isolatedServer({ env: { RESULT_SETTLE_MS: '150' } });
//   const sm = iso.require('sessionManager.js');
//   const sdk = iso.sdk;   // yuklangan soxta SDK moduli
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const FAKE_SDK = path.join(ROOT, 'test', 'fakeSdk', 'index.js');

function isolatedServer({ sdkSource, env = {}, prefix = 'rw-iso-' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const configDir = path.join(root, 'claude-config');
  fs.mkdirSync(configDir, { mode: 0o700 });
  process.env.CLAUDE_CONFIG_DIR = configDir;
  for (const [k, v] of Object.entries(env)) process.env[k] = String(v);

  const srvDir = path.join(root, 'server');
  fs.mkdirSync(path.join(srvDir, 'data'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'server'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'server', f), path.join(srvDir, f));
  }

  const nm = path.join(root, 'node_modules');
  const sdkDir = path.join(nm, '@anthropic-ai', 'claude-agent-sdk');
  fs.mkdirSync(sdkDir, { recursive: true });
  fs.writeFileSync(path.join(sdkDir, 'index.js'),
    sdkSource || `module.exports = require(${JSON.stringify(FAKE_SDK)});\n`);
  fs.mkdirSync(path.join(nm, 'zod'), { recursive: true });
  fs.writeFileSync(path.join(nm, 'zod', 'index.js'), `
const chain = () => new Proxy(function () {}, { get: () => chain, apply: () => chain() });
module.exports = { z: chain() };
`);

  // `test.after` emas — 'exit'. sessionManager ham 'exit'da sessions_meta'ni
  // yozadi (papkani qayta yaratadi), shuning uchun tozalash har modul
  // yuklangandan keyin ENG OXIRGI tinglovchi qilib qayta qo'yiladi.
  const cleanup = () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* */ } };
  const keepCleanupLast = () => { process.removeListener('exit', cleanup); process.on('exit', cleanup); };
  keepCleanupLast();

  const sdk = require(sdkDir);
  if (!sdkSource && !sdk.FAKE_SDK) throw new Error("HIMOYA: soxta SDK yuklanmadi — test to'xtatildi");
  const load = (name) => { const m = require(path.join(srvDir, name)); keepCleanupLast(); return m; };
  return { root, srvDir, configDir, sdk, require: load };
}

module.exports = { isolatedServer, FAKE_SDK };
