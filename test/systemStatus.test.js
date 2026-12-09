const test = require('node:test');
const assert = require('node:assert');
const { cached } = require('../server/systemStatus');

test("cached: TTL ichida qayta chaqirilmaydi", async () => {
  let calls = 0;
  const fn = cached(async () => { calls += 1; return calls; }, 60000);
  assert.strictEqual(await fn(), 1);
  assert.strictEqual(await fn(), 1);
  assert.strictEqual(calls, 1);
});

test("cached: bir vaqtdagi chaqiruvlar bitta jarayonni baham ko'radi", async () => {
  let calls = 0;
  let release;
  const fn = cached(() => { calls += 1; return new Promise((r) => { release = r; }); }, 60000);
  const a = fn();
  const b = fn();
  release('ok');
  assert.deepStrictEqual(await Promise.all([a, b]), ['ok', 'ok']);
  assert.strictEqual(calls, 1);
});

test("cached: TTL o'tgach yangidan o'qiydi", async () => {
  let calls = 0;
  const fn = cached(async () => { calls += 1; return calls; }, 20);
  await fn();
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(await fn(), 2);
});

test("cached: xato keshlanmaydi", async () => {
  let calls = 0;
  const fn = cached(async () => { calls += 1; if (calls === 1) throw new Error('x'); return 'ok'; }, 60000);
  await assert.rejects(fn());
  assert.strictEqual(await fn(), 'ok');
});
