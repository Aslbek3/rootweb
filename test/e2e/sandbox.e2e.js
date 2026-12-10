// Sandbox (claudeuz) sozlamalari sinovi — INSTANCE_MODE=sandbox:
//   1) PROXIES: bir nechta ichki ilovaga proksi (login'siz — ilova o'zi
//      autentifikatsiya qiladi), redirect/cookie yo'llari prefiksga moslanadi;
//   2) STATIC_MOUNTS: login ortidagi statik papka;
//   3) /api/config: sandbox, isRoot=false; favqulodda amallar 403;
//   4) PM2: faqat o'z PM2_HOME'i (bu yerda bo'sh vaqtinchalik papka —
//      boshqa daemonlarga tegmaydi);
//   5) "avto" rejimda Bash: sandbox'da allowlist'da yo'q oddiy buyruq
//      so'ralmaydi, xavflisi so'raladi; root'da o'sha oddiy buyruq so'raladi.
//
// /tmp'dagi vaqtinchalik serverlar (3301 sandbox, 3304 root) + SOXTA SDK.
// Ishga tushirish (VPS'da):  npm run test:e2e
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Ichki ilova o'rnida: so'rovni JSON qilib qaytaradi.
function echoServer(port, tag) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/go-login') { res.writeHead(302, { location: '/login.html' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': `s_${tag}=1; Path=/; HttpOnly` });
      res.end(JSON.stringify({ tag, method: req.method, url: req.url, body, host: req.headers.host }));
    });
  });
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}

async function req(base, p, opts = {}) {
  const r = await fetch(base + p, { redirect: 'manual', ...opts });
  const text = await r.text();
  return { status: r.status, headers: r.headers, text };
}

async function loginCookie(base, pw) {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ password: pw }) });
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

