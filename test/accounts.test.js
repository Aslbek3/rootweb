const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAccounts } = require('../server/accounts');

const creds = (tag) => ({ claudeAiOauth: { accessToken: `at-${tag}`, refreshToken: `rt-${tag}`, expiresAt: 1, scopes: [] } });
const emptyCreds = () => ({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0, scopes: [] } });

// Vaqtinchalik "uy" (jonli credentials) va "server/data" — haqiqiy fayllarga tegmaydi.
function setup({ active = 'A' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-acc-test-'));
  const credentialsPath = path.join(dir, 'cfg', '.credentials.json');
  const dataDir = path.join(dir, 'data');
  const status = { email: 'a@example.com', calls: 0 };
  const logs = [];
  const acc = createAccounts({
    credentialsPath,
    dataDir,
    readStatus: async () => { status.calls += 1; return { loggedIn: true, email: status.email }; },
    log: (m) => logs.push(m),
  });
  acc.writeSlot('A', { credentials: creds('a1'), email: 'a@example.com', savedAt: 1 });
  acc.writeSlot('B', { credentials: creds('b1'), email: 'b@example.com', savedAt: 2 });
  fs.writeFileSync(path.join(dataDir, 'account.json'), JSON.stringify({ active }));
  const writeLive = (c) => {
    fs.mkdirSync(path.dirname(credentialsPath), { recursive: true });
    fs.writeFileSync(credentialsPath, JSON.stringify(c));
  };
  writeLive(active === 'A' ? creds('a1') : creds('b1'));
  const slotPath = (s) => path.join(dataDir, 'accounts', `${s}.json`);
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  return { acc, status, logs, writeLive, slotPath, credentialsPath, cleanup };
}

test("o'zgarmagan jonli faylni slotga YOZMAYDI (auth status ham chaqirilmaydi)", async () => {
  const t = setup();
  try {
    const before = fs.statSync(t.slotPath('A')).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    const r = await t.acc.syncActiveSlot();
    assert.deepStrictEqual(r, { synced: false, reason: 'unchanged' });
    assert.strictEqual(fs.statSync(t.slotPath('A')).mtimeMs, before);
    assert.strictEqual(t.status.calls, 0);
  } finally { t.cleanup(); }
});

test('CLI yangilagan tokenni faol slotga saqlaydi (600 ruxsat)', async () => {
  const t = setup();
  try {
    t.writeLive(creds('a2'));
    const r = await t.acc.syncActiveSlot();
    assert.strictEqual(r.synced, true);
    const slot = JSON.parse(fs.readFileSync(t.slotPath('A'), 'utf8'));
    assert.deepStrictEqual(slot.credentials, creds('a2'));
    assert.strictEqual(slot.email, 'a@example.com');
    assert.strictEqual(slot.savedAt, 1, "savedAt (login vaqti) o'zgarmaydi");
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(t.slotPath('A')).mode & 0o777, 0o600);
    // B tegilmagan
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.slotPath('B'), 'utf8')).credentials, creds('b1'));
  } finally { t.cleanup(); }
});

test('jonli fayl BOSHQA hisobniki bo\'lsa faol slotga yozmaydi va ogohlantiradi (tokensiz)', async () => {
  const t = setup();
  try {
    t.writeLive(creds('begona'));
    t.status.email = 'b@example.com';
    const r = await t.acc.syncActiveSlot();
    assert.deepStrictEqual(r, { synced: false, reason: 'email-mismatch' });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.slotPath('A'), 'utf8')).credentials, creds('a1'));
    assert.ok(t.logs.some((l) => /ogohlantirish/.test(l)));
    assert.ok(t.logs.every((l) => !/at-|rt-/.test(l)), 'logda token yo\'q');
  } finally { t.cleanup(); }
});

test("hisob aniqlanmasa (auth status yo'q) yozmaydi", async () => {
  const t = setup();
  try {
    t.writeLive(creds('a2'));
    t.status.email = '';
    const r = await t.acc.syncActiveSlot();
    assert.strictEqual(r.synced, false);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.slotPath('A'), 'utf8')).credentials, creds('a1'));
  } finally { t.cleanup(); }
});

test("bo'sh tokenli (CLI yangilay olmagan) jonli faylni slotga yozmaydi", async () => {
  const t = setup();
  try {
    t.writeLive(emptyCreds());
    const r = await t.acc.syncActiveSlot();
    assert.deepStrictEqual(r, { synced: false, reason: 'invalid-live' });
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.slotPath('A'), 'utf8')).credentials, creds('a1'));
  } finally { t.cleanup(); }
});

