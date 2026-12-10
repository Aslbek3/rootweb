// E2E sinovlar uchun ALOHIDA vaqtinchalik rootweb nusxasi (/tmp'da, o'z
// porti va o'z test ma'lumotlari bilan). Production `server/data` (hisoblar,
// token, chat tarixi) KO'CHIRILMAYDI — kod, public/ va node_modules (symlink)
// xolos. Tarix faqat server ishga tushganda diskdan o'qiladi, shuning uchun
// oldindan tayyorlangan tarixli loyihalarni production'ni restart qilmasdan
// sinash uchun shu yo'l kerak.
//
//   const srv = await startTempServer({ port, name, projects: [{ id, label, history?, files? }], env?, seed? });
//   env  — qo'shimcha muhit (masalan CLAUDE_CONFIG_DIR: haqiqiy hisobdan ajratish —
//          server CLAUDE_* ni tozalaydi, shuning uchun u ROOTWEB_CLAUDE_CONFIG_DIR
//          nomi bilan uzatiladi, `server/index.js` uni qayta o'rnatadi);
//   seed — ({ dir, dataDir }) => server/data ga qo'shimcha fayllar yozish.
//   srv.base, srv.pw, srv.paths[id]; oxirida: await srv.stop();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startTempServer({ port, name, projects, env: extraEnv, seed }) {
  const dir = `/tmp/rootweb-e2e-${name}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'server', 'data'), { recursive: true });
  for (const f of fs.readdirSync(path.join(ROOT, 'server'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'server', f), path.join(dir, 'server', f));
  }
  fs.cpSync(path.join(ROOT, 'public'), path.join(dir, 'public'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));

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
  fs.writeFileSync(path.join(dir, 'server', 'data', 'projects.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(dir, 'server', 'data', 'sessions_meta.json'), JSON.stringify(meta));
  // Qo'shimcha test ma'lumotlari (masalan soxta hisob slotlari).
  if (seed) seed({ dir, dataDir: path.join(dir, 'server', 'data') });

  const pw = crypto.randomBytes(9).toString('hex');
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
      ...(extraEnv || {}),
      ...(extraEnv && extraEnv.CLAUDE_CONFIG_DIR ? { ROOTWEB_CLAUDE_CONFIG_DIR: extraEnv.CLAUDE_CONFIG_DIR } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 50 && !out.includes('ishga tushdi'); i += 1) await sleep(200);
  if (!out.includes('ishga tushdi')) { child.kill(); throw new Error(`vaqtinchalik server ishga tushmadi:\n${out}`); }

  return {
    dir,
    pw,
    paths,
    base: `http://127.0.0.1:${port}`,
    log: () => out,
    async stop() {
      child.kill('SIGTERM');
      await sleep(500);
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { startTempServer };
