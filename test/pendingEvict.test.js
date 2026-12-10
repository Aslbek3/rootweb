// Hisob almashtirilganda band sessiyalarni navbati tugagach yopish.
const test = require('node:test');
const assert = require('node:assert');
const { createPendingEvict } = require('../server/pendingEvict');

// Soxta sessiyalar: `busy` bo'lsa evict rad etiladi (sessionManager qoidasi).
function setup() {
  const sessions = new Map();
  const evicted = [];
  const pe = createPendingEvict({
    get: (id) => sessions.get(id),
    isIdle: (s) => !s.busy && !s.turns,
    evict: (id, reason) => {
      const s = sessions.get(id);
      if (!s || s.busy) return false;
      sessions.delete(id);
      evicted.push({ id, reason });
      pe.forget(id);
      return true;
    },
  });
  const add = (id, busy = false, turns = 0) => { const s = { id, busy, turns }; sessions.set(id, s); return s; };
  return { sessions, evicted, pe, add };
}

test("bo'sh sessiyalar darhol yopiladi, band sessiyalar belgilanadi", () => {
  const t = setup();
  t.add('p1');
  t.add('p2', true);
  t.add('p3', true);
  const r = t.pe.evictAll([...t.sessions.keys()], 'account_switch');
  assert.deepStrictEqual(r, { evicted: 1, skipped: 2 });
  assert.deepStrictEqual(t.evicted.map((e) => e.id), ['p1']);
  assert.strictEqual(t.pe.count(), 2);
  assert.ok(t.pe.has('p2') && t.pe.has('p3'));
});

test('band sessiya navbati tugagach yopiladi (sabab: _deferred)', () => {
  const t = setup();
  const s = t.add('p1', true);
  t.pe.evictAll(['p1'], 'reauth');
  // hali band — yopilmaydi
  assert.strictEqual(t.pe.onIdle('p1'), false);
  assert.strictEqual(t.sessions.has('p1'), true);
  // bitta natija keldi, lekin navbatda yana bitta navbat bor — yopilmaydi
  s.busy = false; s.turns = 1;
  assert.strictEqual(t.pe.onIdle('p1'), false);
  assert.strictEqual(t.pe.count(), 1);
  // navbat to'liq tugadi
  s.turns = 0;
  assert.strictEqual(t.pe.onIdle('p1'), true);
  assert.strictEqual(t.sessions.has('p1'), false);
  assert.deepStrictEqual(t.evicted, [{ id: 'p1', reason: 'reauth_deferred' }]);
  assert.strictEqual(t.pe.count(), 0);
});

test('belgisiz sessiya navbat tugaganda yopilmaydi', () => {
  const t = setup();
  t.add('p1');
  assert.strictEqual(t.pe.onIdle('p1'), false);
  assert.strictEqual(t.sessions.has('p1'), true);
});

test("belgi sessiya obyektiga bog'langan: o'rniga ochilgan YANGI sessiya yopilmaydi", () => {
  const t = setup();
  t.add('p1', true);
  t.pe.evictAll(['p1'], 'account_switch');
  // eski sessiya boshqa yo'l bilan o'ldi, shu loyiha uchun yangisi ochildi
  t.sessions.delete('p1');
  t.add('p1');
  assert.strictEqual(t.pe.has('p1'), false);
  assert.strictEqual(t.pe.onIdle('p1'), false);
  assert.strictEqual(t.sessions.has('p1'), true);
  assert.strictEqual(t.pe.count(), 0);
});

test("boshqa yo'l bilan (idle sweep) yopilgan belgili sessiya sanoqdan chiqadi", () => {
  const t = setup();
  const s = t.add('p1', true);
  t.pe.evictAll(['p1'], 'account_switch');
  s.busy = false;
  t.sessions.delete('p1');
  assert.strictEqual(t.pe.count(), 0);
});
