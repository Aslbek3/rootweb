const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAccounts } = require('../server/accounts');
const { createAccountUsage, formatUsage, redact } = require('../server/accountUsage');

// FAQAT soxta credentials — haqiqiy ~/.claude yoki server/data'ga tegilmaydi.
const creds = (tag, expiresAt = 1) => ({ claudeAiOauth: { accessToken: `at-${tag}`, refreshToken: `rt-${tag}`, expiresAt, scopes: [] } });
const T0 = 1_000_000;
const HOUR = 60 * 60 * 1000;
const raw = (five, week) => ({
  session: { total_cost_usd: 0 },
  subscription_type: 'pro',
  rate_limits_available: true,
  rate_limits: {
    five_hour: five == null ? null : { utilization: five, resets_at: '2026-12-10T05:00:00Z' },
    seven_day: week == null ? null : { utilization: week, resets_at: '2026-12-14T08:00:00Z' },
  },
});

test('formatUsage: SDK javobini foiz/qayta tiklanish formatiga keltiradi', () => {
  const r = formatUsage('A', raw(42.345, 101), { now: 1000 });
  assert.deepStrictEqual(r, {
    slot: 'A',
    checkedAt: 1000,
    ok: true,
    tokenStatus: 'ok',
    subscriptionType: 'pro',
    fiveHour: { percent: 42.3, resetsAt: '2026-12-10T05:00:00Z' },
    weekly: { percent: 100, resetsAt: '2026-12-14T08:00:00Z' },
  });
});

test("formatUsage: tizimga kirmagan javob va bo'shatilgan token -> expired, bo'sh javob -> error", () => {
  const notLogged = { subscription_type: null, rate_limits_available: true, rate_limits: null };
  assert.strictEqual(formatUsage('B', notLogged).tokenStatus, 'expired');
  assert.strictEqual(formatUsage('B', raw(1, 2), { credsCleared: true }).tokenStatus, 'expired');
  const e = formatUsage('B', null);
  assert.strictEqual(e.tokenStatus, 'error');
  assert.strictEqual(e.ok, false);
});

test('redact: xato matnida token qolmaydi', () => {
  const out = redact(`401 sk-ant-oat01-abcDEF_123 ${'x'.repeat(60)} tugadi`);
  assert.ok(!out.includes('abcDEF'));
  assert.ok(!out.includes('x'.repeat(40)));
});

// Haqiqiy hisoblarga tegmaydigan muhit: vaqtinchalik credentials va slotlar,
// SDK o'rniga soxta runQuery.
function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-usage-test-'));
  const tmpRoot = path.join(dir, 'tmp');
  fs.mkdirSync(tmpRoot);
  const clock = { t: T0 };
  // Soxta tokenlarning amal qilish muddati (standart: allaqachon o'tgan).
  const exp = opts.exp ?? 1;
  const accounts = createAccounts({
    credentialsPath: path.join(dir, 'cfg', '.credentials.json'),
    dataDir: path.join(dir, 'data'),
    readStatus: async () => ({ loggedIn: true, email: 'a@example.com' }),
    log: () => {},
    now: () => clock.t,
  });
  accounts.writeSlot('A', { credentials: creds('a1', exp), email: 'a@example.com', savedAt: 1 });
  accounts.writeSlot('B', { credentials: creds('b1', exp), email: 'b@example.com', savedAt: 2 });
  fs.writeFileSync(path.join(dir, 'data', 'account.json'), JSON.stringify({ active: 'A' }));
  fs.mkdirSync(path.join(dir, 'cfg'));
  fs.writeFileSync(path.join(dir, 'cfg', '.credentials.json'), JSON.stringify(opts.live || creds('a1', exp)));
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const usage = createAccountUsage({
    accounts,
    tmpRoot,
    now: () => clock.t,
    getSessionRateLimits: opts.getSessionRateLimits || (async (slot) => (slot === 'A' ? raw(10, 95) : null)),
    runQuery: async (q) => {
      calls.push(q);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (opts.onQuery) return await opts.onQuery(q);
        await new Promise((r) => setTimeout(r, 30));
        return raw(55, 20);
      } finally {
        inFlight -= 1;
      }
    },
  });
  return { dir, tmpRoot, accounts, usage, calls, clock, maxInFlight: () => maxInFlight, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('faol hisob sessiyadan, nofaol — vaqtinchalik CLAUDE_CONFIG_DIR bilan; natijada token yo\'q', async () => {
  const t = setup();
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(r.active, 'A');
    assert.strictEqual(r.slots.A.weekly.percent, 95);
    assert.strictEqual(r.slots.B.fiveHour.percent, 55);
    assert.strictEqual(t.calls.length, 1, 'faqat nofaol hisob uchun so\'rov');
    assert.ok(t.calls[0].configDir && t.calls[0].configDir.startsWith(t.tmpRoot));
    assert.ok(!/at-|rt-|credentials/.test(JSON.stringify(r)));
    // vaqtinchalik papka o'chirilgan
    assert.deepStrictEqual(fs.readdirSync(t.tmpRoot), []);
  } finally { t.cleanup(); }
});