async function bashCase(browser, srv, tag, cmd, expectCard) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${srv.base}/login.html`);
    await page.fill('#password', srv.pw);
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-sb'], { timeout: 15000 });
    if ((await page.locator('#modeBtn').getAttribute('data-mode')) !== 'acceptEdits') {
      await page.click('#modeBtn');
      await page.locator('.pill-menu-item[data-value="acceptEdits"]').click();
      await page.waitForFunction(() => document.getElementById('modeBtn').dataset.mode === 'acceptEdits', null, { timeout: 5000 });
    }
    const before = await page.locator('.turn-copy').count();
    await page.fill('#input', `Sinov TOOL:Bash:${cmd}`);
    await page.click('#sendBtn');
    const card = await page.waitForSelector('.permission-card', { timeout: 5000 }).then(() => true, () => false);
    check(card === expectCard, `${tag}: avto rejimda "${cmd}" ${expectCard ? 'so\'raladi' : 'so\'ralmaydi'}`);
    if (card) await page.locator('.permission-actions .deny').first().click();
    await page.waitForFunction((n) => document.querySelectorAll('.turn-copy').length > n, before, { timeout: 20000 }).catch(() => {});
  } finally { await ctx.close(); }
}

async function main() {
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootweb-e2e-static-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>kassir</title><p>KASSIR-POS-OK</p>');
  const pm2Home = fs.mkdtempSync(path.join(os.tmpdir(), 'rootweb-e2e-pm2home-'));
  const e1 = await echoServer(3302, 'savdo');
  const e2 = await echoServer(3303, 'kassa');
  const browser = await chromium.launch({ headless: true });
  let srv;
  try {
    srv = await startTempServer({
      port: 3301,
      name: 'sandbox',
      projects: [{ id: 'p-sb', label: 'sb' }],
      env: { INSTANCE_MODE: 'sandbox', PROXIES: '/savdo:3302,/kassa:3303', STATIC_MOUNTS: `/kassir-pos:${staticDir}`, PM2_HOME: pm2Home },
    });
    const b = srv.base;

    // --- proksilar (login'siz) ---
    let r = await req(b, '/savdo');
    check(r.status === 301 && r.headers.get('location') === '/savdo/', '/savdo -> /savdo/ (301)', `${r.status} ${r.headers.get('location')}`);
    r = await req(b, '/savdo/api/x?y=1');
    let j = JSON.parse(r.text);
    check(r.status === 200 && j.tag === 'savdo' && j.url === '/api/x?y=1', '/savdo/* -> 3302 (login talab qilinmaydi)', r.text);
    check(/Path=\/savdo/.test(r.headers.get('set-cookie') || ''), 'cookie yo\'li /savdo ga moslandi', r.headers.get('set-cookie'));
    r = await req(b, '/kassa/');
    j = JSON.parse(r.text);
    check(j.tag === 'kassa' && j.url === '/', '/kassa/ -> 3303 (ikkinchi proksi)', r.text);
    r = await req(b, '/kassa/go-login');
    check(r.status === 302 && r.headers.get('location') === '/kassa/login.html', 'ichki redirect prefiks bilan', r.headers.get('location'));
    r = await req(b, '/savdo/form', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    check(JSON.parse(r.text).body === '{"a":1}', 'POST tanasi ichki ilovaga yetib boradi');

    // --- statik papka (login ortida) ---
    r = await req(b, '/kassir-pos/');
    check(r.status === 302 && /login\.html/.test(r.headers.get('location') || ''), '/kassir-pos login\'siz -> login sahifasi', r.status);
    const cookie = await loginCookie(b, srv.pw);
    r = await req(b, '/kassir-pos/', { headers: { cookie } });
    check(r.status === 200 && r.text.includes('KASSIR-POS-OK'), '/kassir-pos login bilan ochiladi');

    // --- instansiya rejimi ---
    r = await req(b, '/api/config', { headers: { cookie } });
    j = JSON.parse(r.text);
    check(j.instanceMode === 'sandbox' && j.isRoot === false, '/api/config: sandbox', r.text);
    check(typeof j.homeDir === 'string' && j.homeDir.startsWith('/') && j.homeDir === require('os').homedir(), '/api/config: homeDir = server foydalanuvchisining uy papkasi ("Uy" tugmasi uchun)', j.homeDir);
    r = await req(b, '/api/emergency/banned', { headers: { cookie } });
    check(r.status === 403, 'favqulodda amallar sandbox\'da 403', r.status);

    // --- PM2: faqat o'z muhiti (bo'sh) ---
    r = await req(b, '/api/pm2/list', { headers: { cookie } });
    j = JSON.parse(r.text);
    const items = Array.isArray(j) ? j : (j.processes || j.list || []);
    check(r.status === 200 && items.length === 0, 'PM2: faqat o\'z PM2_HOME\'i (bo\'sh — boshqa daemonlar ko\'rinmaydi)', r.text.slice(0, 200));
    check(!/runuser/.test(srv.log()), 'sandbox\'da runuser chaqirilmadi');

    // --- Bash siyosati ---
    await bashCase(browser, srv, 'sandbox', 'make build', false);
    await bashCase(browser, srv, 'sandbox', 'sudo ls', true);
  } finally {
    if (srv) await srv.stop();
  }
  // root rejimi — o'sha buyruq so'raladi (xatti-harakat o'zgarmagan)
  let root;
  try {
    root = await startTempServer({ port: 3304, name: 'sandbox-root', projects: [{ id: 'p-sb', label: 'sb' }], env: { PROXIES: '' } });
    const r = await req(root.base, '/savdo/');
    check(r.status === 302 || r.status === 404, 'root (standart): /savdo proksisi yo\'q', r.status);
    await bashCase(browser, root, 'root', 'make build', true);
  } finally {
    if (root) await root.stop();
    await browser.close();
    e1.close(); e2.close();
    fs.rmSync(staticDir, { recursive: true, force: true });
    fs.rmSync(pm2Home, { recursive: true, force: true });
    console.log("  cleanup: vaqtinchalik serverlar to'xtatildi va o'chirildi");
  }
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
