// Joylashuv sinovlari:
//   1) keng ekranda (1440px) composer kengligi chat ustuni (~800px, markazda)
//      bilan bir xil — BARCHA mavzularda (claude, black, light, havo);
//   2) sensorli qurilmada (390px, hasTouch => pointer: coarse) "Enter" tugmasi
//      ko'rinmaydi; kompyuterda (sichqoncha) ko'rinadi.
//
// /tmp'dagi vaqtinchalik server (port 3300) + SOXTA SDK — jonli credentials
// va ishlab turgan saytga tegmaydi.
// Ishga tushirish (VPS'da):  npm run test:e2e
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

async function login(page, srv) {
  await page.goto(`${srv.base}/login.html`);
  await page.fill('#password', srv.pw);
  await page.click('#loginForm button[type=submit]');
  await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
  await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-lay'], { timeout: 15000 });
}

async function wideCase(browser, srv, theme) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('rootwebTheme', t); } catch (e) { /* */ } }, theme);
  const page = await ctx.newPage();
  try {
    await login(page, srv);
    const applied = await page.evaluate(() => document.documentElement.getAttribute('data-theme') || 'claude');
    check(applied === theme, `1440 [${theme}]: mavzu qo'llandi`, applied);
    const m = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
        const pl = parseFloat(s.paddingLeft); const pr = parseFloat(s.paddingRight);
        return { left: r.left + pl, width: r.width - pl - pr, outer: r.width }; };
      const msgs = box(document.getElementById('messages'));
      const wrap = box(document.querySelector('.composer-wrap'));
      const cr = document.getElementById('composer').getBoundingClientRect();
      const shell = document.querySelector('.app-shell').getBoundingClientRect();
      return { msgs, wrap, comp: { left: cr.left, width: cr.width }, shell: { left: shell.left, width: shell.width } };
    });
    check(near(m.comp.width, 800), `1440 [${theme}]: composer kengligi ~800px`, m.comp.width.toFixed(1));
    check(near(m.comp.width, m.msgs.width), `1440 [${theme}]: composer va xabarlar ustuni kengligi teng`, `${m.comp.width.toFixed(1)} / ${m.msgs.width.toFixed(1)}`);
    check(near(m.comp.left, m.msgs.left), `1440 [${theme}]: composer ustun bilan bir chiziqda`, `${m.comp.left.toFixed(1)} / ${m.msgs.left.toFixed(1)}`);
    const l = m.comp.left - m.shell.left; const r = m.shell.left + m.shell.width - (m.comp.left + m.comp.width);
    check(near(l, r), `1440 [${theme}]: composer markazda`, `${l.toFixed(1)} / ${r.toFixed(1)}`);
    const enterVisible = await page.locator('#enterModeBtn').isVisible();
    check(enterVisible, `1440 [${theme}]: sichqonchali qurilmada Enter tugmasi ko'rinadi`);
  } finally { await ctx.close(); }
}

async function touchCase(browser, srv, theme) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.addInitScript((t) => { try { localStorage.setItem('rootwebTheme', t); } catch (e) { /* */ } }, theme);
  const page = await ctx.newPage();
  try {
    await login(page, srv);
    check(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), `390 [${theme}]: pointer: coarse`);
    check(!(await page.locator('#enterModeBtn').isVisible()), `390 [${theme}]: Enter tugmasi ko'rinmaydi`);
    check(await page.locator('#modeBtn').isVisible(), `390 [${theme}]: ruxsat tugmasi ko'rinadi`);
    const cw = await page.evaluate(() => document.getElementById('composer').getBoundingClientRect().width);
    check(cw > 300 && cw <= 390, `390 [${theme}]: composer ekranga sig'adi`, cw.toFixed(1));
  } finally { await ctx.close(); }
}

async function main() {
  const srv = await startTempServer({ port: 3300, name: 'layout', projects: [{ id: 'p-lay', label: 'layout' }] });
  const browser = await chromium.launch({ headless: true });
  try {
    for (const t of ['claude', 'black', 'light', 'havo']) await wideCase(browser, srv, t);
    for (const t of ['claude', 'havo']) await touchCase(browser, srv, t);
  } finally {
    await browser.close();
    await srv.stop();
    console.log("  cleanup: vaqtinchalik server to'xtatildi va o'chirildi");
  }
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
