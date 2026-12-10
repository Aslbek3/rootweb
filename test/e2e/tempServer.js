// E2E sinovlar uchun ALOHIDA vaqtinchalik rootweb nusxasi (/tmp'da, o'z
// porti, o'z soxta paroli va o'z test ma'lumotlari bilan). Production
// `server/data` (hisoblar, token, chat tarixi) va `.env` KO'CHIRILMAYDI —
// faqat server kodi va public/.
//
// QAT'IY QOIDA (CLAUDE.public.md): testlar haqiqiy Claude hisobiga, jonli
// credentials'ga yoki ishlab turgan saytga tegmaydi. Shuning uchun:
//   - `node_modules/@anthropic-ai/claude-agent-sdk` o'rniga SOXTA SDK
//     (`test/fakeSdk`), platforma `claude` binari o'rniga soxta skript
//     (hech qachon hisobga murojaat qilmaydi). Server kodi o'zgarmaydi;
//   - Claude config papkasi — vaqtinchalik (`CLAUDE_CONFIG_DIR`);
//   - production portlari (3210/3211) rad etiladi;
//   - HIMOYA: ishga tushishdan oldin va keyin tekshiriladi — haqiqiy SDK
//     yuklansa yoki server haqiqiy ~/.claude / server/data/accounts'ni
//     ko'rsa, test darhol xato bilan to'xtaydi.
//
//   const srv = await startTempServer({ port, name, projects: [{ id, label, history?, files? }], env?, seed? });
//   env  — qo'shimcha muhit (masalan FAKE_SDK_FIRST_MS; CLAUDE_CONFIG_DIR
//          berilsa u vaqtinchalik papka ichida bo'lishi shart);
//   seed — ({ dir, dataDir, configDir }) => test fayllarini yozish.
//   live — FAQAT `npm run test:live` (RUN_LIVE=1): haqiqiy SDK va haqiqiy hisob.
//   srv.base, srv.pw, srv.paths[id]; oxirida: await srv.stop();
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const FAKE_SDK_DIR = path.join(ROOT, 'test', 'fakeSdk');
const PRODUCTION_PORTS = new Set([3210, 3211]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Soxta `claude` CLI: faqat `auth status` ga "kirmagan" deb javob beradi.
const FAKE_CLAUDE_BIN = `#!/bin/sh
# Soxta claude CLI (testlar uchun) — haqiqiy hisobga HECH QACHON murojaat qilmaydi.
if [ "$1" = "auth" ] && [ "$2" = "status" ]; then
  echo '{"loggedIn":false}'
  exit 0
fi
echo "soxta claude: '$*' qo'llab-quvvatlanmaydi" >&2
exit 1
`;

function guardFail(msg) {
  return new Error(`HIMOYA: ${msg} — test to'xtatildi (haqiqiy hisob/sayt himoyasi)`);
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const inside = (child, parent) => {
  const rel = path.relative(real(parent), real(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Haqiqiy paketlar symlink, faqat Claude SDK (va uning platforma binari) soxta.
function buildFakeNodeModules(dir) {
  const src = path.join(ROOT, 'node_modules');
  const nm = path.join(dir, 'node_modules');
  fs.mkdirSync(nm);
  for (const name of fs.readdirSync(src)) {
    if (name === '@anthropic-ai') continue;
    fs.symlinkSync(path.join(src, name), path.join(nm, name));
  }
  const scope = path.join(nm, '@anthropic-ai');
  fs.mkdirSync(scope);
  const realScope = path.join(src, '@anthropic-ai');
  for (const name of fs.existsSync(realScope) ? fs.readdirSync(realScope) : []) {
    if (name === 'claude-agent-sdk' || name.startsWith('claude-agent-sdk-')) continue;
    fs.symlinkSync(path.join(realScope, name), path.join(scope, name));
  }
  fs.symlinkSync(FAKE_SDK_DIR, path.join(scope, 'claude-agent-sdk'));
  // `server/claudeBin.js` shu papkadagi bajariladigan `claude`ni topadi.
  const binDir = path.join(scope, 'claude-agent-sdk-soxta');
  fs.mkdirSync(binDir);
  fs.writeFileSync(path.join(binDir, 'claude'), FAKE_CLAUDE_BIN, { mode: 0o755 });
}

// Server ishga tushishidan OLDIN: hamma yo'llar vaqtinchalik papkada, SDK soxta.
function preflight({ dir, configDir }) {
  if (!inside(dir, os.tmpdir())) throw guardFail(`vaqtinchalik papka /tmp ichida emas: ${dir}`);
  if (!inside(configDir, dir)) throw guardFail(`CLAUDE_CONFIG_DIR vaqtinchalik papkadan tashqarida: ${configDir}`);
  for (const home of new Set([os.homedir(), os.userInfo().homedir])) {
    if (real(configDir) === real(path.join(home, '.claude'))) throw guardFail('CLAUDE_CONFIG_DIR haqiqiy ~/.claude ga ishora qiladi');
  }
  const accountsDir = path.join(dir, 'server', 'data', 'accounts');
  if (fs.existsSync(accountsDir) && (fs.lstatSync(accountsDir).isSymbolicLink() || !inside(accountsDir, dir))) {
    throw guardFail('server/data/accounts vaqtinchalik papkada emas');
  }
  if (real(path.join(dir, 'server', 'data')) === real(path.join(ROOT, 'server', 'data'))) throw guardFail('production server/data ishlatilyapti');
  if (fs.existsSync(path.join(dir, '.env'))) throw guardFail('vaqtinchalik papkada .env bor (haqiqiy parol/sozlama)');
  let sdk;
  try {
    sdk = require.resolve('@anthropic-ai/claude-agent-sdk', { paths: [path.join(dir, 'server')] });
  } catch (err) {
    throw guardFail(`SDK topilmadi: ${err.message}`);
  }
  if (real(sdk) !== real(path.join(FAKE_SDK_DIR, 'index.js'))) throw guardFail(`haqiqiy Claude SDK yuklanadi: ${real(sdk)}`);
}

// Server ishga tushgandan KEYIN: o'zidan so'raymiz — jonli credentials va
// hisob slotlari faqat test o'zi yozganlari bo'lishi kerak.
async function postflight({ base, pw, dataDir, expectLive }) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: pw }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!r.ok || !cookie) throw guardFail(`vaqtinchalik serverga kirib bo'lmadi (${r.status})`);
  const acc = await (await fetch(`${base}/api/accounts`, { headers: { cookie, origin: base } })).json();
  if (acc.live !== expectLive) throw guardFail(`server jonli credentials'ni ko'ryapti (live=${acc.live}, kutilgan ${expectLive})`);
  const seeded = new Set();
  const accDir = path.join(dataDir, 'accounts');
  for (const f of fs.existsSync(accDir) ? fs.readdirSync(accDir) : []) {
    try { seeded.add(JSON.parse(fs.readFileSync(path.join(accDir, f), 'utf8')).email || ''); } catch { /* e'tiborsiz */ }
  }
  for (const [slot, info] of Object.entries(acc.slots || {})) {
    if (info && info.connected && !seeded.has(info.email || '')) throw guardFail(`server test yozmagan hisob slotini ko'ryapti (${slot})`);
  }
}

async function startTempServer({ port, name, projects, env: extraEnv = {}, seed, live = false, expectLive = 'missing' }) {
  if (PRODUCTION_PORTS.has(Number(port))) throw guardFail(`port ${port} — ishlab turgan sayt porti`);
  if (live && process.env.RUN_LIVE !== '1') throw guardFail('haqiqiy hisob rejimi faqat RUN_LIVE=1 bilan (npm run test:live)');
  const dir = path.join(os.tmpdir(), `rootweb-e2e-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'server', 'data'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'server'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'server', f), path.join(dir, 'server', f));
  }
  fs.cpSync(path.join(ROOT, 'public'), path.join(dir, 'public'), { recursive: true });
  if (live) fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  else buildFakeNodeModules(dir);
  const configDir = extraEnv.CLAUDE_CONFIG_DIR || path.join(dir, 'claude-config');
  if (!live) fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });

  const now = Date.now();
  const paths = {};
  const meta = {};
  const list = projects.map((p, i) => {
    const wsDir = path.join(dir, `ws-${p.label}`);
    fs.mkdirSync(wsDir);
    for (const [fname, content] of Object.entries(p.files || {})) fs.writeFileSync(path.join(wsDir, fname), content);
    paths[p.id] = wsDir;
    if (p.history) meta[p.id] = { sdkSessionId: null, cwd: wsDir, permissionMode: 'default', history: p.history };
    // Birinchi loyiha eng oxirgi ishlatilgan — ulanishda u ochiladi.
    return { id: p.id, path: wsDir, label: p.label, description: '', pm2Name: '', lastUsed: now - i * 1000 };
  });
  const dataDir = path.join(dir, 'server', 'data');
  fs.writeFileSync(path.join(dataDir, 'projects.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(dataDir, 'sessions_meta.json'), JSON.stringify(meta));
  // Qo'shimcha test ma'lumotlari (masalan soxta hisob slotlari).
  if (seed) seed({ dir, dataDir, configDir });
  if (!live) preflight({ dir, configDir });

  // Har safar yangi tasodifiy parol — haqiqiy .env'dagi APP_PASSWORD ishlatilmaydi.
  const pw = crypto.randomBytes(9).toString('hex');
  const { CLAUDE_CONFIG_DIR: _ignored, ...rest } = extraEnv;
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      HOST: '127.0.0.1',
      APP_PASSWORD: pw,
      SESSION_SECRET: crypto.randomBytes(16).toString('hex'),
      PROJECT_DIR: paths[projects[0].id],
      ...rest,
      // server/index.js CLAUDE_* ni tozalaydi — config papkasi shu nom bilan.
      ...(live ? {} : { ROOTWEB_CLAUDE_CONFIG_DIR: configDir }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = async () => {
    child.kill('SIGTERM');
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; i < 50 && !out.includes('ishga tushdi'); i += 1) await sleep(200);
  if (!out.includes('ishga tushdi')) { await stop(); throw new Error(`vaqtinchalik server ishga tushmadi:\n${out}`); }
  if (!live) {
    try {
      await postflight({ base, pw, dataDir, expectLive });
    } catch (err) {
      await stop();
      throw err;
    }
  }

  return { dir, pw, paths, base, configDir, log: () => out, stop };
}

module.exports = { startTempServer, buildFakeNodeModules, FAKE_SDK_DIR };
