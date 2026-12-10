// Dizayn-panel sinovlari:
//   1440px — doimiy yon panel ko'rinadi (drawer'ning o'zi), chat ~800px,
//            paneldan loyiha almashadi, faol loyiha ajralib turadi,
//            "band" belgisi panelda chiqadi, fayllar tabi ishlaydi,
//            Skill tool kartochkasida "Skill: <nom>";
//   390px  — yon panel yo'q, drawer fayllar tugmasi bilan ochilib-yopiladi,
//            topbar'da faqat nuqta + loyiha nomi + fayllar + ⋯;
//   "/" menyu — ochiladi, strelka/Enter bilan (kompyuter) va bosib (telefon)
//            tanlanadi, Escape yopadi, Enter xabarni yubormaydi;
//   ⋯ menyu — "Chatni tozalash" tasdiq so'raydi (ui-core dialog), bekor
//            qilinsa tarix qoladi.
//
// /tmp'da ALOHIDA vaqtinchalik server (tempServer.js, port 3298, o'z test
// loyihalari bilan) va SOXTA Claude SDK — production'ning loyiha ro'yxati,
// tarixi, haqiqiy hisob va jonli credentials'ga tegmaydi. Soxta SDK'ga bitta
// qisqa xabar ketadi ("band" belgisini ko'rish uchun).
// Ishga tushirish (VPS'da):  npm run test:e2e
const fs = require('fs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

const SHOTS = process.env.SHOTS_DIR || '/tmp/rootweb-panel-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function betaHistory() {
  return [
    { type: 'user_message', id: 'm-beta-1', text: 'PDF hisobotni tayyorla', imageCount: 0, delivered: true },
    { type: 'assistant', text: 'PDF skill bilan ishlayman.' },
    { type: 'tool_use', id: 'tu-skill-1', name: 'Skill', input: { skill: 'pdf' } },
    { type: 'tool_result', id: 'tu-skill-1', isError: false, output: 'Launching skill: pdf' },
    { type: 'assistant', text: '**Tayyor.** Hisobot `hisobot.pdf` faylida.' },
    { type: 'result', isError: false },
  ];
}

async function login(page, srv) {
  await page.goto(`${srv.base}/login.html`);
  await page.fill('#password', srv.pw);
  await page.click('#loginForm button[type=submit]');
  await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
}

const cwdIs = (page, p) => page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, p, { timeout: 15000 });

