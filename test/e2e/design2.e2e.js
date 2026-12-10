// Dizayn-2 sinovlari:
//   1) markdown jadval <table> bo'lib chiqadi (sarlavha qatori, tekislash,
//      telefonda gorizontal scroll konteyner);
//   2) ```js kod blokida highlight.js klasslari (hljs-*), nusxa tugmasi qoladi;
//   3) navbat oxirida BITTA "Javobni nusxalash" (barcha assistant matni),
//      har bo'lak ostida alohida tugma yo'q; tarix qayta yuklanganda ham;
//   4) "+ Loyiha" dialogi (ui-core), ixcham qatorlar, o'chirish hover'da /
//      telefonda ⋯;
//   5) tool kartochkasi (telefon): tugmalar kartochka bosilganda ochiladi;
//   6) composer: "Ruxsat: …" va Enter tugmalari tushuntirishli menyu bilan;
//   7) topbar'da limit belgisi (soxta usage bilan): rang va yashirish.
//
// /tmp'dagi vaqtinchalik server (port 3296) + SOXTA SDK — haqiqiy hisob,
// jonli credentials va ishlab turgan saytga tegmaydi. /api/accounts/usage
// brauzerda ushlanib soxta javob beradi.
// Ishga tushirish (VPS'da):  npm run test:e2e
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

const SHOTS = process.env.SHOTS_DIR || '/tmp/rootweb-dizayn2-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, srv) {
  await page.goto(`${srv.base}/login.html`);
  await page.fill('#password', srv.pw);
  await page.click('#loginForm button[type=submit]');
  await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
}

const usageBody = (weekly) => ({
  active: 'A',
  slots: { A: { slot: 'A', tokenStatus: 'ok', fiveHour: null, weekly }, B: { slot: 'B', tokenStatus: 'ok', fiveHour: null, weekly: null } },
  checkedAt: Date.now(),
  serverNow: Date.now(),
});

async function limitBadgeCase(browser, srv, weekly, expect) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.route('**/api/accounts/usage', (route) => route.fulfill({ json: usageBody(weekly) }));
  await login(page, srv);
  if (expect === null) {
    await sleep(1200);
    check(!(await page.locator('#limitBadge').isVisible()), 'limit belgisi: ma\'lumot yo\'q -> ko\'rsatilmaydi');
  } else {
    await page.waitForSelector('#limitBadge:not(.hidden)', { timeout: 10000 });
    const txt = (await page.locator('#limitBadge').textContent()).trim();
    const cls = await page.locator('#limitBadge').getAttribute('class');
    check(txt === expect.text, `limit belgisi matni "${expect.text}"`, JSON.stringify(txt));
    check(cls.includes(expect.cls), `limit belgisi rangi (${expect.cls})`, cls);
    check((await page.locator('#limitBadge').getAttribute('href')) === '/accounts.html', 'limit belgisi accounts.html ga olib boradi');
  }
  await ctx.close();
}