test('kesh: 60s ichida qayta so\'ramaydi, force va muddat tugashi qayta so\'raydi', async () => {
  const t = setup();
  try {
    await t.usage.getUsage();
    const second = await t.usage.getUsage();
    assert.strictEqual(second.cached, true);
    assert.strictEqual(t.calls.length, 1);
    await t.usage.getUsage({ force: true });
    assert.strictEqual(t.calls.length, 2);
    t.clock.t += 61 * 1000;
    await t.usage.getUsage();
    assert.strictEqual(t.calls.length, 3);
  } finally { t.cleanup(); }
});

test('kesh: hisob almashtirilsa eski natija berilmaydi', async () => {
  const t = setup();
  try {
    await t.usage.getUsage();
    fs.writeFileSync(path.join(t.dir, 'data', 'account.json'), JSON.stringify({ active: 'B' }));
    const r = await t.usage.getUsage();
    assert.notStrictEqual(r.cached, true);
    assert.strictEqual(r.active, 'B');
  } finally { t.cleanup(); }
});

test('ikki hisob parallel tekshiriladi', async () => {
  // faol token hali 1 soat yaroqli — jonli config'da so'rov ruxsat
  const t = setup({ getSessionRateLimits: async () => null, exp: T0 + HOUR });
  try {
    await t.usage.getUsage();
    assert.strictEqual(t.calls.length, 2);
    assert.strictEqual(t.maxInFlight(), 2);
    assert.strictEqual(t.calls.find((c) => !c.configDir) !== undefined, true, 'faol hisob — jonli config');
  } finally { t.cleanup(); }
});

test('CLI yangilagan token nofaol slotga qaytariladi, bo\'shatilgani esa YOZILMAYDI', async () => {
  const t = setup({
    onQuery: async (q) => {
      fs.writeFileSync(path.join(q.configDir, '.credentials.json'), JSON.stringify(creds('b2')));
      return raw(5, 6);
    },
  });
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(r.slots.B.tokenStatus, 'ok');
    assert.deepStrictEqual(t.accounts.readSlot('B').credentials, creds('b2'));
  } finally { t.cleanup(); }

  const t2 = setup({
    onQuery: async (q) => {
      fs.writeFileSync(path.join(q.configDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 } }));
      return { subscription_type: null, rate_limits_available: true, rate_limits: null };
    },
  });
  try {
    const r = await t2.usage.getUsage();
    assert.strictEqual(r.slots.B.tokenStatus, 'expired');
    assert.deepStrictEqual(t2.accounts.readSlot('B').credentials, creds('b1'), 'eski token buzilmadi');
    assert.deepStrictEqual(fs.readdirSync(t2.tmpRoot), []);
  } finally { t2.cleanup(); }
});