test("switchTo avval faol slotni sinxronlaydi, keyin almashtiradi", async () => {
  const t = setup();
  try {
    t.writeLive(creds('a2')); // A ishlayotganda CLI tokenni yangiladi
    const info = await t.acc.switchTo('B');
    assert.strictEqual(info.email, 'b@example.com');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.slotPath('A'), 'utf8')).credentials, creds('a2'), "A'ning yangi tokeni saqlandi");
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.credentialsPath, 'utf8')), creds('b1'));
    assert.strictEqual(t.acc.getActive(), 'B');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(t.credentialsPath).mode & 0o777, 0o600);
    // Qaytganda — eskirgan a1 emas, yangilangan a2 tiklanadi.
    t.status.email = 'b@example.com';
    await t.acc.switchTo('A');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.credentialsPath, 'utf8')), creds('a2'));
  } finally { t.cleanup(); }
});

test('switchTo ochiq limit tekshiruvi (hold) tugashini kutadi', async () => {
  const t = setup();
  try {
    const order = [];
    const held = t.acc.hold(async () => {
      await new Promise((r) => setTimeout(r, 60));
      order.push('tekshiruv');
    });
    await new Promise((r) => setTimeout(r, 5));
    await t.acc.switchTo('B').then(() => order.push('almashtirish'));
    await held;
    assert.deepStrictEqual(order, ['tekshiruv', 'almashtirish']);
  } finally { t.cleanup(); }
});

test("listAccounts tashqariga token chiqarmaydi", () => {
  const t = setup();
  try {
    const out = JSON.stringify(t.acc.listAccounts());
    assert.ok(!/at-|rt-|credentials/.test(out), out);
    assert.match(out, /a@example.com/);
  } finally { t.cleanup(); }
});

test("snapshotAfterLogin: bo'sh tokenli faylni slotga YOZMAYDI va xato qaytaradi", async () => {
  const t = setup({ active: 'A' });
  try {
    const slotBefore = fs.readFileSync(t.slotPath('B'), 'utf8');
    const flagBefore = t.acc.getActive();
    t.writeLive(emptyCreds());
    await assert.rejects(t.acc.snapshotAfterLogin('B'), /Login tugadi, lekin token bo'sh — qayta urinib ko'ring/);
    assert.strictEqual(fs.readFileSync(t.slotPath('B'), 'utf8'), slotBefore, 'slot o\'zgarmasligi kerak');
    assert.strictEqual(t.acc.getActive(), flagBefore, 'faol belgi o\'zgarmasligi kerak');
    // tokeni bor, lekin refreshToken yo'q — ham rad etiladi
    t.writeLive({ claudeAiOauth: { accessToken: 'at-x' } });
    await assert.rejects(t.acc.snapshotAfterLogin('B'), /token bo'sh/);
    assert.strictEqual(fs.readFileSync(t.slotPath('B'), 'utf8'), slotBefore);
  } finally { t.cleanup(); }
});

test('snapshotAfterLogin: yaroqli login slotga 600 bilan saqlanadi va faol bo\'ladi', async () => {
  const t = setup({ active: 'A' });
  try {
    t.status.email = 'b2@example.com';
    t.writeLive(creds('b2'));
    const info = await t.acc.snapshotAfterLogin('B');
    assert.strictEqual(info.email, 'b2@example.com');
    assert.strictEqual(t.acc.readSlot('B').credentials.claudeAiOauth.refreshToken, 'rt-b2');
    assert.strictEqual(t.acc.getActive(), 'B');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(t.slotPath('B')).mode & 0o777, 0o600);
  } finally { t.cleanup(); }
});

test("jonli fayl bo'sh tokenga aylansa: slotdan QAYTARILMAYDI, bir marta ogohlantiradi, listAccounts 'invalid'", async () => {
  const t = setup({ active: 'B' });
  try {
    const slotBefore = fs.readFileSync(t.slotPath('B'), 'utf8');
    assert.strictEqual(t.acc.listAccounts().live, 'ok');
    t.writeLive(emptyCreds());
    const liveBefore = fs.readFileSync(t.credentialsPath, 'utf8');
    for (let i = 0; i < 3; i++) await t.acc.syncActiveSlot();
    assert.strictEqual(fs.readFileSync(t.credentialsPath, 'utf8'), liveBefore, 'jonli fayl tiklanmadi (tegilmadi)');
    assert.strictEqual(fs.readFileSync(t.slotPath('B'), 'utf8'), slotBefore, 'slot o\'zgarmadi');
    const warns = t.logs.filter((m) => /DIQQAT: jonli credentials bo'sh tokenga aylandi/.test(m));
    assert.strictEqual(warns.length, 1, 'ogohlantirish bir marta');
    assert.ok(!t.logs.some((m) => /rt-|at-/.test(m)), 'logda token yo\'q');
    assert.strictEqual(t.acc.listAccounts().live, 'invalid');
    assert.ok(!JSON.stringify(t.acc.listAccounts()).includes('rt-'));
  } finally { t.cleanup(); }
});
