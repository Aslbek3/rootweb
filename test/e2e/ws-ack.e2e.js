// WS protokoli: chat_ack, dublikat id, ping/pong, uzilib qayta yuborish.
//
// /tmp'dagi VAQTINCHALIK serverda, SOXTA Claude SDK bilan (tempServer.js) —
// haqiqiy hisob, jonli credentials va ishlab turgan saytga tegmaydi.
// Qo'shimcha: soxta SDK'ning tool_use -> ruxsat -> tool_result oqimi.
// Ishga tushirish (VPS'da):  npm run test:e2e
const WebSocket = require('ws');
const { startTempServer } = require('./tempServer');

let BASE = '';
let ORIGIN = '';
let PASSWORD = '';
const log = (...a) => console.log(...a);
let fails = 0;
const check = (ok, name) => { log(ok ? 'PASS' : 'FAIL', name); if (!ok) fails += 1; };

async function main() {
  const srv = await startTempServer({ port: 3291, name: 'ws-ack', projects: [{ id: 'p-ack', label: 'ack-test' }] });
  BASE = srv.base;
  ORIGIN = srv.base;
  PASSWORD = srv.pw;
  const r = await fetch(`${BASE}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  check(r.ok && cookie.startsWith('session='), 'login');
  const pid = 'p-ack';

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
    // B javobi qayta ulanishdan oldin tugagan bo'lishi ham mumkin — shunchaki kutamiz.
    await waitFor(ws, (m) => m.type === 'result', 10000);
    await sleep(300);

    // 6) tool oqimi (soxta SDK): tool_use -> avto-ruxsat (xavfsiz Bash) -> tool_result
    const before = ws.events.length;
    const C = `m-e2e-${Date.now()}-c`;
    ws.send(JSON.stringify({ type: 'chat', id: C, text: 'Tool sinovi. TOOL:Bash:echo salom' }));
    const tu = await waitFor(ws, (m) => m.type === 'tool_use' && ws.events.indexOf(m) >= before, 10000);
    check(!!tu && tu.name === 'Bash' && tu.input && tu.input.command === 'echo salom', 'tool_use voqeasi keldi (Bash: echo salom)');
    const tr = await waitFor(ws, (m) => m.type === 'tool_result' && tu && m.id === tu.id, 10000);
    check(!!tr && !tr.isError && /soxta natija: echo salom/.test(tr.output || ''), 'tool_result (xavfsiz buyruq avto-ruxsat bilan bajarildi)');
    const res3 = await waitFor(ws, (m) => m.type === 'result' && tr && ws.events.indexOf(m) > ws.events.indexOf(tr), 10000);
    check(!!res3 && !res3.isError, 'tool navbati yakunlandi (result)');
    ws.close();
  } finally {
    await srv.stop();
    log("cleanup: vaqtinchalik server to'xtatildi va o'chirildi");
  }
  log(fails ? `\n${fails} ta FAIL` : '\nHAMMASI O\'TDI');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
