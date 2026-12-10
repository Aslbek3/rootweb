// Hisoblar sahifasi (accounts.html) — obuna limitlari:
//   - har kartochkada 5 soatlik va haftalik chiziq, foiz, "qayta tiklanadi: …",
//     rang: <70 yashil, 70–90 sariq, >90 qizil;
//   - faol hisob haftaligi >90% va ikkinchisi ishlayapti -> ikkinchi
//     kartochkada "Faol hisob limiti tugayapti" + "Shu hisobga o'tish" ajratilgan;
//   - "↻ Yangilash" — bosilganda aylanadi, keshni chetlab so'raydi,
//     "oxirgi tekshiruv: …";
//   - token ⚠️ eskirgan -> katta "Qayta ulash": shu slot uchun login boshlanadi,
//     havola yangi tabda ochiladi, kod maydoniga fokus.
//
// HAQIQIY HISOBLARGA TEGMAYDI: /tmp'da alohida server (tempServer.js), uning
// `CLAUDE_CONFIG_DIR`i vaqtinchalik papka (jonli /root/.claude emas), slotlar
// soxta; usage va login endpoint'lari brauzerda ushlanib soxta javob beradi,
// claude.ai havolasi ham ushlanadi (tashqariga so'rov ketmaydi).
// Ishga tushirish (VPS'da):  npm run test:e2e
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const { startTempServer } = require('./tempServer');

const SHOTS = process.env.SHOTS_DIR || '/tmp/rootweb-accounts-shots';
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra === undefined ? '' : extra); if (!ok) fails += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOGIN_URL = 'https://claude.ai/oauth/authorize?code=true&client_id=test-e2e';

const fakeCreds = (tag) => ({ claudeAiOauth: { accessToken: `fake-at-${tag}`, refreshToken: `fake-rt-${tag}`, expiresAt: 1, scopes: [] } });
const inFuture = (ms) => new Date(Date.now() + ms).toISOString();
const DAY = 86400000;
const HOUR = 3600000;

function usagePhase1() {
  const now = Date.now();
  return {
    active: 'A',
    checkedAt: now - 3 * 60 * 1000,
    serverNow: now,
    slots: {
      A: { slot: 'A', ok: true, tokenStatus: 'ok', checkedAt: now, fiveHour: { percent: 42, resetsAt: inFuture(3 * HOUR + 60000) }, weekly: { percent: 93.4, resetsAt: inFuture(2 * DAY + 5 * HOUR + 60000) } },
      B: { slot: 'B', ok: true, tokenStatus: 'ok', checkedAt: now, fiveHour: { percent: 75, resetsAt: inFuture(HOUR + 30 * 60000) }, weekly: { percent: 12, resetsAt: inFuture(6 * DAY) } },
    },
  };
}

const ACTIVE_WAIT = "Faol hisob — limit birinchi xabardan keyin ko'rinadi";

function usagePhase2() {
  const now = Date.now();
  const p = usagePhase1();
  p.checkedAt = now;
  p.serverNow = now;
  p.slots.B = { slot: 'B', ok: false, tokenStatus: 'expired', checkedAt: now, fiveHour: null, weekly: null, message: 'Token eskirgan — hisobni qayta ulang' };
  // faol hisob: token poygasidan saqlanish — jonli config'da so'rov qilinmadi
  p.slots.A = { slot: 'A', ok: true, tokenStatus: 'ok', checkedAt: now, fiveHour: null, weekly: null, message: ACTIVE_WAIT };
  return p;
}

