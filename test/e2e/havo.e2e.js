// "Havo" mavzusi sinovlari:
//   1) sozlamalardagi kartochkadan o'tish, tanlov saqlanishi (F5 dan keyin
//      sahifa chizilishidan OLDIN data-theme qo'llanadi — miltillamaydi);
//   2) yorug' hljs CSS FAQAT Havo'da ulanadi (boshqa mavzuga o'tsa — olinadi);
//   3) ko'rinish: gradient fon, user "tabletka", pufakchasiz assistant, tool
//      kartochkasi chegarasiz, yumaloq composer, oynasimon xiralik, meta qator
//      "N soniyada tayyor";
//   4) rang o'zgaruvchilari WCAG AA kontrastidan o'tadi, sof #fff/#000 yo'q;
//   5) accounts.html va login.html ham shu mavzuni qo'llaydi.
// Skrinshotlar: bo'sh chat, boy javob, accounts (390px va 1440px).
//
// /tmp'dagi vaqtinchalik server (port 3295) + SOXTA SDK — jonli credentials
// va ishlab turgan saytga tegmaydi.
// Ishga tushirish (VPS'da):  npm run test:e2e
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

const SHOTS = process.env.SHOTS_DIR || '/tmp/rootweb-havo-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
require('fs').mkdirSync(SHOTS, { recursive: true });

