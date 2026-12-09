// Tezlik sinovlari:
//   (a) uzun javobda matn Claude tugatishidan OLDIN ekranda paydo bo'ladi
//       (streaming, `assistant_delta`);
//   (b) yakuniy javob bitta pufakcha bo'lib qoladi — dublikat yo'q (sahifa
//       yangilangandan keyin ham), nusxa tugmasi yakuniy xom matnni beradi;
//   (c) 500 voqeali tarixli loyihaga o'tish 1 soniyadan tez chiziladi
//       (CPU 4x sekinlashtirilgan — telefonga yaqin).
//
// JONLI serverda ishlaydi (npm test emas). (a)/(b) pm2'dagi rootweb'da
// vaqtinchalik test loyihasi bilan (Claude'ga bitta qisqa so'rov). (c) uchun
// /tmp'da ALOHIDA vaqtinchalik server nusxasi ko'tariladi (port 3299, o'z
// test ma'lumotlari bilan — production `server/data` ko'chirilmaydi), chunki
// tarix faqat server ishga tushganda diskdan o'qiladi va production'ni
// restart qilish ochiq sessiyalarni uzardi.
// Ishga tushirish (VPS'da):  npm run test:e2e
//   PLAYWRIGHT_CORE — playwright-core papkasi (rootweb dependency emas).
//   SHOTS_DIR       — screenshotlar (standart /tmp/rootweb-tezlik-shots).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const ROOT = path.join(__dirname, '..', '..');
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')
  .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
const API = `http://127.0.0.1:${env.PORT || 3211}`;
const SITE = env.PUBLIC_ORIGIN || 'https://rootweb.duckdns.org';
const PASSWORD = (env.APP_PASSWORD || '').split(',')[0].trim();
const SHOTS = process.env.SHOTS_DIR || '/tmp/rootweb-tezlik-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra || ''); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, base) {
  await page.goto(`${base}/login.html`);
  await page.fill('#password', PASSWORD);
  await page.click('#loginForm button[type=submit]');
  await page.waitForURL(`${base}/`, { timeout: 15000 });
}