async function desktopTests(browser, srv) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await login(page, srv);
    await cwdIs(page, srv.paths['p-alfa']);

    // --- yon panel ---
    const drawer = page.locator('#drawer');
    const box = await drawer.boundingBox();
    check(await drawer.isVisible(), '1440: yon panel ko\'rinadi (drawer ochilmasdan)');
    check(box && box.x === 0 && box.width >= 270 && box.width <= 290, '1440: panel chapda, ~280px', box && `${box.x}, ${box.width}px`);
    check(!(await page.locator('#drawerOverlay').isVisible()), '1440: qoraytiruvchi overlay yo\'q');
    check(!(await page.locator('#filesBtn').isVisible()), '1440: fayllar tugmasi kerak emas (yashirin)');
    const msgBox = await page.locator('#messages').boundingBox();
    check(msgBox.x >= 280, '1440: chat panel o\'ng tomonida', `x=${msgBox.x}`);
    const compBox = await page.locator('#composer').boundingBox();
    check(compBox.width <= 802 && compBox.width >= 700, '1440: matn qatori ~800px', `${Math.round(compBox.width)}px`);
    check(await page.locator('#projectList .project-row').count() === 2, '1440: panelda loyihalar ro\'yxati');
    check(/alfa/.test(await page.locator('#projectList .project-row.active').textContent()), '1440: faol loyiha (alfa) ajralib turadi');

    // --- paneldan loyiha almashish ---
    await page.locator('#projectList .project-row .project-info', { hasText: 'beta' }).click();
    await cwdIs(page, srv.paths['p-beta']);
    check(true, '1440: paneldan loyiha almashdi (beta)');
    check(/beta/.test(await page.locator('#projectList .project-row.active').textContent()), '1440: faol loyiha belgisi betaga o\'tdi');
    check((await page.locator('#cwdLabel').textContent()).trim() === 'beta', '1440: topbar\'da loyiha nomi', await page.locator('#cwdLabel').textContent());
    check(await drawer.isVisible(), '1440: almashgandan keyin panel yopilmadi');
    const skillCard = page.locator('.tool-card .tool-summary', { hasText: 'Skill: pdf' });
    check(await skillCard.count() === 1, '1440: Skill tool kartochkasida "Skill: pdf"', await page.locator('.tool-card .tool-tag').first().textContent().catch(() => ''));

    // --- fayllar tabi panelda ---
    await page.locator('.drawer-tab[data-tab="files"]').click();
    await page.waitForFunction(() => /salom\.txt/.test(document.getElementById('fileTree').textContent), null, { timeout: 10000 }).catch(() => {});
    check(/salom\.txt/.test(await page.locator('#fileTree').textContent()), '1440: fayllar tabi panelda (beta fayllari)');
    await page.screenshot({ path: `${SHOTS}/1-kompyuter-1440-fayllar.png` });
    await page.locator('.drawer-tab[data-tab="projects"]').click();

    // --- "/" menyu: strelka + Enter ---
    await page.locator('#input').click();
    await page.keyboard.type('/');
    await page.waitForSelector('#slashMenu .slash-item', { timeout: 20000 }).catch(() => {});
    const total = await page.locator('#slashMenu .slash-item').count();
    check(total > 5, '1440: "/" yozilganda skill/buyruqlar ro\'yxati chiqdi', `${total} ta`);
    check(await page.locator('#slashMenu .slash-kind').count() === total, '1440: har qatorda tur belgisi (skill/buyruq)');
    await page.keyboard.type('comp');
    const filtered = await page.locator('#slashMenu .slash-item .slash-name').allTextContents();
    check(filtered.length >= 1 && filtered.every((n) => n.toLowerCase().includes('comp')), '1440: yozish bilan filtrlanadi', filtered.join(' '));
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    const firstName = await page.locator('#slashMenu .slash-item.active .slash-name').textContent();
    await page.keyboard.press('ArrowDown');
    const secondName = await page.locator('#slashMenu .slash-item.active .slash-name').textContent();
    check(firstName !== secondName, '1440: ArrowDown keyingisini belgilaydi', `${firstName} -> ${secondName}`);
    await page.keyboard.press('ArrowUp');
    check(await page.locator('#slashMenu .slash-item.active .slash-name').textContent() === firstName, '1440: ArrowUp qaytaradi');
    await page.keyboard.press('ArrowDown');
    await page.screenshot({ path: `${SHOTS}/2-kompyuter-1440-slash.png` });
    const userBefore = await page.locator('.line.user').count();
    await page.keyboard.press('Enter');
    check(await page.locator('#input').inputValue() === `${secondName} `, '1440: Enter tanladi', JSON.stringify(await page.locator('#input').inputValue()));
    check(!(await page.locator('#slashMenu').isVisible()), '1440: tanlangach menyu yopildi');
    await sleep(300);
    check(await page.locator('.line.user').count() === userBefore, '1440: Enter xabarni YUBORMADI (faqat tanladi)');
    await page.fill('#input', '');
    await page.keyboard.type('/');
    await page.waitForSelector('#slashMenu .slash-item');
    await page.keyboard.press('Escape');
    check(!(await page.locator('#slashMenu').isVisible()) && await page.locator('#input').inputValue() === '/', '1440: Escape menyuni yopadi');
    await page.fill('#input', '');

    // --- "band" belgisi panelda ---
    await page.locator('#projectList .project-row .project-info', { hasText: 'alfa' }).click();
    await cwdIs(page, srv.paths['p-alfa']);
    await page.fill('#input', "Panel sinovi. Hech qanday tool ishlatma, faqat 'ok' deb javob ber.");
    await page.click('#sendBtn');
    const busyShown = await page.waitForSelector('#projectList .project-row.active .row-badge.busy', { timeout: 10000 }).then(() => true).catch(() => false);
    check(busyShown, '1440: "band" belgisi panelda chiqdi');
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 120000 }).catch(() => {});
    const busyGone = await page.waitForFunction(() => !document.querySelector('#projectList .row-badge.busy'), null, { timeout: 15000 }).then(() => true).catch(() => false);
    check(busyGone, '1440: ish tugagach "band" belgisi yo\'qoldi');
    await page.screenshot({ path: `${SHOTS}/3-kompyuter-1440.png` });

    // --- ⋯ menyu va chatni tozalash tasdig'i ---
    await page.click('#menuBtn');
    check(await page.locator('#topMenu').isVisible(), '⋯ menyu ochildi');
    check(await page.locator('#topMenu .top-menu-item').count() === 3, '⋯ menyuda qidiruv, sozlamalar, tozalash');
    const linesBefore = await page.locator('#messages .line').count();
    await page.click('#clearChatBtn');
    const dlg = page.locator('.dialog-overlay .dialog-sheet');
    await dlg.waitFor({ timeout: 5000 });
    check(/Chatni tozalash/.test(await dlg.locator('.dialog-title').textContent()), 'Chatni tozalash tasdiq so\'radi (ui-core dialog)');
    check(!(await page.locator('#topMenu').isVisible()), 'menyu dialogdan oldin yopildi');
    await page.screenshot({ path: `${SHOTS}/4-kompyuter-tozalash-tasdiq.png` });
    await dlg.locator('.dialog-cancel').click();
    await page.waitForSelector('.dialog-overlay', { state: 'detached', timeout: 5000 });
    await sleep(300);
    check(await page.locator('#messages .line').count() === linesBefore && linesBefore > 0, 'Bekor qilinganda tarix o\'chmadi', `${linesBefore} qator`);
    await page.click('#menuBtn');
    await page.click('#clearChatBtn');
    await dlg.waitFor({ timeout: 5000 });
    await dlg.locator('.dialog-ok').click();
    const cleared = await page.waitForFunction(() => !document.querySelector('#messages .line.user'), null, { timeout: 10000 }).then(() => true).catch(() => false);
    check(cleared, 'Tasdiqlanganda chat tozalandi');

    // --- ekran torayganda panel drawer'ga qaytadi ---
    await page.setViewportSize({ width: 390, height: 844 });
    // drawer'ning yopilish animatsiyasi (transform .2s + kechiktirilgan visibility).
    const hid = await page.waitForFunction(() => getComputedStyle(document.getElementById('drawer')).visibility === 'hidden', null, { timeout: 3000 }).then(() => true).catch(() => false);
    const dstate = await page.evaluate(() => { const d = document.getElementById('drawer'); const cs = getComputedStyle(d); return `class=${d.className} vis=${cs.visibility} w=${innerWidth}`; });
    check(hid && !(await drawer.isVisible()), '1440 -> 390: panel yashirindi', dstate);
    check(await page.locator('#filesBtn').isVisible(), '1440 -> 390: fayllar tugmasi qaytdi');
    check(errors.length === 0, '1440: JS xatolari yo\'q', errors.join('; '));
  } finally {
    await ctx.close();
  }
}