// --- kontrast (WCAG 2.x) ---
function parseColor(s) {
  s = s.trim();
  let m = s.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = s.match(/rgba?\(([^)]+)\)/);
  if (m) return m[1].split(',').slice(0, 3).map((x) => parseFloat(x));
  throw new Error('rang tushunilmadi: ' + s);
}
const lum = ([r, g, b]) => {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

async function login(page, srv) {
  await page.goto(`${srv.base}/login.html`);
  await page.fill('#password', srv.pw);
  await page.click('#loginForm button[type=submit]');
  await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
}

async function run(browser, srv, mobile) {
  const tag = mobile ? '390' : '1440';
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/accounts/usage', (route) => route.fulfill({ json: {
    active: 'A',
    slots: { A: { slot: 'A', tokenStatus: 'ok', fiveHour: { percent: 42, resetsAt: Date.now() + 3 * 3600e3 }, weekly: { percent: 33 } }, B: { slot: 'B', tokenStatus: 'ok', fiveHour: null, weekly: null } },
    checkedAt: Date.now(), serverNow: Date.now(),
  } }));
  try {
    await login(page, srv);
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-havo'], { timeout: 15000 });

    // --- boshlang'ich holat: Havo yo'q, yorug' hljs ulanmagan ---
    check(!(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))), `${tag}: standart mavzu o'zgarishsiz`);
    check(await page.locator('#hljsLightCss').count() === 0, `${tag}: yorug' hljs CSS standart mavzuda ulanmagan`);

    // --- sozlamalardan Havo'ni tanlash ---
    await page.click('#menuBtn'); await page.click('#settingsBtn');
    await page.waitForSelector('#themeCards .theme-card', { timeout: 5000 });
    check(await page.locator('#themeCards .theme-card').count() === 5, `${tag}: 5 ta mavzu kartochkasi`);
    check(await page.locator('#themeCards .theme-prev').count() === 5, `${tag}: har kartochkada oldindan ko'rish`);
    await page.click('[data-theme-choice="havo"]');
    check(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'havo', `${tag}: data-theme="havo"`);
    check(await page.evaluate(() => localStorage.getItem('rootwebTheme')) === 'havo', `${tag}: tanlov localStorage'da`);
    check(await page.locator('[data-theme-choice="havo"]').getAttribute('aria-pressed') === 'true', `${tag}: tanlangan kartochka belgilangan`);
    check((await page.locator('#themeValue').textContent()).trim() === 'Havo', `${tag}: sozlamalar qatorida "Havo"`);
    await page.waitForSelector('#hljsLightCss', { state: 'attached', timeout: 3000 });
    check((await page.locator('#hljsLightCss').getAttribute('href')) === '/vendor/highlight-github-light.min.css', `${tag}: yorug' hljs CSS ulandi (lokal fayl)`);
    await page.screenshot({ path: `${SHOTS}/${tag}-sozlamalar.png` });
    await page.keyboard.press('Escape');
    await sleep(400);

    // --- ranglar va kontrast ---
    const vars = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      const g = (n) => cs.getPropertyValue(n).trim();
      return { bg: g('--bg'), elev: g('--bg-elev'), elev2: g('--bg-elev-2'), text: g('--text'), dim: g('--text-dim'), accent: g('--accent'),
        accentBright: g('--accent-bright'), ok: g('--ok'), danger: g('--danger'), warn: g('--warn'), top: g('--havo-grad-top'), bottom: g('--havo-grad-bottom') };
    });
    const surfaces = { 'gradient tepa': vars.top, 'gradient past': vars.bottom, 'bg-elev': vars.elev, 'bg-elev-2': vars.elev2 };
    for (const [name, v] of Object.entries({ text: vars.text, 'text-dim': vars.dim, 'accent-bright': vars.accentBright, ok: vars.ok, danger: vars.danger, warn: vars.warn })) {
      let min = 99; let worst = '';
      for (const [sn, sv] of Object.entries(surfaces)) { const r = ratio(parseColor(v), parseColor(sv)); if (r < min) { min = r; worst = sn; } }
      check(min >= 4.5, `${tag}: ${name} kontrasti >= 4.5 (eng yomoni: ${worst})`, min.toFixed(2));
    }
    check(ratio(parseColor('#ffffff'), parseColor(vars.accent)) >= 4.5, `${tag}: tugma matni (oq) aksent ustida >= 4.5`, ratio(parseColor('#ffffff'), parseColor(vars.accent)).toFixed(2));
    const pure = Object.values(vars).filter((v) => /^#(fff|ffffff|000|000000)$/i.test(v));
    check(pure.length === 0, `${tag}: o'zgaruvchilarda sof oq/qora yo'q`);
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundImage);
    check(/linear-gradient/.test(bodyBg), `${tag}: fon vertikal gradient`, bodyBg.slice(0, 60));
    check(/180deg|to bottom/.test(bodyBg) || /rgb\(230, 235, 244\).*rgb\(244, 242, 238\)/.test(bodyBg), `${tag}: gradient tepadan pastga`);
    const textColor = await page.evaluate(() => getComputedStyle(document.body).color);
    check(textColor !== 'rgb(0, 0, 0)' && textColor !== 'rgb(255, 255, 255)', `${tag}: asosiy matn to'q kulrang (sof qora emas)`, textColor);

    // --- composer, topbar ---
    const comp = await page.evaluate(() => {
      const c = getComputedStyle(document.getElementById('composer'));
      const s = getComputedStyle(document.getElementById('sendBtn'));
      const t = getComputedStyle(document.querySelector('header.topbar'));
      return { radius: parseFloat(c.borderTopLeftRadius), bfilter: c.backdropFilter || c.webkitBackdropFilter, shadow: c.boxShadow, border: c.borderTopWidth,
        send: s.backgroundImage, sendRadius: s.borderTopLeftRadius, tfilter: t.backdropFilter || t.webkitBackdropFilter, tborder: t.borderBottomColor };
    });
    check(comp.radius >= (mobile ? 20 : 26), `${tag}: composer yumaloq "tabletka"`, comp.radius + 'px');
    check(comp.border === '0px' && comp.shadow !== 'none', `${tag}: composer chegarasiz, yumshoq soya`);
    check(/blur/.test(comp.bfilter || ''), `${tag}: composer oynasimon xiralik`, comp.bfilter);
    check(/blur/.test(comp.tfilter || ''), `${tag}: topbar oynasimon xiralik`, comp.tfilter);
    check(/linear-gradient/.test(comp.send) && /50%|px/.test(comp.sendRadius), `${tag}: yuborish tugmasi yumaloq, gradient`);
    const css = await (await page.request.get(`${srv.base}/style.css`)).text();
    check(/@supports[^{]*backdrop-filter/.test(css) && /prefers-reduced-transparency/.test(css), `${tag}: backdrop @supports ichida, reduced-transparency'da o'chadi`);
    const blurOutside = await page.evaluate(() => [...document.querySelectorAll('#messages, .drawer, .tool-card, .line-content, .settings-sheet')]
      .filter((e) => { const s = getComputedStyle(e); return s.backdropFilter && s.backdropFilter !== 'none'; }).length);
    check(blurOutside === 0, `${tag}: xiralik faqat composer va topbar'da`);

    // --- bo'sh chat skrinshoti ---
    await page.screenshot({ path: `${SHOTS}/${tag}-bosh-chat.png` });

    // --- boy javob ---
    await page.fill('#input', 'Boy javob sinovi RICH');
    await page.click('#sendBtn');
    await page.waitForSelector('.turn-copy', { timeout: 30000 });
    await page.waitForSelector('.line.assistant table', { timeout: 5000 });
    await sleep(400);
    const v = await page.evaluate(() => {
      const u = getComputedStyle(document.querySelector('.line.user .line-content'));
      const a = document.querySelector('.line.assistant .line-content');
      const as = getComputedStyle(a);
      const tc = getComputedStyle(document.querySelector('.tool-card'));
      const th = getComputedStyle(document.querySelector('.line.assistant thead th'));
      const kw = document.querySelector('.line.assistant pre .hljs-keyword');
      const meta = document.querySelector('.turn-meta');
      return {
        uBorder: u.borderTopWidth, uRadius: parseFloat(u.borderTopLeftRadius), uBg: u.backgroundColor, uShadow: u.boxShadow,
        aBg: as.backgroundColor, aBorder: as.borderTopWidth, aSize: parseFloat(as.fontSize), aLh: parseFloat(as.lineHeight),
        tBorder: tc.borderTopColor, tBg: tc.backgroundColor,
        thBg: th.backgroundColor, kw: kw ? getComputedStyle(kw).color : '',
        meta: meta ? meta.textContent : null, metaDisp: meta ? getComputedStyle(meta).display : '', metaColor: meta ? getComputedStyle(meta).color : '',
        pm: (() => { const p = a.querySelector('p'); const c = p.cloneNode(true); p.after(c); const m = parseFloat(getComputedStyle(p).marginBottom); c.remove(); return m; })(),
      };
    });
    check(v.uBorder === '0px', `${tag}: user xabari chegarasiz`);
    check(v.uRadius >= 16 && /rgba/.test(v.uBg) && v.uShadow !== 'none', `${tag}: user — yumaloq, yarim shaffof, soyali`, `${v.uRadius}px ${v.uBg}`);
    check(v.aBg === 'rgba(0, 0, 0, 0)' && v.aBorder === '0px', `${tag}: assistant pufakchasiz`);
    check(v.aSize >= 15 && v.aSize <= 16, `${tag}: assistant matni 15–16px`, v.aSize + 'px');
    check(v.aLh / v.aSize >= 1.55 && v.aLh / v.aSize <= 1.7, `${tag}: line-height ~1.6`, (v.aLh / v.aSize).toFixed(2));
    check(v.pm >= 10, `${tag}: paragraflar orasida havo`, v.pm + 'px');
    check(!/92, 184, 122|63, 157, 93/.test(v.tBorder) && /transparent|0, 0, 0, 0/.test(v.tBorder.replace('rgba(0, 0, 0, 0)', 'transparent')), `${tag}: tool kartochkasi — yashil ramka yo'q`, v.tBorder);
    check(v.thBg !== 'rgba(0, 0, 0, 0)', `${tag}: jadval sarlavhasi yengil fonda`, v.thBg);
    check(v.kw !== 'rgb(255, 123, 114)' && v.kw !== '', `${tag}: kod bloki yorug' tema ranglarida`, v.kw);
    check(['inline', 'block'].includes(v.metaDisp) && /^\d+ soniyada tayyor$|^\d+ daq \d+ soniyada tayyor$/.test(v.meta || ''), `${tag}: meta qator "N soniyada tayyor"`, JSON.stringify(v.meta));
    check(ratio(parseColor(v.metaColor), parseColor(vars.bottom)) >= 4.5, `${tag}: meta qator kontrasti AA`);
    // har bir ko'rinadigan matn rangi (assistant ichida) AA
    const lowContrast = await page.evaluate(() => {
      const out = [];
      const parse = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
      const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
      const L = ([r, g, b]) => 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      const bg = [236, 239, 245];
      for (const el of document.querySelectorAll('.line.assistant .line-content *, .line.assistant .line-content')) {
        if (!el.childNodes || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const col = parse(getComputedStyle(el).color);
        const bgc = el.closest('pre') ? [241, 239, 235] : bg;
        const [a, b] = [L(col), L(bgc)].sort((p, q) => q - p);
        const r = (a + 0.05) / (b + 0.05);
        if (r < 4.5) out.push(`${el.tagName}.${el.className} ${r.toFixed(2)}`);
      }
      return out;
    });
    check(lowContrast.length === 0, `${tag}: javob ichidagi barcha matn AA`, lowContrast.join('; '));
    await page.screenshot({ path: `${SHOTS}/${tag}-boy-javob.png` });

    // --- ruxsat dialogi (soxta SDK'da bo'lsa) — o'qiladimi ---
    await page.click('#modeBtn');
    await page.locator('.pill-menu-item[data-value="default"]').click();
    await page.fill('#input', 'Tool sinovi TOOL:Bash:ls -la');
    await page.click('#sendBtn');
    const perm = await page.waitForSelector('.permission-card', { timeout: 8000 }).then(() => true, () => false);
    if (perm) {
      await page.screenshot({ path: `${SHOTS}/${tag}-ruxsat.png` });
      const pc = await page.evaluate(() => { const e = document.querySelector('.permission-card'); const s = getComputedStyle(e); return { bg: s.backgroundColor, color: getComputedStyle(e.querySelector('.ptitle')).color }; });
      check(ratio(parseColor(pc.color), parseColor(pc.bg)) >= 4.5, `${tag}: ruxsat kartochkasi sarlavhasi AA`, JSON.stringify(pc));
      await page.locator('.permission-actions .allow').first().click();
    } else {
      console.log(`INFO ${tag}: soxta SDK ruxsat kartochkasi chiqarmadi (o'tkazib yuborildi)`);
    }
    await page.waitForFunction(() => document.querySelectorAll('.turn-copy').length >= 2, null, { timeout: 20000 }).catch(() => {});

    // --- F5: miltillamasdan saqlanadi ---
    await page.goto(`${srv.base}/`, { waitUntil: 'commit' });
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-theme'), null, { timeout: 5000 });
    check(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'havo', `${tag}: F5 dan keyin sahifa chizilishidan oldin data-theme="havo"`);
    await page.waitForFunction((d) => document.getElementById('cwdLabel') && document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-havo'], { timeout: 15000 });
    check(await page.locator('#hljsLightCss').count() === 1, `${tag}: F5 dan keyin yorug' hljs CSS ulangan`);
    check(await page.locator('.turn-meta').first().textContent().then((t) => /tayyor/i.test(t)), `${tag}: tarixdan qayta chizilganda ham meta qator`);

    // --- accounts.html va login.html ---
    await page.goto(`${srv.base}/accounts.html`);
    await page.waitForSelector('.auth-card', { timeout: 10000 });
    await sleep(500);
    check(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'havo', `${tag}: accounts.html Havo mavzusida`);
    check(/linear-gradient/.test(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)), `${tag}: accounts.html gradient fon`);
    await page.screenshot({ path: `${SHOTS}/${tag}-accounts.png` });
    const lctx = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    await lctx.addInitScript(() => { try { localStorage.setItem('rootwebTheme', 'havo'); } catch (e) { /* */ } });
    const lp = await lctx.newPage();
    await lp.goto(`${srv.base}/login.html`);
    await lp.waitForSelector('#password');
    check(await lp.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'havo', `${tag}: login.html Havo mavzusida`);
    await lp.screenshot({ path: `${SHOTS}/${tag}-login.png` });
    await lctx.close();

    // --- boshqa mavzuga qaytish: yorug' hljs CSS olinadi ---
    await page.goto(`${srv.base}/`);
    await page.waitForFunction((d) => document.getElementById('cwdLabel').dataset.cwd === d, srv.paths['p-havo'], { timeout: 15000 });
    await page.click('#menuBtn'); await page.click('#settingsBtn');
    await page.click('[data-theme-choice="claude"]');
    check(!(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))), `${tag}: "Claude" tanlansa data-theme olinadi`);
    check(await page.locator('#hljsLightCss').count() === 0, `${tag}: boshqa mavzuda yorug' hljs CSS olib tashlanadi`);
    check((await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())) === '#d97757', `${tag}: Claude mavzusi rangi o'zgarmagan`);
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.turn-meta')).display) === 'none', `${tag}: meta qator boshqa mavzuda ko'rinmaydi`);
    check(errors.length === 0, `${tag}: JS xatolari yo'q`, errors.join(' | '));
  } finally { await ctx.close(); }
}

async function main() {
  const start = () => startTempServer({ port: 3295, name: 'havo', projects: [{ id: 'p-havo', label: 'havo' }] });
  const browser = await chromium.launch({ headless: true });
  try {
    let srv = await start();
    try { await run(browser, srv, false); } finally { await srv.stop(); }
    srv = await start();
    try { await run(browser, srv, true); } finally { await srv.stop(); }
  } finally {
    await browser.close();
    console.log("  cleanup: vaqtinchalik serverlar to'xtatildi va o'chirildi");
  }
  console.log(`  screenshotlar: ${SHOTS}`);
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
