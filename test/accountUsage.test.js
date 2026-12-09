const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAccounts } = require('../server/accounts');
const { createAccountUsage, formatUsage, redact } = require('../server/accountUsage');

const creds = (tag) => ({ claudeAiOauth: { accessToken: `at-${tag}`, refreshToken: `rt-${tag}`, expiresAt: 1, scopes: [] } });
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
  const accounts = createAccounts({
    credentialsPath: path.join(dir, 'cfg', '.credentials.json'),
    dataDir: path.join(dir, 'data'),
    readStatus: async () => ({ loggedIn: true, email: 'a@example.com' }),
    log: () => {},
  });
  accounts.writeSlot('A', { credentials: creds('a1'), email: 'a@example.com', savedAt: 1 });
  accounts.writeSlot('B', { credentials: creds('b1'), email: 'b@example.com', savedAt: 2 });
  fs.writeFileSync(path.join(dir, 'data', 'account.json'), JSON.stringify({ active: 'A' }));
  fs.mkdirSync(path.join(dir, 'cfg'));
  fs.writeFileSync(path.join(dir, 'cfg', '.credentials.json'), JSON.stringify(creds('a1')));
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const clock = { t: 1_000_000 };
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
  const t = setup({ getSessionRateLimits: async () => null });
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
