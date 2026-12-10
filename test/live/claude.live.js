// HAQIQIY HISOB bilan sinov — FAQAT qo'lda:  RUN_LIVE=1 npm run test:live
//
// `npm test` va `npm run test:e2e` buni HECH QACHON ishga tushirmaydi.
// /tmp'dagi vaqtinchalik serverga (port 3295, ishlab turgan sayt emas, soxta
// parol) HAQIQIY @anthropic-ai/claude-agent-sdk ulanadi va jonli ~/.claude
// credentials bilan Claude'ga BITTA qisqa xabar yuboriladi: obuna limitidan
// ozgina sarflanadi, token yangilanishi ~/.claude/.credentials.json'ga
// yozilishi mumkin. Ishlab turgan sayt bilan bir vaqtda token yangilanishi
// poygasiga yo'l qo'ymaslik uchun token 10 daqiqadan kam qolgan bo'lsa,
// sinov boshlanmaydi.
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { startTempServer } = require('../e2e/tempServer');

const log = (...a) => console.log(...a);

function warn() {
  log('==================================================================');
  log(" OGOHLANTIRISH: test:live HAQIQIY Claude hisobini ishlatadi.");
  log("  - jonli ~/.claude credentials o'qiladi, token yangilanishi mumkin;");
  log("  - Claude'ga 1 ta qisqa xabar ketadi (obuna limitidan sarflanadi).");
  log(" Davom etish uchun:  RUN_LIVE=1 npm run test:live");
  log('==================================================================');
}

function tokenMinutesLeft() {
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, '.credentials.json'), 'utf8'));
    const exp = Number(c && c.claudeAiOauth && c.claudeAiOauth.expiresAt) || 0;
    return exp ? Math.floor((exp - Date.now()) / 60000) : null;
  } catch { return null; }
}

async function main() {
  warn();
  if (process.env.RUN_LIVE !== '1') {
    log("\nRUN_LIVE=1 berilmagan — hech narsa ishga tushirilmadi.");
    process.exit(1);
  }
  const left = tokenMinutesLeft();
  if (left === null) { log("\nJonli credentials topilmadi yoki o'qib bo'lmadi — to'xtatildi."); process.exit(1); }
  log(`\nJonli token: ~${left} daqiqa qoldi.`);
  if (left < 10) { log("Token 10 daqiqadan kam — yangilanish poygasi xavfi, sinov boshlanmadi."); process.exit(1); }

  const srv = await startTempServer({ port: 3295, name: 'live', live: true, projects: [{ id: 'p-live', label: 'live-test' }] });
  let ok = false;
  try {
    const r = await fetch(`${srv.base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: srv.base }, body: JSON.stringify({ password: srv.pw }) });
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    if (!r.ok || !cookie) throw new Error('login muvaffaqiyatsiz');
    const ws = await new Promise((resolve, reject) => {
      const w = new WebSocket(`${srv.base.replace('http', 'ws')}/ws`, { headers: { cookie, origin: srv.base } });
      w.events = [];
      w.on('message', (d) => w.events.push(JSON.parse(d.toString())));
      w.on('open', () => resolve(w));
      w.on('error', reject);
    });
    const waitFor = (pred, ms) => new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const hit = ws.events.find(pred);
        if (hit || Date.now() - t0 > ms) { clearInterval(iv); resolve(hit || null); }
      }, 100);
    });
    await waitFor((m) => m.type === 'session_state', 10000);
    ws.send(JSON.stringify({ type: 'switch_project', id: 'p-live' }));
    await waitFor((m) => m.type === 'session_state' && m.projectId === 'p-live', 10000);
    ws.send(JSON.stringify({ type: 'chat', id: `live-${Date.now()}`, text: "Bu avtomatik sinov. Faqat 'ok' so'zini yoz, hech qanday tool ishlatma." }));
    const res = await waitFor((m) => m.type === 'result', 120000);
    const reply = ws.events.filter((m) => m.type === 'assistant').map((m) => m.text).join(' ');
    log('Claude javobi:', JSON.stringify(reply.slice(0, 80)));
    ok = !!res && !res.isError && /ok/i.test(reply);
    ws.close();
  } finally {
    await srv.stop();
  }
  log(ok ? '\nPASS: haqiqiy hisob bilan javob olindi' : '\nFAIL: haqiqiy hisob bilan javob olinmadi');
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error('XATO', e.message); process.exit(2); });
