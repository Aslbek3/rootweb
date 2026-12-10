'use strict';
// `npm test` uchun himoya: har bir unit test jarayoniga `--require` orqali
// yuklanadi (node --test uni bola jarayonlarga ham uzatadi).
//
//  - CLAUDE_CONFIG_DIR /tmp'dagi bo'sh papkaga qo'yiladi — `accounts.js` kabi
//    modullar standart yo'lda ham jonli ~/.claude'ni ko'rmaydi;
//  - fs orqali haqiqiy ~/.claude yoki server/data'ga (accounts, sessiya
//    meta'si, …) har qanday murojaat — o'qish ham, yozish ham — darhol
//    "HIMOYA: …" xatosi bilan to'xtatiladi.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const homes = new Set([os.homedir()]);
try { homes.add(os.userInfo().homedir); } catch { /* yo'q */ }
const FORBIDDEN = [...homes].map((h) => path.join(h, '.claude'))
  .concat([path.join(ROOT, 'server', 'data')]);

function forbidden(p) {
  if (typeof p !== 'string' && !(p instanceof URL) && !Buffer.isBuffer(p)) return null;
  let abs;
  try { abs = path.resolve(p instanceof URL ? p.pathname : String(p)); } catch { return null; }
  return FORBIDDEN.find((f) => abs === f || abs.startsWith(f + path.sep)) || null;
}

function guardFn(obj, name) {
  const orig = obj[name];
  if (typeof orig !== 'function') return;
  obj[name] = function guarded(p, ...rest) {
    const hit = forbidden(p) || (name.startsWith('rename') || name.startsWith('copy') || name.startsWith('symlink') || name.startsWith('link')
      ? forbidden(rest[0]) : null);
    if (hit) throw new Error(`HIMOYA: unit test haqiqiy ${hit} ga murojaat qildi (${name}) — test to'xtatildi`);
    return orig.call(this, p, ...rest);
  };
}

const NAMES = ['readFile', 'readFileSync', 'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync',
  'open', 'openSync', 'rename', 'renameSync', 'unlink', 'unlinkSync', 'rm', 'rmSync', 'copyFile',
  'copyFileSync', 'readdir', 'readdirSync', 'mkdir', 'mkdirSync', 'chmod', 'chmodSync',
  'createReadStream', 'createWriteStream', 'symlink', 'symlinkSync', 'existsSync', 'stat', 'statSync'];
for (const n of NAMES) guardFn(fs, n);
for (const n of ['readFile', 'writeFile', 'appendFile', 'open', 'rename', 'unlink', 'rm', 'copyFile',
  'readdir', 'mkdir', 'chmod', 'symlink', 'stat']) guardFn(fs.promises, n);

if (!process.env.CLAUDE_CONFIG_DIR || forbidden(process.env.CLAUDE_CONFIG_DIR)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-unit-cfg-'));
  process.env.CLAUDE_CONFIG_DIR = dir;
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* */ } });
}

module.exports = { forbidden, FORBIDDEN };