async function mobileTests(browser, srv) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await login(page, srv);
    await page.waitForFunction(() => !!document.getElementById('cwdLabel').dataset.cwd, null, { timeout: 15000 });

    const drawer = page.locator('#drawer');
    check(!(await drawer.isVisible()), '390: yon panel yo\'q');
    const visibleTop = [];
    for (const sel of ['#statusDot', '#cwdLabel', '#filesBtn', '#menuBtn', '.tl-name', '#searchBtn', '#settingsBtn', '#clearChatBtn']) {
      if (await page.locator(sel).isVisible()) visibleTop.push(sel);
    }
    check(visibleTop.join(' ') === '#statusDot #cwdLabel #filesBtn #menuBtn', '390: topbar\'da faqat nuqta, loyiha nomi, fayllar, ⋯', visibleTop.join(' '));
    await page.screenshot({ path: `${SHOTS}/5-telefon-390.png` });

    // drawer
    await page.tap('#filesBtn');
    await page.waitForFunction(() => document.getElementById('drawer').classList.contains('open'), null, { timeout: 5000 });
    await sleep(250);
    check(await drawer.isVisible(), '390: fayllar tugmasi drawer\'ni ochdi');
    check(await page.locator('#drawerOverlay').isVisible(), '390: overlay bor');
    await page.screenshot({ path: `${SHOTS}/6-telefon-drawer.png` });
    await page.tap('#drawerCloseBtn');
    await sleep(350);
    check(!(await drawer.isVisible()), '390: yopish tugmasi drawer\'ni yopdi');
    await page.tap('#filesBtn');
    await page.waitForFunction(() => document.getElementById('drawer').classList.contains('open'));
    await sleep(250);
    await page.locator('#projectList .project-row .project-info', { hasText: 'beta' }).tap();
    await cwdIs(page, srv.paths['p-beta']);
    await sleep(350);
    check(!(await drawer.isVisible()), '390: loyiha tanlangach drawer yopildi');
    check((await page.locator('#cwdLabel').textContent()).trim() === 'beta', '390: loyiha almashdi (beta)');

    // ⋯ menyu
    await page.tap('#menuBtn');
    check(await page.locator('#topMenu').isVisible(), '390: ⋯ menyu ochildi');
    await page.screenshot({ path: `${SHOTS}/7-telefon-menyu.png` });
    await page.tap('#searchBtn');
    check(await page.locator('#searchBar').isVisible() && !(await page.locator('#topMenu').isVisible()), '390: menyudan qidiruv ochildi, menyu yopildi');
    await page.tap('#searchClose');
    await sleep(200);

    // "/" menyu — bosib tanlash
    await page.tap('#input');
    await page.keyboard.type('/');
    await page.waitForSelector('#slashMenu .slash-item', { timeout: 20000 }).catch(() => {});
    check(await page.locator('#slashMenu .slash-item').count() > 5, '390: "/" menyu ochildi');
    // alfa'da xabar yuborilgach init kelgan — skill nomlari beta'ning ro'yxatiga ham o'tgan bo'lishi kerak.
    const skills = await page.locator('#slashMenu .slash-kind.skill').count();
    check(skills > 0, '390: init\'dan keyin skill\'lar ajratilgan', `${skills} ta skill`);
    await page.screenshot({ path: `${SHOTS}/8-telefon-slash.png` });
    const third = page.locator('#slashMenu .slash-item').nth(2);
    const name = await third.locator('.slash-name').textContent();
    await third.tap();
    check(await page.locator('#input').inputValue() === `${name} `, '390: bosib tanlandi', JSON.stringify(await page.locator('#input').inputValue()));
    check(!(await page.locator('#slashMenu').isVisible()), '390: tanlangach menyu yopildi');
    check(errors.length === 0, '390: JS xatolari yo\'q', errors.join('; '));
  } finally {
    await ctx.close();
  }
}

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startTempServer({
    port: 3298,
    name: 'panel',
    projects: [
      { id: 'p-alfa', label: 'alfa', files: { 'README.md': '# alfa\n' } },
      { id: 'p-beta', label: 'beta', history: betaHistory(), files: { 'salom.txt': 'salom\n' } },
    ],
  });
  const browser = await chromium.launch({ headless: true });
  try {
    await desktopTests(browser, srv);
    await mobileTests(browser, srv);
  } finally {
    await browser.close();
    await srv.stop();
    console.log("  cleanup: vaqtinchalik server to'xtatildi va o'chirildi");
  }
  console.log(`  screenshotlar: ${SHOTS}`);
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
