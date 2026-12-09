// Sekin internetda (upload ~500kbps) 3MB rasmli xabar: ⚠️ chiqmasligi, ✓ kelishi.
//
// JONLI serverda ishlaydi (npm test emas): pm2 dagi rootweb, haqiqiy login va
// Claude'ga qisqa "ok" xabari. Vaqtinchalik test loyihasi yaratiladi va
// oxirida o'chiriladi — boshqa chatlarga tegmaydi.
// Ishga tushirish (VPS'da):  npm run test:e2e
//   PLAYWRIGHT_CORE — playwright-core papkasi (rootweb dependency emas),
//                     masalan /root/.npm/_npx/<hash>/node_modules/playwright-core
//
// Sekinlashtirish CDP Network.emulateNetworkConditions bilan EMAS: sinovda
// u WebSocket freymini butunlay ushlab turib, oxirida birdaniga qo'yib
// yuborishi aniqlandi (serverga 150s davomida bitta ham bayt yetmagan,
// bufferedAmount kamaymagan) — bu haqiqiy telefon tarmog'iga o'xshamaydi.
// Buning o'rniga brauzer kichik CONNECT-proksi orqali ulanadi va proksi
// brauzer->server oqimini 500 kbit/s ga cheklaydi: TCP backpressure haqiqiy.
const net = require('net');
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const env = Object.fromEntries(fs.readFileSync(require('path').join(__dirname, '..', '..', '.env'), 'utf8').split('\n')
  .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
const API = 'http://127.0.0.1:3211';
const SITE = env.PUBLIC_ORIGIN || 'https://rootweb.duckdns.org';
const PASSWORD = (env.APP_PASSWORD || '').split(',')[0].trim();
const TEST_DIR = '/tmp/rootweb-slow-test';
const SHOTS = '/tmp/rootweb-slow-shots';
const UPLOAD_BPS = 500 * 1000 / 8; // 500 kbit/s
let throttleOn = false;
function startThrottleProxy() {
  return new Promise((resolve) => {
    const srv = net.createServer((client) => {
      client.once('data', (head) => {
        const m = head.toString().match(/^CONNECT ([^:\s]+):(\d+)/);
        if (!m) return client.destroy();
        const up = net.connect(Number(m[2]), m[1], () => {
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          up.pipe(client);
          const queue = [];
          let queued = 0;
          client.on('data', (d) => {
            if (!throttleOn && !queued) { up.write(d); return; }
            queue.push(d); queued += d.length;
            if (queued > 64 * 1024) client.pause();
          });
          const iv = setInterval(() => {
            let budget = throttleOn ? UPLOAD_BPS / 10 : Infinity;
            while (queue.length && budget > 0) {
              const d = queue[0];
              if (d.length <= budget) { up.write(d); queue.shift(); queued -= d.length; budget -= d.length; }
              else { up.write(d.subarray(0, budget)); queue[0] = d.subarray(budget); queued -= budget; budget = 0; }
            }
            if (queued <= 64 * 1024 && client.isPaused()) client.resume();
          }, 100);
          const end = () => { clearInterval(iv); client.destroy(); up.destroy(); };
          client.on('close', end); up.on('close', end); client.on('error', end); up.on('error', end);
        });
        up.on('error', () => client.destroy());
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
let fails = 0;
const check = (ok, name, extra) => { console.log(ok ? 'PASS' : 'FAIL', name, extra || ''); if (!ok) fails += 1; };

// ~3MB haqiqiy PNG (shovqin — siqilmaydi).
function noisePng(w, h) {
  const crc = (buf) => { const b = Buffer.alloc(4); b.writeUInt32BE(zlib.crc32(buf) >>> 0); return b; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([len, td, crc(td)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const rows = [];
  for (let y = 0; y < h; y += 1) rows.push(Buffer.from([0]), crypto.randomBytes(w * 3));
  const idat = zlib.deflateSync(Buffer.concat(rows), { level: 0 });
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const png = noisePng(1000, 1000);
  console.log(`rasm: ${(png.length / 1024 / 1024).toFixed(2)} MB (base64 ~${(png.length * 4 / 3 / 1024 / 1024).toFixed(2)} MB)`);
  fs.mkdirSync(TEST_DIR, { recursive: true });
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const lr = await fetch(`${API}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
  const cookie = (lr.headers.get('set-cookie') || '').split(';')[0];
  const pid = (await (await fetch(`${API}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ path: TEST_DIR, label: 'slow-test (vaqtinchalik)' }) })).json()).project.id;

  const proxy = await startThrottleProxy();
  const browser = await chromium.launch({ headless: true, proxy: { server: 'http://127.0.0.1:' + proxy.address().port } });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let wsCount = 0;
    let rxCount = 0; let chatSends = 0;
    page.on('websocket', (w) => {
      wsCount += 1;
      w.on('framereceived', (f) => { if (String(f.payload).startsWith('{"type":"rx"')) rxCount += 1; });
      w.on('framesent', (f) => { if (String(f.payload).startsWith('{"type":"chat"')) chatSends += 1; });
    });
    await page.goto(`${SITE}/login.html`);
    await page.fill('#password', PASSWORD);
    await page.click('#loginForm button[type=submit]');
    await page.waitForURL(`${SITE}/`, { timeout: 15000 });
    await page.waitForFunction((d) => document.getElementById('cwdLabel').textContent.trim() === d, TEST_DIR, { timeout: 15000 });
    check(true, 'test loyihasi ochildi');

    await page.setInputFiles('#composerFileInput', { name: 'shovqin.png', mimeType: 'image/png', buffer: png });
    await page.waitForFunction(() => document.querySelectorAll('#attachmentRow img, #attachmentRow .attachment').length > 0, null, { timeout: 10000 }).catch(() => {});

    // Tarmoqni sekinlashtiramiz (faqat yuborishdan oldin — login tez o'tsin).
    throttleOn = true;
    const wsBefore = wsCount;

    const T = "Sekin tarmoq sinovi: rasm shovqin. Faqat 'ok' deb yoz, tool ishlatma.";
    await page.fill('#input', T);
    const t0 = Date.now();
    await page.click('#sendBtn');

    let sawUploading = false; let uploadingMs = 0; let sawFailed = false; let firstAckMs = null;
    const statuses = new Set();
    let shotTaken = false;
    while (Date.now() - t0 < 180000) {
      const s = await page.evaluate((t) => {
        const l = [...document.querySelectorAll('.line.user')].find((x) => x.textContent.includes(t));
        return l ? { status: l.dataset.status || '', uploading: l.classList.contains('uploading') } : null;
      }, T);
      if (s) {
        statuses.add(s.status);
        if (s.uploading) {
          if (!sawUploading) console.log(`  "yuklanmoqda…" chiqdi (+${Date.now() - t0}ms)`);
          sawUploading = true; uploadingMs = Date.now() - t0;
          if (!shotTaken && Date.now() - t0 > 3000) { await page.screenshot({ path: `${SHOTS}/1-yuklanmoqda.png` }); shotTaken = true; }
        }
        if (s.status === 'failed') sawFailed = true;
        if (['acked', 'delivered'].includes(s.status)) { firstAckMs = Date.now() - t0; break; }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`  yuklash ~${(uploadingMs / 1000).toFixed(1)}s davom etdi; ✓ +${firstAckMs}ms; holatlar: ${[...statuses].join(' -> ')}`);
    check(uploadingMs > 8000, 'tarmoq haqiqatan sekinlashdi (yuklash 8s+)', `${(uploadingMs / 1000).toFixed(1)}s`);
    check(sawUploading, '"yuklanmoqda…" yozuvi ko\'rindi');
    check(!sawFailed, '⚠️ "Yetmadi" chiqmadi');
    check(firstAckMs !== null, '✓ keldi');
    console.log(`  serverdan rx progress xabarlari: ${rxCount}, chat yuborishlar: ${chatSends}`);
    check(chatSends === 1, 'xabar faqat bir marta yuborildi (4MB qayta yuklanmadi)', `${chatSends}`);
    check(wsCount === wsBefore, 'yuklash paytida qayta ulanish bo\'lmadi', `ws ulanishlar: ${wsBefore} -> ${wsCount}`);
    await page.screenshot({ path: `${SHOTS}/2-yetib-bordi.png` });

    throttleOn = false;
    await page.waitForFunction(() => !document.querySelector('.typing'), null, { timeout: 120000 }).catch(() => {});
    check((await page.locator('.line.user', { hasText: T }).count()) === 1, 'pufakcha bitta (dublikat yo\'q)');
    const reply = await page.locator('.line.assistant').last().textContent().catch(() => '');
    console.log('  Claude javobi:', JSON.stringify((reply || '').slice(0, 60)));
    console.log('  JS xatolari:', errors.length ? errors : "yo'q");
  } finally {
    await browser.close();
    proxy.close();
    const d = await fetch(`${API}/api/projects/${pid}`, { method: 'DELETE', headers: { cookie } });
    console.log("cleanup: test loyihasi o'chirildi", d.status);
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
  console.log(fails ? `\n${fails} ta FAIL` : "\nHAMMASI O'TDI");
  process.exit(fails ? 1 : 0);
}
main().catch((e) => { console.error('XATO', e); process.exit(2); });
