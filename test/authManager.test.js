// Login oqimi: `claude auth login` jonli credentials faylini ustidan yozadi —
// shuning uchun faol hisob tokeni AVVAL slotga sinxronlanishi kerak.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createAuthManager } = require('../server/authManager');

function setup({ syncImpl, snapshotImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-auth-test-'));
  const credentialsPath = path.join(dir, '.credentials.json');
  fs.writeFileSync(credentialsPath, '{}');
  const order = [];
  const procs = [];
  const evictCalls = [];
  const accounts = {
    CREDENTIALS_PATH: credentialsPath,
    syncActiveSlot: async () => {
      order.push('sync');
      if (syncImpl) return syncImpl();
      return { synced: false, reason: 'unchanged' };
    },
    snapshotAfterLogin: async (slot) => {
      order.push(`snapshot:${slot}`);
      if (snapshotImpl) return snapshotImpl(slot);
      return { email: 'x@example.com' };
    },
  };
  const spawn = (cmd, args) => {
    order.push('spawn');
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = { write() {} };
    proc.kill = () => {};
    proc.args = [cmd, ...args];
    procs.push(proc);
    return proc;
  };
  const am = createAuthManager({
    accounts,
    sessionManager: { evictAllSessions: (r) => { evictCalls.push(r); return { evicted: 0, skipped: 0 }; } },
    auditLog: { log() {} },
    spawn,
    resolveClaudeBin: () => 'claude',
  });
  // Login muvaffaqiyatli tugagandek: fayl yangilanadi, jarayon 0 bilan chiqadi.
  const finishLogin = async (proc) => {
    const future = new Date(Date.now() + 5000);
    fs.writeFileSync(credentialsPath, '{"new":true}');
    fs.utimesSync(credentialsPath, future, future);
    proc.emit('exit', 0);
    for (let i = 0; i < 50 && !am.getState().done; i++) await new Promise((r) => setTimeout(r, 5));
  };
  const cleanup = () => {
    // Taymer unref qilingan, lekin testdan keyin osilib qolmasin.
    for (const p of procs) p.emit('exit', 1);
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { am, order, procs, evictCalls, finishLogin, cleanup };
}

test("login boshlanishidan OLDIN faol slot sinxronlanadi", async () => {
  let releaseSync;
  const t = setup({ syncImpl: () => new Promise((r) => { releaseSync = r; }) });
  try {
    const p = t.am.start('B');
    await new Promise((r) => setImmediate(r));
    // sinxronlash tugamaguncha `claude auth login` ishga tushmaydi
    assert.deepStrictEqual(t.order, ['sync']);
    releaseSync({ synced: true, reason: 'updated' });
    const st = await p;
    assert.deepStrictEqual(t.order, ['sync', 'spawn']);
    assert.strictEqual(st.running, true);
    assert.strictEqual(st.slot, 'B');
    assert.match(t.procs[0].args.join(' '), /auth login/);
  } finally { t.cleanup(); }
});

test("sinxronlash xato bersa login BOSHLANMAYDI", async () => {
  const t = setup({ syncImpl: async () => { throw new Error('disk xato'); } });
  try {
    await assert.rejects(t.am.start('A'), /Faol hisob tokenini saqlab bo'lmadi — login boshlanmadi/);
    assert.deepStrictEqual(t.order, ['sync']);
    assert.strictEqual(t.procs.length, 0);
    assert.strictEqual(t.am.getState().running, false);
  } finally { t.cleanup(); }
});

test("bir vaqtda ikki so'rov — bitta sinxronlash, bitta login jarayoni", async () => {
  const t = setup();
  try {
    const [a, b] = await Promise.all([t.am.start('A'), t.am.start('A')]);
    assert.strictEqual(t.order.filter((x) => x === 'spawn').length, 1);
    assert.strictEqual(t.order.filter((x) => x === 'sync').length, 1);
    assert.strictEqual(a.running && b.running, true);
    // ishlab turgan login bor — qayta sinxronlanmaydi va yangi jarayon ochilmaydi
    await t.am.start('A');
    assert.strictEqual(t.procs.length, 1);
  } finally { t.cleanup(); }
});

test("bo'sh tokenli login: xato ko'rsatiladi, sessiyalar yopilmaydi", async () => {
  const t = setup({ snapshotImpl: async () => { throw new Error("Login tugadi, lekin token bo'sh — qayta urinib ko'ring"); } });
  try {
    await t.am.start('B');
    await t.finishLogin(t.procs[0]);
    const st = t.am.getState();
    assert.strictEqual(st.done, true);
    assert.strictEqual(st.success, false);
    assert.match(st.output, /token bo'sh — qayta urinib ko'ring/);
    assert.deepStrictEqual(t.evictCalls, []);
  } finally { t.cleanup(); }
});

test('yaroqli login: slot saqlanadi va sessiyalar qayta ulanadi (reauth)', async () => {
  const t = setup();
  try {
    await t.am.start('B');
    await t.finishLogin(t.procs[0]);
    const st = t.am.getState();
    assert.strictEqual(st.success, true);
    assert.deepStrictEqual(t.order, ['sync', 'spawn', 'snapshot:B']);
    assert.deepStrictEqual(t.evictCalls, ['reauth']);
  } finally { t.cleanup(); }
});