async function chatTests(browser, srv, mobile) {
  const tag = mobile ? '390' : '1440';
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: srv.base });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/accounts/usage', (route) => route.fulfill({ json: usageBody({ percent: 33 }) }));
  try {
    await login(page, srv);
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-d2'], { timeout: 15000 });

    // --- limit belgisi ---
    await page.waitForSelector('#limitBadge:not(.hidden)', { timeout: 10000 });
    check((await page.locator('#limitBadge').textContent()).trim() === 'A · 33%', `${tag}: topbar'da "A · 33%"`);

    // --- composer tugmalari ---
    const modeTxt = (await page.locator('#modeBtn').textContent()).trim();
    check(["Ruxsat: so'raydi", 'Ruxsat: avto', 'Reja'].includes(modeTxt), `${tag}: ruxsat tugmasi tushunarli nomli`, JSON.stringify(modeTxt));
    check(/Ruxsat rejimi/.test(await page.locator('#modeBtn').getAttribute('title')), `${tag}: ruxsat tugmasida title izohi`);
    await page.click('#modeBtn');
    await page.waitForSelector('.pill-menu .pill-menu-item', { timeout: 3000 });
    check(await page.locator('.pill-menu .pill-menu-item').count() === 3, `${tag}: ruxsat menyusida 3 ta variant`);
    check(await page.locator('.pill-menu .pill-menu-desc').count() === 3, `${tag}: har variantda qisqa tushuntirish`);
    await page.screenshot({ path: `${SHOTS}/${tag}-ruxsat-menyu.png` });
    await page.locator('.pill-menu-item[data-value="plan"]').click();
    await page.waitForFunction(() => document.getElementById('modeBtn').textContent.trim() === 'Reja', null, { timeout: 5000 })
      .then(() => check(true, `${tag}: "Reja" tanlandi`), () => check(false, `${tag}: "Reja" tanlandi`));
    await page.click('#modeBtn');
    await page.locator('.pill-menu-item[data-value="acceptEdits"]').click();
    await page.waitForFunction(() => document.getElementById('modeBtn').textContent.trim() === 'Ruxsat: avto', null, { timeout: 5000 })
      .then(() => check(true, `${tag}: "Ruxsat: avto" tanlandi`), () => check(false, `${tag}: "Ruxsat: avto" tanlandi`));
    if (mobile) {
      // Sensorli qurilmada Enter tugmasi yashirin (pointer: coarse) — layout.e2e.js ham tekshiradi.
      check(!(await page.locator('#enterModeBtn').isVisible()), `${tag}: sensorli qurilmada Enter tugmasi yashirin`);
    } else {
      check(/Enter — yuborish/.test(await page.locator('#enterModeBtn').getAttribute('title')), `${tag}: Enter tugmasida title "Enter — yuborish"`);
      await page.click('#enterModeBtn');
      await page.waitForSelector('.pill-menu .pill-menu-item', { timeout: 3000 });
      const enterItems = await page.locator('.pill-menu .pill-menu-title').allTextContents();
      check(enterItems.join('|') === 'Enter — yuborish|Ctrl+Enter — yuborish', `${tag}: Enter menyusi izohlari`, enterItems.join('|'));
      await page.locator('.pill-menu-item[data-value="ctrl"]').click();
      check(/Ctrl\+Enter — yuborish/.test(await page.locator('#enterModeBtn').getAttribute('title')), `${tag}: Ctrl+Enter tanlangach title o'zgardi`);
      await page.click('#enterModeBtn');
      await page.locator('.pill-menu-item[data-value="enter"]').click();
    }

    // --- boy javob: matn -> tool -> jadval + kod ---
    await page.fill('#input', 'Boy javob sinovi RICH');
    await page.click('#sendBtn');
    await page.waitForSelector('.turn-copy', { timeout: 30000 });
    check(await page.locator('.line.assistant').count() === 2, `${tag}: bitta navbatda 2 ta assistant matni`);
    check(await page.locator('.turn-copy').count() === 1, `${tag}: navbat oxirida BITTA nusxa tugmasi`);
    check(await page.locator('.line.assistant .msg-meta .copy-btn').count() === 0, `${tag}: assistant bo'laklari ostida tugma yo'q`);
    check(await page.locator('.line.user .msg-meta .copy-btn').count() >= 1, `${tag}: user xabarida nusxa tugmasi o'zgarishsiz`);

    const table = page.locator('.line.assistant table');
    check(await table.count() === 1, `${tag}: jadval <table> bo'lib chizildi`);
    check(await page.locator('.line.assistant thead th').count() === 3, `${tag}: jadval sarlavha qatori (3 ustun)`);
    check(await page.locator('.line.assistant tbody tr').count() === 2, `${tag}: jadval 2 ta qator`);
    check(await page.locator('.line.assistant td.al-r').count() === 2, `${tag}: o'ngga tekislangan ustun (---:)`);
    const ovx = await page.locator('.table-wrap').evaluate((e) => getComputedStyle(e).overflowX);
    check(ovx === 'auto', `${tag}: jadval konteyneri gorizontal scroll`, ovx);
    check(!/\|---/.test(await page.locator('.line.assistant').last().textContent()), `${tag}: xom "|---|" matni qolmadi`);

    check(await page.locator('.line.assistant pre code.hljs').count() === 1, `${tag}: kod blokida hljs`);
    check(await page.locator('.line.assistant pre code .hljs-keyword').count() >= 1, `${tag}: hljs-keyword klassi bor`);
    check(await page.locator('.line.assistant pre .copy-btn').count() === 1, `${tag}: kod blokidagi nusxa tugmasi qoldi`);
    await page.locator('.line.assistant pre .copy-btn').click({ force: true });
    await sleep(250);
    check((await page.evaluate(() => navigator.clipboard.readText())).includes('const a = 1;'), `${tag}: kod bloki nusxasi toza matn`);

    await page.locator('.turn-copy').click();
    await sleep(250);
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    check(clip.includes('Avval jadval va kodni tayyorlayman.') && clip.includes('| olma | 1200 | 3 |') && clip.includes('const a = 1;'),
      `${tag}: "Javobni nusxalash" butun navbat matnini birlashtirdi`, `${clip.length} belgi`);

    // --- tool kartochkasi ---
    const card = page.locator('.tool-card').first();
    check(await card.count() === 1, `${tag}: tool kartochkasi bor`);
    const toggle = card.locator('.tool-toggle').first();
    if (mobile) {
      check(!(await toggle.isVisible()), '390: tool tugmalari yopiq kartochkada ko\'rinmaydi');
      const headW = (await card.locator('.tool-head').boundingBox()).width;
      const sumW = (await card.locator('.tool-summary').boundingBox()).width;
      check(sumW >= headW * 0.6, '390: sarlavha (summary) butun kenglikka yaqin', `${Math.round(sumW)} / ${Math.round(headW)}`);
      await card.locator('.tool-head').click();
      check(await toggle.isVisible(), '390: kartochka bosilganda tugmalar ochildi');
      await page.screenshot({ path: `${SHOTS}/390-tool-ochiq.png` });
    } else {
      check(await toggle.isVisible(), '1440: tool tugmalari sarlavha qatorida ko\'rinadi (o\'zgarishsiz)');
    }

    await page.screenshot({ path: `${SHOTS}/${tag}-boy-javob.png` });

    // --- sahifani qayta yuklash: tarixdan ham xuddi shunday ---
    await page.reload();
    await page.waitForSelector('.turn-copy', { timeout: 15000 });
    check(await page.locator('.line.assistant table').count() === 1, `${tag}: tarixdan ham jadval`);
    await page.waitForSelector('.line.assistant pre code.hljs', { timeout: 10000 })
      .then(() => check(true, `${tag}: tarixdan ham kod ranglari`), () => check(false, `${tag}: tarixdan ham kod ranglari`));
    check(await page.locator('.turn-copy').count() === 1, `${tag}: tarixdan ham bitta nusxa tugmasi`);

    // --- loyihalar paneli ---
    if (!mobile) {
      check(await page.locator('#addProjectBtn').isVisible(), '1440: "+ Loyiha" tugmasi ko\'rinadi');
      check(await page.locator('#addProjectForm, #newProjectToggle, #newProjectMetaToggle, #newProjectPath').count() === 0, '1440: eski yo\'l maydoni va dashed tugmalar yo\'q');
      check(await page.locator('#projectList .project-path').count() === 0, '1440: qatorda to\'liq yo\'l ko\'rsatilmaydi');
      const row = page.locator('#projectList .project-row').first();
      check((await row.getAttribute('title')) === srv.paths['p-d2'], '1440: to\'liq yo\'l qator title\'ida');
      const del = row.locator('.project-del');
      const before = Number(await del.evaluate((e) => getComputedStyle(e).opacity));
      await row.hover();
      await sleep(250);
      const after = Number(await del.evaluate((e) => getComputedStyle(e).opacity));
      check(before === 0 && after === 1, '1440: o\'chirish tugmasi hover\'da chiqadi', `${before} -> ${after}`);
      check(!(await row.locator('.project-more').isVisible()), '1440: kompyuterda ⋯ tugmasi yashirin');

      await page.click('#addProjectBtn');
      await page.waitForSelector('.dialog-sheet', { timeout: 3000 });
      check(await page.locator('.dialog-sheet input[name=path]').isVisible(), '1440: dialogda papka yo\'li maydoni');
      check(!(await page.locator('.dialog-sheet input[name=name]').isVisible()), '1440: "yangi papka" maydoni yashirin (tur: mavjud)');
      await page.screenshot({ path: `${SHOTS}/1440-loyiha-dialog.png` });
      await page.click('.dialog-ok');
      await sleep(300);
      check(await page.locator('.dialog-sheet').count() === 1, '1440: majburiy maydon bo\'sh — dialog yopilmadi');
      await page.fill('.dialog-sheet input[name=path]', srv.paths['p-extra']);
      await page.click('.dialog-ok');
      await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-extra'], { timeout: 15000 })
        .then(() => check(true, '1440: dialog orqali loyiha qo\'shildi va ochildi'), () => check(false, '1440: dialog orqali loyiha qo\'shildi va ochildi'));
      check(await page.locator('#projectList .project-row').count() === 2, '1440: ro\'yxatda 2 ta loyiha');

      // "yangi papka yaratish" rejimi
      await page.click('#addProjectBtn');
      await page.waitForSelector('.dialog-sheet');
      await page.selectOption('.dialog-sheet select[name=mode]', 'new');
      check(await page.locator('.dialog-sheet input[name=name]').isVisible() && !(await page.locator('.dialog-sheet input[name=path]').isVisible()), '1440: "yangi papka" rejimida maydonlar almashdi');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.dialog-sheet'), null, { timeout: 3000 }).catch(() => {});
      check(await page.locator('.dialog-sheet').count() === 0, '1440: Escape dialogni yopdi');
    } else {
      await page.click('#filesBtn');
      await page.waitForSelector('#addProjectBtn', { state: 'visible', timeout: 5000 });
      check(await page.locator('#projectList .project-row').count() >= 1, '390: loyihalar ro\'yxati');
      check(await page.locator('#projectList .project-more').first().isVisible(), '390: telefonda ⋯ tugmasi ko\'rinadi');
      check(!(await page.locator('#projectList .project-del').first().isVisible()), '390: telefonda hover-o\'chirish yashirin');
      await page.locator('#projectList .project-more').first().click();
      await page.waitForSelector('.dialog-sheet', { timeout: 3000 });
      check(/o'chirish/i.test(await page.locator('.dialog-title').textContent()), '390: ⋯ o\'chirish tasdig\'ini ochdi');
      await page.click('.dialog-cancel');
      await page.waitForFunction(() => !document.querySelector('.dialog-sheet'), null, { timeout: 3000 }).catch(() => {});
      await page.screenshot({ path: `${SHOTS}/390-loyihalar.png` });
    }
    check(errors.length === 0, `${tag}: JS xatolari yo'q`, errors.join(' | '));
  } finally {
    await ctx.close();
  }
}

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  // Har ko'rinish uchun yangi vaqtinchalik server: tarix bo'sh boshlansin.
  const start = async () => {
    const srv = await startTempServer({
      port: 3296,
      name: 'design2',
      projects: [{ id: 'p-d2', label: 'dizayn' }],
      seed: ({ dir }) => { fs.mkdirSync(path.join(dir, 'ws-extra')); },
    });
    srv.paths['p-extra'] = path.join(srv.dir, 'ws-extra');
    return srv;
  };
  const browser = await chromium.launch({ headless: true });
  try {
    let srv = await start();
    try {
      await limitBadgeCase(browser, srv, { percent: 33 }, { text: 'A · 33%', cls: 'lvl-ok' });
      await limitBadgeCase(browser, srv, { percent: 75 }, { text: 'A · 75%', cls: 'lvl-warn' });
      await limitBadgeCase(browser, srv, { percent: 95 }, { text: 'A · 95%', cls: 'lvl-crit' });
      await limitBadgeCase(browser, srv, null, null);
      await chatTests(browser, srv, false);
    } finally { await srv.stop(); }
    srv = await start();
    try { await chatTests(browser, srv, true); } finally { await srv.stop(); }
  } finally {
    await browser.close();
    console.log("  cleanup: vaqtinchalik serverlar to'xtatildi va o'chirildi");
  }
  console.log(`  screenshotlar: ${SHOTS}`);
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
