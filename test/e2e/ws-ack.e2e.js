// WS protokoli: chat_ack, dublikat id, ping/pong, uzilib qayta yuborish.
//
// JONLI serverda ishlaydi (npm test emas): pm2 dagi rootweb, haqiqiy login va
// Claude'ga qisqa "ok" xabari. Vaqtinchalik test loyihasi yaratiladi va
// oxirida o'chiriladi — boshqa chatlarga tegmaydi.
// Ishga tushirish (VPS'da):  npm run test:e2e
//   PLAYWRIGHT_CORE — playwright-core papkasi (rootweb dependency emas),
//                     masalan /root/.npm/_npx/<hash>/node_modules/playwright-core
const fs = require('fs');
const WebSocket = require('ws');
const env = Object.fromEntries(fs.readFileSync(require('path').join(__dirname, '..', '..', '.env'), 'utf8').split('\n')
  .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
const BASE = `http://127.0.0.1:${env.PORT || 3211}`;
const ORIGIN = env.PUBLIC_ORIGIN || BASE;
const PASSWORD = (env.APP_PASSWORD || '').split(',')[0].trim();
const log = (...a) => console.log(...a);
let fails = 0;
const check = (ok, name) => { log(ok ? 'PASS' : 'FAIL', name); if (!ok) fails += 1; };

async function main() {
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  check(r.ok && cookie.startsWith('session='), 'login');
  fs.mkdirSync('/tmp/rootweb-ack-test', { recursive: true });
  const pr = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ path: '/tmp/rootweb-ack-test', label: 'ack-test (vaqtinchalik)' }) })).json();
  const pid = pr.project.id;
  log('test project', pid);

  function open() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${BASE.replace('http', 'ws')}/ws`, { headers: { cookie, origin: ORIGIN } });
      ws.events = [];
      ws.on('message', (d) => { const m = JSON.parse(d.toString()); ws.events.push(m); });
      ws.on('open', () => resolve(ws));
      ws.on('error', reject);
    });
  }
  const waitFor = (ws, pred, ms = 10000) => new Promise((resolve) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const hit = ws.events.find(pred);
      if (hit || Date.now() - t0 > ms) { clearInterval(iv); resolve(hit || null); }
    }, 50);
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    // 1) ulanish + loyihaga o'tish
    let ws = await open();
    await waitFor(ws, (m) => m.type === 'session_state');
    ws.send(JSON.stringify({ type: 'switch_project', id: pid }));
    const st = await waitFor(ws, (m) => m.type === 'session_state' && m.projectId === pid);
    check(!!st && typeof st.lastActivityAgoMs === 'number', 'session_state projectId + lastActivityAgoMs');

    // 2) heartbeat
    ws.send(JSON.stringify({ type: 'ping' }));
    check(!!(await waitFor(ws, (m) => m.type === 'pong', 3000)), 'ping -> pong');

    // 3) chat -> user_message + chat_ack + user_delivered
    const A = `m-e2e-${Date.now()}-a`;
    ws.send(JSON.stringify({ type: 'chat', id: A, text: "Bu avtomatik sinov. Faqat 'ok' so'zini yoz, hech qanday tool ishlatma." }));
    const ack = await waitFor(ws, (m) => m.type === 'chat_ack' && m.id === A, 5000);
    check(!!ack && !ack.duplicate, 'chat_ack 5s ichida keldi');
    check(!!(await waitFor(ws, (m) => m.type === 'user_message' && m.id === A, 2000)), 'user_message broadcast (id bilan)');
    check(!!(await waitFor(ws, (m) => m.type === 'user_delivered' && m.id === A, 5000)), 'user_delivered (✓✓)');

    // 4) dublikat — qayta ishlanmasligi kerak
    ws.send(JSON.stringify({ type: 'chat', id: A, text: 'dublikat' }));
    const dup = await waitFor(ws, (m) => m.type === 'chat_ack' && m.id === A && m.duplicate, 3000);
    await sleep(800);
    check(!!dup, 'dublikat -> chat_ack duplicate:true');
    check(ws.events.filter((m) => m.type === 'user_message' && m.id === A).length === 1, 'dublikat qayta yozilmadi');

    const res = await waitFor(ws, (m) => m.type === 'result', 120000);
    check(!!res && !res.isError, 'Claude javobi tugadi (result)');
    const reply = ws.events.filter((m) => m.type === 'assistant').map((m) => m.text).join(' ');
    log('  Claude javobi:', JSON.stringify(reply.slice(0, 80)));

    // 5) "uzilish": xabar yuborilib, ack o'qilmasdan ulanish uziladi,
    //    keyin klient qayta ulanib shu id bilan qayta yuboradi.
    const B = `m-e2e-${Date.now()}-b`;
    ws.send(JSON.stringify({ type: 'chat', id: B, text: "Ikkinchi sinov: faqat 'ok2' deb yoz." }));
    ws.terminate();
    await sleep(500);
    ws = await open();
    await waitFor(ws, (m) => m.type === 'session_state');
    ws.send(JSON.stringify({ type: 'switch_project', id: pid }));
    const st2 = await waitFor(ws, (m) => m.type === 'session_state' && m.projectId === pid);
    const inHist = (st2.history || []).filter((e) => e.type === 'user_message' && e.id === B).length;
    check(inHist === 1, 'uzilishdan keyin xabar tarixda bor (1 marta)');
    ws.send(JSON.stringify({ type: 'chat', id: B, text: "Ikkinchi sinov: faqat 'ok2' deb yoz." }));
    const dup2 = await waitFor(ws, (m) => m.type === 'chat_ack' && m.id === B, 3000);
    check(!!dup2 && dup2.duplicate === true, 'qayta yuborilgan xabar dublikat sifatida tanildi');
    await waitFor(ws, (m) => m.type === 'result', 120000);
    ws.close();
  } finally {
    const d = await fetch(`${BASE}/api/projects/${pid}`, { method: 'DELETE', headers: { cookie, origin: ORIGIN } });
    log('cleanup: test loyihasi o\'chirildi', d.status);
    fs.rmSync('/tmp/rootweb-ack-test', { recursive: true, force: true });
  }
  log(fails ? `\n${fails} ta FAIL` : '\nHAMMASI O\'TDI');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