// ---------------- (a) + (b): jonli server ----------------
async function streamingTests(browser) {
  const TEST_DIR = '/tmp/rootweb-stream-test';
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const lr = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  const cookie = (lr.headers.get('set-cookie') || '').split(';')[0];
  const pid = (await (await fetch(`${API}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ path: TEST_DIR, label: 'stream-test (vaqtinchalik)' }) })).json()).project.id;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE });
  try {
    const page = await ctx.newPage();
    const T0 = Date.now();
    let deltas = 0; let firstDeltaAt = null; let finalAt = null; let resultAt = null;
    const finals = [];
    page.on('websocket', (w) => {
      w.on('framereceived', (f) => {
        const p = String(f.payload);
        if (p.startsWith('{"type":"assistant_delta"')) { deltas += 1; if (!firstDeltaAt) firstDeltaAt = Date.now() - T0; }
        else if (p.startsWith('{"type":"assistant"')) { finals.push(JSON.parse(p).text); finalAt = Date.now() - T0; }
        else if (p.startsWith('{"type":"result"')) resultAt = Date.now() - T0;
      });
    });
    await login(page, SITE);
    await page.waitForFunction((d) => document.getElementById('cwdLabel').textContent.trim() === d, TEST_DIR, { timeout: 15000 });

    await page.fill('#input', "Streaming sinovi. Hech qanday tool ishlatma. 1 dan 40 gacha sonlarni har birini alohida qatorda so'z bilan yoz, masalan: 1 — bir. Boshqa hech narsa yozma.");
    await page.click('#sendBtn');

    // Ekranda oqimdagi matn qachon ko'rindi (sahifa tomonidan o'lchanadi).
    let visibleAt = null; let visibleLen = 0; let shotMid = false;
    while (Date.now() - T0 < 180000 && !resultAt) {
      const len = await page.evaluate(() => {
        const el = document.querySelector('.line.assistant.streaming .line-text');
        return el ? el.textContent.length : 0;
      });
      if (len > 0 && !visibleAt) { visibleAt = Date.now() - T0; visibleLen = len; }
      if (len > 80 && !shotMid) { await page.screenshot({ path: `${SHOTS}/1-telefon-streaming.png` }); shotMid = true; }
      await sleep(100);
    }
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 60000 }).catch(() => {});
    console.log(`  bo'laklar: ${deltas}, birinchi bo'lak +${firstDeltaAt}ms, ekranda +${visibleAt}ms (${visibleLen} belgi), yakuniy +${finalAt}ms`);
    check(deltas > 3, '(a) server assistant_delta bo\'laklarini yubordi', `${deltas} ta`);
    check(visibleAt !== null && finalAt !== null && visibleAt < finalAt - 500, '(a) matn javob tugashidan oldin ekranda paydo bo\'ldi',
      `ekranda +${visibleAt}ms < yakuniy +${finalAt}ms`);

    const countAssistant = () => page.locator('.line.assistant').count();
    check(finals.length >= 1, '(b) yakuniy assistant xabari keldi', `${finals.length} ta`);
    check(await countAssistant() === finals.length, '(b) pufakchalar soni = yakuniy xabarlar soni (dublikat yo\'q)', `${await countAssistant()} / ${finals.length}`);
    check(await page.locator('.line.assistant.streaming').count() === 0, '(b) oqim holatida qolgan pufakcha yo\'q');
    const last = page.locator('.line.assistant').last();
    check(await last.locator('.msg-meta .copy-btn').count() === 1, '(b) yakuniy pufakchada nusxa tugmasi bor');
    await last.locator('.msg-meta .copy-btn').click();
    await sleep(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    check(clip === finals[finals.length - 1], '(b) nusxa yakuniy xom matnni berdi', `${clip.length} belgi`);
    check(/qirq/i.test(await last.textContent()), '(b) yakuniy matn to\'liq (40 gacha)');
    await page.screenshot({ path: `${SHOTS}/2-telefon-yakun.png` });

    await page.reload();
    await page.waitForFunction((d) => document.getElementById('cwdLabel').textContent.trim() === d, TEST_DIR, { timeout: 15000 });
    await sleep(500);
    check(await countAssistant() === finals.length, '(b) F5 dan keyin ham dublikat yo\'q', `${await countAssistant()}`);

    const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await ctx.storageState() });
    const dp = await dctx.newPage();
    await dp.goto(`${SITE}/`);
    await dp.waitForFunction((d) => document.getElementById('cwdLabel').textContent.trim() === d, TEST_DIR, { timeout: 15000 });
    await sleep(500);
    await dp.screenshot({ path: `${SHOTS}/3-kompyuter-1440.png` });
    await dctx.close();
  } finally {
    await ctx.close();
    const d = await fetch(`${API}/api/projects/${pid}`, { method: 'DELETE', headers: { cookie } });
    console.log("  cleanup: test loyihasi o'chirildi", d.status);
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

// ---------------- (c): 500 voqeali tarix, alohida vaqtinchalik server ----------------
function fakeHistory(n) {
  const h = [];
  let i = 0;
  while (h.length < n) {
    i += 1;
    h.push({ type: 'user_message', id: `m-hist-${i}`, text: `${i}-savol: loglarni tekshirib ber`, imageCount: 0, delivered: true });
    h.push({ type: 'assistant', text: `## ${i}-qadam\n\nLoglarni ko'raman. Asosiy fikrlar:\n- birinchi band **muhim**\n- ikkinchi band \`kod\`\n\n\`\`\`bash\npm2 logs bot-${i} --lines 50\n\`\`\`` });
    h.push({ type: 'tool_use', id: `tu-${i}`, name: 'Bash', input: { command: `pm2 logs bot-${i} --lines 50 --nostream`, description: 'Loglarni olaman' } });
    h.push({ type: 'tool_result', id: `tu-${i}`, isError: false, output: Array.from({ length: 30 }, (_, k) => `2026-12-09 12:00:${String(k).padStart(2, '0')} bot-${i}: ishlayapti, so'rov #${k}`).join('\n') });
    h.push({ type: 'result', isError: false });
  }
  return h.slice(0, n);
}

async function startTempServer() {
  const dir = '/tmp/rootweb-e2e-instance';
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'server', 'data'), { recursive: true });
  // Kod nusxasi — production `server/data` (hisoblar, token, tarix) KO'CHIRILMAYDI.
  for (const f of fs.readdirSync(path.join(ROOT, 'server'))) {
    if (f.endsWith('.js')) fs.copyFileSync(path.join(ROOT, 'server', f), path.join(dir, 'server', f));
  }
  fs.cpSync(path.join(ROOT, 'public'), path.join(dir, 'public'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  const wsA = path.join(dir, 'ws-kichik'); const wsB = path.join(dir, 'ws-katta');
  fs.mkdirSync(wsA); fs.mkdirSync(wsB);
  const now = Date.now();
  const projects = [
    { id: 'p-kichik', path: wsA, label: 'kichik', description: '', pm2Name: '', lastUsed: now },
    { id: 'p-katta', path: wsB, label: 'katta', description: '', pm2Name: '', lastUsed: now - 1000 },
  ];
  fs.writeFileSync(path.join(dir, 'server', 'data', 'projects.json'), JSON.stringify(projects));
  fs.writeFileSync(path.join(dir, 'server', 'data', 'sessions_meta.json'), JSON.stringify({
    'p-katta': { sdkSessionId: null, cwd: wsB, permissionMode: 'default', history: fakeHistory(500) },
  }));
  const pw = crypto.randomBytes(9).toString('hex');
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: dir,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: '3299', HOST: '127.0.0.1', APP_PASSWORD: pw, SESSION_SECRET: crypto.randomBytes(16).toString('hex'), PROJECT_DIR: wsA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 50 && !out.includes('ishga tushdi'); i += 1) await sleep(200);
  if (!out.includes('ishga tushdi')) { child.kill(); throw new Error('vaqtinchalik server ishga tushmadi:\n' + out); }
  return { child, dir, pw, base: 'http://127.0.0.1:3299' };
}

async function historyRenderTest(browser) {
  const srv = await startTempServer();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    // `session_state` kelgan zahoti (ilovaning o'z handleridan OLDIN) vaqtni
    // belgilaymiz, keyin chizish + layout + paint tugaganini o'lchaymiz.
    await ctx.addInitScript(() => {
      const Orig = window.WebSocket;
      window.__renders = [];
      window.WebSocket = function (...args) {
        const ws = new Orig(...args);
        ws.addEventListener('message', (ev) => {
          if (typeof ev.data !== 'string' || !ev.data.startsWith('{"type":"session_state"')) return;
          const t0 = performance.now();
          setTimeout(() => requestAnimationFrame(() => setTimeout(() => {
            window.__renders.push({ ms: performance.now() - t0, nodes: document.getElementById('messages').childElementCount });
          })));
        });
        return ws;
      };
      window.WebSocket.prototype = Orig.prototype;
      Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${srv.base}/login.html`);
    await page.fill('#password', srv.pw);
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
    await page.waitForFunction(() => window.__renders.length >= 1, null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('#projectList .project-row').length >= 2, null, { timeout: 15000 });

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const before = await page.evaluate(() => window.__renders.length);
    await page.locator('#projectList .project-row .project-info', { hasText: 'katta' }).dispatchEvent('click');
    await page.waitForFunction((n) => window.__renders.length > n, before, { timeout: 30000 });
    const r = await page.evaluate(() => window.__renders[window.__renders.length - 1]);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log(`  500 voqeali tarix chizildi: ${Math.round(r.ms)}ms (CPU 4x sekin), ekrandagi elementlar: ${r.nodes}`);
    check(r.ms < 1000, '(c) 500 voqeali tarix 1 soniyadan tez chizildi', `${Math.round(r.ms)}ms`);
    check(r.nodes <= 110, '(c) faqat oxirgi qismi chizildi', `${r.nodes} element`);
    const more = page.locator('.history-more');
    check(await more.count() === 1, '(c) "Oldingi xabarlarni ko\'rsatish" tugmasi bor', await more.textContent().catch(() => ''));
    const lastText = await page.locator('.line.user').last().textContent();
    check(/100-savol/.test(lastText), '(c) eng oxirgi xabar ko\'rinadi', JSON.stringify(lastText.slice(0, 30)));
    const scrolledBottom = await page.evaluate(() => { const m = document.getElementById('messages'); return m.scrollHeight - m.scrollTop - m.clientHeight < 100; });
    check(scrolledBottom, '(c) tarixdan keyin pastga tushdi');
    await page.screenshot({ path: `${SHOTS}/4-telefon-tarix-500.png` });
    const n0 = await page.evaluate(() => document.getElementById('messages').childElementCount);
    await more.click();
    await sleep(300);
    const n1 = await page.evaluate(() => document.getElementById('messages').childElementCount);
    check(n1 > n0, '(c) tugma oldingi xabarlarni qo\'shdi', `${n0} -> ${n1}`);
    check(errors.length === 0, '(c) JS xatolari yo\'q', errors.join('; '));
  } finally {
    await ctx.close();
    srv.child.kill('SIGTERM');
    await sleep(500);
    fs.rmSync(srv.dir, { recursive: true, force: true });
    console.log("  cleanup: vaqtinchalik server to'xtatildi va o'chirildi");
  }
}

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    await historyRenderTest(browser);
    await streamingTests(browser);
  } finally {
    await browser.close();
  }
  console.log(`  screenshotlar: ${SHOTS}`);
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