test("so'rov xatosi -> tokenStatus 'error', xabar tokensiz", async () => {
  const t = setup({ onQuery: async () => { throw new Error(`limit so'rovi: 20s ichida javob kelmadi sk-ant-secretTOKEN123`); } });
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(r.slots.B.tokenStatus, 'error');
    assert.ok(!r.slots.B.message.includes('secretTOKEN'));
  } finally { t.cleanup(); }
});

const activeCalls = (t) => t.calls.filter((c) => !c.configDir);

test("faol token muddati o'tgan bo'lsa (sessiya yo'q) jonli config'da so'rov YUBORILMAYDI", async () => {
  const t = setup({ getSessionRateLimits: async () => null }); // exp = 1 (o'tib ketgan)
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(activeCalls(t).length, 0, "faol hisob uchun runQuery chaqirilmadi");
    assert.strictEqual(t.calls.length, 1, 'nofaol B o\'z nusxasida tekshirildi');
    assert.deepStrictEqual(
      { tokenStatus: r.slots.A.tokenStatus, fiveHour: r.slots.A.fiveHour, weekly: r.slots.A.weekly, message: r.slots.A.message },
      { tokenStatus: 'ok', fiveHour: null, weekly: null, message: "Faol hisob — limit birinchi xabardan keyin ko'rinadi" },
    );
  } finally { t.cleanup(); }
});

test("faol tokenga 5 daqiqadan kam qolgan bo'lsa ham so'rov yo'q; ko'p qolganda bor", async () => {
  const t = setup({ getSessionRateLimits: async () => null, exp: T0 + 4 * 60 * 1000 });
  try {
    await t.usage.getUsage();
    assert.strictEqual(activeCalls(t).length, 0);
  } finally { t.cleanup(); }
  const t2 = setup({ getSessionRateLimits: async () => null, exp: T0 + 6 * 60 * 1000 });
  try {
    const r = await t2.usage.getUsage();
    assert.strictEqual(activeCalls(t2).length, 1);
    assert.strictEqual(r.slots.A.fiveHour.percent, 55);
  } finally { t2.cleanup(); }
});

test("jonli sessiya bo'lsa token muddatidan qat'i nazar limit sessiyadan olinadi", async () => {
  const t = setup(); // sessiya A uchun limit beradi, token muddati o'tgan
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(activeCalls(t).length, 0);
    assert.strictEqual(r.slots.A.fiveHour.percent, 10);
  } finally { t.cleanup(); }
});

test("switchTo'dan keyin 30s faol hisob uchun so'rov yo'q, keyin bor", async () => {
  const t = setup({ getSessionRateLimits: async () => null, exp: T0 + HOUR });
  try {
    await t.accounts.switchTo('A');
    await t.usage.getUsage({ force: true });
    assert.strictEqual(activeCalls(t).length, 0, "almashtirishdan darhol keyin so'rov yo'q");
    t.clock.t += 29 * 1000;
    const r = await t.usage.getUsage({ force: true });
    assert.strictEqual(activeCalls(t).length, 0, "29s — hali oyna ichida");
    assert.strictEqual(r.slots.A.message, "Faol hisob — limit birinchi xabardan keyin ko'rinadi");
    t.clock.t += 2 * 1000;
    await t.usage.getUsage({ force: true });
    assert.strictEqual(activeCalls(t).length, 1, "31s — vaqtinchalik so'rov ruxsat");
  } finally { t.cleanup(); }
});

test("jonli fayl bo'sh tokenga aylangan bo'lsa: so'rov yo'q, 'expired' va aniq xabar", async () => {
  const t = setup({
    getSessionRateLimits: async () => null,
    exp: T0 + HOUR,
    live: { claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 } },
  });
  try {
    const r = await t.usage.getUsage();
    assert.strictEqual(activeCalls(t).length, 0);
    assert.strictEqual(r.slots.A.tokenStatus, 'expired');
    assert.match(r.slots.A.message, /Jonli token bo'shab qoldi/);
  } finally { t.cleanup(); }
});
