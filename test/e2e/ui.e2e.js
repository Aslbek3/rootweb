// UI (Playwright, telefon o'lchami): ✓/✓✓, nusxa tugmasi, offline 🕓, F5 tiklanishi.
//
// /tmp'dagi VAQTINCHALIK serverda, SOXTA Claude SDK bilan (tempServer.js) —
// haqiqiy hisob, jonli credentials va ishlab turgan saytga tegmaydi.
// Ishga tushirish (VPS'da):  npm run test:e2e
//   PLAYWRIGHT_CORE — playwright-core papkasi (rootweb dependency emas),
//                     masalan /root/.npm/_npx/<hash>/node_modules/playwright-core
const fs = require('fs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

let SITE = '';
let PASSWORD = '';
let TEST_DIR = '';
const SHOTS = '/tmp/rootweb-ui-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra || ''); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startTempServer({ port: 3292, name: 'ui', projects: [{ id: 'p-ui', label: 'ui-test' }] });
  SITE = srv.base;
  PASSWORD = srv.pw;
  TEST_DIR = srv.paths['p-ui'];

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE });
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  };
  try {
    let page = await ctx.newPage();
    watch(page);
    await page.goto(`${SITE}/login.html`);
    await page.fill('#password', PASSWORD);
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(`${SITE}/`, { timeout: 15000 });
    // XAVFSIZLIK: test xabarlari faqat test loyihasiga ketsin.
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, TEST_DIR, { timeout: 15000 });
    check(true, 'login + test loyihasi ochildi');

    const lineByText = (t) => page.locator('.line.user', { hasText: t });
    const statusOf = async (t) => lineByText(t).first().getAttribute('data-status');

    // ---- 1) oddiy yuborish: 🕓 → ✓ → ✓✓
    const T1 = "UI sinov 1: faqat 'ok' deb yoz, tool ishlatma.";
    await page.fill('#input', T1);
    await page.click('#sendBtn');
    await page.waitForFunction((t) => [...document.querySelectorAll('.line.user')].some((l) => l.textContent.includes(t) && ['acked', 'delivered'].includes(l.dataset.status)), T1, { timeout: 5000 })
      .then(() => check(true, '1) ✓ 5s ichida chiqdi'), () => check(false, '1) ✓ 5s ichida chiqdi'));
    await page.waitForFunction((t) => [...document.querySelectorAll('.line.user')].some((l) => l.textContent.includes(t) && l.dataset.status === 'delivered'), T1, { timeout: 15000 })
      .then(() => check(true, '1) ✓✓ (Claude oldi) chiqdi'), () => check(false, '1) ✓✓ chiqdi'));
    // faollik ko'rsatkichi — yuborilgan zahoti (Claude hali javob bermagan)
    const act = await page.locator('.typing .activity').textContent({ timeout: 3000 }).catch(() => '');
    check(/oxirgi faollik: .* oldin/.test(act), 'faollik ko\'rsatkichi', JSON.stringify(act));
    await page.screenshot({ path: `${SHOTS}/1-yuborildi.png` });
    await page.waitForSelector('.line.assistant', { timeout: 120000 });
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 120000 }).catch(() => {});
    check((await lineByText(T1).count()) === 1, '1) pufakcha bitta (dublikat yo\'q)');

    // nusxa tugmalari (mobilda doim ko'rinadi)
    const userCopy = lineByText(T1).first().locator('.msg-meta .copy-btn');
    // Assistant xabarida endi har bo'lak ostida emas, navbat oxirida bitta "Javobni nusxalash".
    await page.waitForSelector('.turn-copy', { timeout: 15000 });
    const asstCopy = page.locator('.turn-copy').last();
    check(await page.locator('.line.assistant .msg-meta .copy-btn').count() === 0, 'assistant bo\'lagi ostida alohida nusxa tugmasi yo\'q');
    check(await userCopy.isVisible() && Number(await userCopy.evaluate((e) => getComputedStyle(e).opacity)) > 0, 'nusxa tugmasi user xabarida ko\'rinadi (mobil)');
    check(await asstCopy.isVisible() && Number(await asstCopy.evaluate((e) => getComputedStyle(e).opacity)) > 0, 'nusxa tugmasi assistant xabarida ko\'rinadi (mobil)');
    await userCopy.click();
    await sleep(300);
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => 'ERR ' + e.message);
    check(clip === T1, 'user nusxasi xom matnni oldi', JSON.stringify(clip.slice(0, 60)));
    await page.screenshot({ path: `${SHOTS}/2-javob-va-nusxa.png` });

    // ---- 2) offline: 🕓, keyin online — yetib boradi
    const T2 = "UI sinov 2 (offline): faqat 'ok2' deb yoz.";
    await ctx.setOffline(true);
    await sleep(1500);
    await page.fill('#input', T2);
    await page.click('#sendBtn');
    await sleep(600);
    const st2 = await statusOf(T2);
    const ob2 = await page.evaluate(() => localStorage.getItem('rootwebOutbox') || '');
    check(st2 === 'sending', '2) offline paytda 🕓', `status=${st2}`);
    check(ob2.includes('UI sinov 2'), '2) xabar localStorage outbox\'da');
    await sleep(6000);
    await page.screenshot({ path: `${SHOTS}/3-offline-kutmoqda.png` });
    await ctx.setOffline(false);
    await page.waitForFunction((t) => [...document.querySelectorAll('.line.user')].some((l) => l.textContent.includes(t) && ['acked', 'delivered'].includes(l.dataset.status)), T2, { timeout: 30000 })
      .then(() => check(true, '2) online bo\'lgach ✓ (yetib bordi)'), async () => check(false, '2) online bo\'lgach ✓', `status=${await statusOf(T2)}`));
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 120000 }).catch(() => {});
    check((await lineByText(T2).count()) === 1, '2) pufakcha bitta');
    check(!(await page.evaluate(() => localStorage.getItem('rootwebOutbox'))), '2) outbox tozalandi');
    await page.screenshot({ path: `${SHOTS}/4-offline-yetib-bordi.png` });

    // ---- 3) "F5": offline yozib tabni yopamiz, keyin yangi tab ochamiz
    const T3 = "UI sinov 3 (F5): faqat 'ok3' deb yoz.";
    await ctx.setOffline(true);
    await sleep(1500);
    await page.fill('#input', T3);
    await page.click('#sendBtn');
    await sleep(500);
    check((await page.evaluate(() => localStorage.getItem('rootwebOutbox') || '')).includes('UI sinov 3'), '3) outbox\'da saqlandi');
    await page.close();
    await ctx.setOffline(false);
    page = await ctx.newPage();
    watch(page);
    await page.goto(`${SITE}/`);
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, TEST_DIR, { timeout: 15000 });
    await page.waitForFunction((t) => [...document.querySelectorAll('.line.user')].some((l) => l.textContent.includes(t) && ['acked', 'delivered'].includes(l.dataset.status)), T3, { timeout: 20000 })
      .then(() => check(true, '3) qayta ochilgach avtomatik yuborildi (✓)'), () => check(false, '3) qayta ochilgach avtomatik yuborildi'));
    await sleep(1500);
    check((await page.locator('.line.user', { hasText: T3 }).count()) === 1, '3) pufakcha bitta');
    await page.screenshot({ path: `${SHOTS}/5-f5-tiklandi.png` });
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 120000 }).catch(() => {});
    await page.screenshot({ path: `${SHOTS}/6-yakun.png`, fullPage: false });

    // ---- kompyuter: nusxa tugmasi hover'da
    const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await ctx.storageState() });
    const dp = await dctx.newPage();
    watch(dp);
    await dp.goto(`${SITE}/`);
    await dp.waitForSelector('.line.user .msg-meta .copy-btn', { timeout: 15000 });
    const btn = dp.locator('.line.user .msg-meta .copy-btn').last();
    const before = Number(await btn.evaluate((e) => getComputedStyle(e).opacity));
    await dp.locator('.line.user').last().hover();
    await sleep(300);
    const after = Number(await btn.evaluate((e) => getComputedStyle(e).opacity));
    check(before === 0 && after === 1, 'kompyuterda nusxa tugmasi hover\'da chiqadi', `opacity ${before} -> ${after}`);
    await dp.screenshot({ path: `${SHOTS}/7-desktop-hover.png` });
    await dctx.close();
  } finally {
    await browser.close();
    await srv.stop();
    console.log("cleanup: vaqtinchalik server to'xtatildi va o'chirildi");
  }
  console.log('JS xatolari:', errors.length ? errors : 'yo\'q');
  console.log(fails ? `\n${fails} ta FAIL` : '\nHAMMASI O\'TDI');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