async function main() {
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  let cfgDir = null;
  const srv = await startTempServer({
    port: 3297,
    name: 'accounts',
    projects: [{ id: 'p-x', label: 'x' }],
    // tempServer CLAUDE_CONFIG_DIR'ni /tmp ichida (jonli /root/.claude emas)
    // o'zi yaratadi — haqiqiy credentials ko'rinmaydi ham, o'zgarmaydi ham.
    seed: ({ dataDir, configDir }) => {
      cfgDir = configDir;
      fs.mkdirSync(path.join(dataDir, 'accounts'), { mode: 0o700 });
      fs.writeFileSync(path.join(dataDir, 'accounts', 'A.json'), JSON.stringify({ credentials: fakeCreds('a'), email: 'alfa@example.com', subscriptionType: 'pro', savedAt: 1 }));
      fs.writeFileSync(path.join(dataDir, 'accounts', 'B.json'), JSON.stringify({ credentials: fakeCreds('b'), email: 'beta@example.com', subscriptionType: 'max', savedAt: 2 }));
      fs.writeFileSync(path.join(dataDir, 'account.json'), JSON.stringify({ active: 'A' }));
    },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    for (const vp of [{ width: 390, height: 844, mobile: true }, { width: 1440, height: 900, mobile: false }]) {
      const tag = vp.width;
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
      // Tashqi havola ochilsa ham tarmoqqa chiqmaydi.
      await ctx.route('https://claude.ai/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>soxta login sahifasi</p>' }));
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));

      let phase = 1;
      let getCalls = 0;
      let refreshCalls = 0;
      let startBody = null;
      await page.route('**/api/accounts/usage', (route) => { getCalls += 1; route.fulfill({ json: usagePhase1() }); });
      await page.route('**/api/accounts/usage/refresh', async (route) => {
        refreshCalls += 1;
        await sleep(700); // aylanishni ko'rish uchun
        route.fulfill({ json: phase === 2 ? usagePhase2() : usagePhase1() });
      });
      await page.route('**/api/accounts/start', (route) => {
        startBody = route.request().postDataJSON();
        route.fulfill({ json: { running: true, done: false, success: false, slot: startBody.slot, output: `Brauzerda oching:\n${LOGIN_URL}\n` } });
      });
      await page.route('**/api/accounts/login-status', (route) => route.fulfill({ json: { running: true, done: false, success: false, slot: 'B', output: `Brauzerda oching:\n${LOGIN_URL}\nKodni kiriting:` } }));

      await page.goto(`${srv.base}/login.html`);
      await page.fill('#password', srv.pw);
      await page.click('#loginForm button[type=submit]');
      await page.waitForURL(`${srv.base}/`, { timeout: 15000 });
      // Bosh sahifadagi topbar limit belgisi ham shu endpoint'ni so'raydi — sanash accounts.html'dan boshlansin.
      await sleep(800);
      getCalls = 0;
      await page.goto(`${srv.base}/accounts.html`);
      await page.waitForSelector('#usageA .rl-row', { timeout: 10000 });

      // --- chiziqlar ---
      check(getCalls === 1, `${tag}: sahifa ochilganda limitlar avtomatik so'raldi`);
      check(await page.locator('#usageA .rl-row').count() === 2 && await page.locator('#usageB .rl-row').count() === 2, `${tag}: har kartochkada 5 soatlik va haftalik chiziq`);
      const pctA = await page.locator('#usageA .rl-pct').allTextContents();
      check(pctA.join(' ') === '42% 93%', `${tag}: foizlar`, pctA.join(' '));
      const cls = async (sel) => (await page.locator(sel).getAttribute('class')) || '';
      check(/lvl-ok/.test(await cls('#usageA .rl-row:nth-child(2) .rl-fill')), `${tag}: 42% — yashil`);
      check(/lvl-bad/.test(await cls('#usageA .rl-row:nth-child(3) .rl-fill')), `${tag}: 93% — qizil`);
      check(/lvl-warn/.test(await cls('#usageB .rl-row:nth-child(2) .rl-fill')), `${tag}: 75% — sariq`);
      const width = await page.locator('#usageA .rl-row:nth-child(3) .rl-fill').evaluate((el) => el.style.width);
      check(width === '93.4%', `${tag}: chiziq kengligi foizga mos`, width);
      const resets = await page.locator('#usageA .rl-reset').allTextContents();
      check(resets[1] === 'qayta tiklanadi: 2 kun 5 soat', `${tag}: "qayta tiklanadi: 2 kun 5 soat"`, resets.join(' | '));
      check(/ishlayapti/.test(await page.locator('#usageA .token-status').textContent()), `${tag}: ✓ ishlayapti`);
      check(/3 daqiqa oldin/.test(await page.locator('#usageChecked').textContent()), `${tag}: "oxirgi tekshiruv: 3 daqiqa oldin"`, await page.locator('#usageChecked').textContent());

      // --- tavsiya: A haftaligi 93% -> B ga o'tish ajratilgan ---
      // tavsiya /api/accounts (faol slot) va usage ikkalasi kelgach chiqadi
      await page.locator('#hintB').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      check(await page.locator('#hintB').isVisible() && /Faol hisob limiti tugayapti/.test(await page.locator('#hintB').textContent()), `${tag}: "Faol hisob limiti tugayapti" B kartochkasida`);
      check(/recommend/.test(await cls('#actionsB .auth-btn')), `${tag}: B ning "Shu hisobga o'tish" tugmasi ajratilgan`);
      check(!(await page.locator('#hintA').isVisible()), `${tag}: faol kartochkada tavsiya yo'q`);

      // --- almashtirishda band bo'lgan sessiyalar soni ---
      const realAccounts = await page.evaluate(async () => (await fetch('/api/accounts')).json());
      check(realAccounts.live === 'missing', `${tag}: /api/accounts jonli holatni qaytaradi (soxta serverda fayl yo'q)`, JSON.stringify(realAccounts.live));
      check(!(await page.locator('#liveWarn').isVisible()), `${tag}: jonli token ogohlantirishi yashirin`);
      check(realAccounts.pendingSessions === 0, `${tag}: /api/accounts pendingSessions qaytaradi (0)`, JSON.stringify(realAccounts.pendingSessions));
      check(!(await page.locator('#pendingSessions').isVisible()), `${tag}: kutayotgan sessiya yo'q — yozuv yashirin`);
      await page.route('**/api/accounts', async (route) => {
        const resp = await route.fetch();
        route.fulfill({ json: { ...(await resp.json()), pendingSessions: 2, live: 'invalid' } });
      });
      await page.reload();
      await page.waitForSelector('#usageA .rl-row', { timeout: 10000 });
      await page.locator('#pendingSessions').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      check(await page.locator('#pendingSessions').isVisible()
        && (await page.locator('#pendingSessions').textContent()) === "2 ta sessiya ish tugagach yangi hisobga o'tadi",
        `${tag}: "2 ta sessiya ish tugagach yangi hisobga o'tadi"`, await page.locator('#pendingSessions').textContent());
      check(await page.locator('#liveWarn').isVisible()
        && /Jonli Claude tokeni bo'shab qoldi \(faol hisob: A\)\. Avtomatik tiklanmaydi/.test(await page.locator('#liveWarn').textContent()),
        `${tag}: jonli token bo'shaganda aniq ogohlantirish`, await page.locator('#liveWarn').textContent());
      await page.locator('#hintB').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      await page.screenshot({ path: `${SHOTS}/${tag}-1-limitlar.png`, fullPage: true });

      // --- Yangilash: aylanadi, keshni chetlaydi; B eskirgan bo'ladi ---
      phase = 2;
      await page.click('#usageRefreshBtn');
      await sleep(150);
      check(/spin/.test(await cls('#usageRefreshBtn')), `${tag}: Yangilash bosilganda aylanadi`);
      await page.waitForFunction(() => !document.getElementById('usageRefreshBtn').classList.contains('spin'), null, { timeout: 5000 });
      check(refreshCalls === 1, `${tag}: Yangilash keshni chetlab so'radi (POST refresh)`);
      check(/hozirgina/.test(await page.locator('#usageChecked').textContent()), `${tag}: "oxirgi tekshiruv: hozirgina"`);
      check(/eskirgan/.test(await page.locator('#usageB .token-status').textContent()), `${tag}: B ⚠️ eskirgan`);
      const reconnect = page.locator('#usageB .reconnect-big');
      check(await reconnect.isVisible() && (await reconnect.textContent()).trim() === 'Qayta ulash', `${tag}: katta "Qayta ulash" tugmasi`);
      check(!(await page.locator('#hintB').isVisible()), `${tag}: B ishlamasa tavsiya chiqmaydi`);
      check(await page.locator('#usageA .rl-row').count() === 0
        && (await page.locator('#usageA .usage-note').textContent()) === ACTIVE_WAIT
        && /ishlayapti/.test(await page.locator('#usageA .token-status').textContent()),
        `${tag}: faol hisob — "limit birinchi xabardan keyin ko'rinadi"`);
      await page.screenshot({ path: `${SHOTS}/${tag}-2-eskirgan.png`, fullPage: true });

      // --- Qayta ulash: shu slot, yangi tab, kod maydoniga fokus ---
      const popupP = ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null);
      await reconnect.click();
      const popup = await popupP;
      check(startBody && startBody.slot === 'B', `${tag}: login AYNAN B sloti uchun boshlandi`, JSON.stringify(startBody));
      if (popup) await popup.waitForURL(/claude\.ai\/oauth/, { timeout: 5000 }).catch(() => {});
      check(!!popup && /claude\.ai\/oauth/.test(popup.url()), `${tag}: login havolasi yangi tabda ochildi`, popup && popup.url());
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'codeInput', null, { timeout: 5000 }).catch(() => {});
      check(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'codeInput', `${tag}: kod maydoniga fokus`);
      check(await page.locator('#loginTitle').textContent() === 'Hisob Bni ulash', `${tag}: login kartochkasi B uchun`);
      if (popup) await popup.close();
      check(errors.length === 0, `${tag}: JS xatolari yo'q`, errors.join('; '));
      await ctx.close();
    }
    check(fs.readdirSync(cfgDir).every((f) => f !== '.credentials.json'), "vaqtinchalik serverga jonli credentials yozilmadi");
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
