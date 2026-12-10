// sessionManager + pendingEvict ulanishi: hisob almashtirilganda band
// sessiya navbati TO'LIQ tugagach yopiladi.
//
// Haqiqiy server/data fayllariga tegmaslik uchun server/*.js vaqtinchalik
// papkaga ko'chiriladi va SDK (hamda zod) soxtasi bilan almashtiriladi —
// hech qanday `claude` jarayoni ochilmaydi, token ishlatilmaydi.
const test = require('node:test');
const assert = require('node:assert');
const { isolatedServer } = require('./helpers/isolatedServer');

// Zaxira vaqtlari test uchun qisqartiriladi (haqiqiy: 3s / 5 daqiqa / 30s).
const SETTLE_MS = 150;
const MAX_QUIET_MS = 400;
// Bu testga qo'lda boshqariladigan soxta SDK kerak: xabarlar test ichidan
// `push` qilinadi (test/fakeSdk o'zi javob qaytaradi — bu yerda emas).
const iso = isolatedServer({
  prefix: 'rw-sess-test-',
  env: {
    RESULT_SETTLE_MS: SETTLE_MS,
    PENDING_EVICT_MAX_QUIET_MS: MAX_QUIET_MS,
    PENDING_EVICT_SWEEP_MS: 50,
  },
  sdkSource: `
const queries = [];
function query({ prompt }) {
  const inbox = [];
  let wake = null;
  let closed = false;
  const received = [];
  (async () => { for await (const m of prompt) received.push(m); })().catch(() => {});
  const q = {
    received,
    get closed() { return closed; },
    push(msg) { inbox.push(msg); if (wake) { const w = wake; wake = null; w(); } },
    async *[Symbol.asyncIterator]() {
      while (!closed) {
        if (inbox.length) { yield inbox.shift(); continue; }
        await new Promise((r) => { wake = r; });
      }
    },
    close() { closed = true; if (wake) { const w = wake; wake = null; w(); } },
    interrupt: async () => {},
    supportedCommands: async () => [],
    setPermissionMode: async () => {},
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => null,
  };
  queries.push(q);
  return q;
}
module.exports = { query, queries, createSdkMcpServer: () => ({}), tool: () => ({}) };
`,
});
const root = iso.root;
const sdk = iso.sdk;
const sm = iso.require('sessionManager.js');
const tick = () => new Promise((r) => setTimeout(r, 20));
const result = { type: 'result', is_error: false };


test("band sessiya almashtirishda belgilanadi va navbati TO'LIQ tugagach yopiladi", async () => {
  const busy = sm.getOrCreateSession('p-busy', root, '', null);
  const idle = sm.getOrCreateSession('p-idle', root, '', null);
  const qBusy = sdk.queries[0];
  const qIdle = sdk.queries[1];

  busy.pushUserMessage('birinchi', [], 'm1');
  await tick();
  const r = sm.evictAllSessions('account_switch');
  assert.deepStrictEqual(r, { evicted: 1, skipped: 1 });
  assert.strictEqual(qIdle.closed, true, "bo'sh sessiya darhol yopiladi");
  assert.strictEqual(qBusy.closed, false, 'band sessiya ishini davom ettiradi');
  assert.strictEqual(sm.pendingEvictCount(), 1);

  // navbatga ikkinchi xabar qo'shildi (SDK uni allaqachon olgan)
  busy.pushUserMessage('ikkinchi', [], 'm2');
  await tick();
  assert.strictEqual(qBusy.received.length, 2);

  // birinchi navbat tugadi — lekin ikkinchisi hali ishlayapti: yopilmaydi
  qBusy.push(result);
  await tick();
  assert.strictEqual(qBusy.closed, false, 'navbatdagi ish tugamaguncha yopilmaydi');
  assert.strictEqual(sm.pendingEvictCount(), 1);

  // ikkinchi navbat tugadi — endi yopiladi
  qBusy.push(result);
  await tick();
  assert.strictEqual(qBusy.closed, true, "navbat tugagach yopildi");
  assert.strictEqual(sm.pendingEvictCount(), 0);

  // keyingi ulanish yangi sessiya (yangi hisob bilan) ochadi
  const fresh = sm.getOrCreateSession('p-busy', root, '', null);
  assert.notStrictEqual(fresh, busy);
  assert.strictEqual(sdk.queries.length, 3);
});

test('belgisiz sessiya navbat tugaganda yopilmaydi', async () => {
  const s = sm.getOrCreateSession('p-normal', root, '', null);
  const q = sdk.queries[sdk.queries.length - 1];
  s.pushUserMessage('salom', [], 'm3');
  await tick();
  q.push(result);
  await tick();
  assert.strictEqual(q.closed, false);
  assert.strictEqual(sm.getOrCreateSession('p-normal', root, '', null), s);
});


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const status = { type: 'system', subtype: 'status' };
const lastQ = () => sdk.queries[sdk.queries.length - 1];

// VPS'dagi haqiqiy SDK bilan sinaldi: 3 ta tez xabar -> SDK 2- va 3-sini
// birlashtirdi -> 2 ta result. Bu yerda eng og'ir holat: 3 push, 1 result.
test('birlashtirilgan navbat (3 push, 1 result) — jimlikdan keyin sessiya idle', async () => {
  const s = sm.getOrCreateSession('p-merged', root, '', null);
  const q = lastQ();
  s.pushUserMessage('bir', [], 'g1');
  s.pushUserMessage('ikki', [], 'g2');
  s.pushUserMessage('uch', [], 'g3');
  await tick();
  assert.strictEqual(q.received.length, 3, 'SDK uchala xabarni oldi — navbat bo\'sh');
  q.push(result);
  await tick();
  // darhol emas: birlashgan navbat hali ishlayotgan bo'lishi mumkin
  assert.strictEqual(s.isIdle(), false);
  await sleep(SETTLE_MS + 60);
  assert.strictEqual(s.isIdle(), true, 'jimlikdan keyin navbat tugagan deb hisoblandi');
  assert.strictEqual(q.closed, false, 'belgisiz sessiya yopilmaydi');
});

test('birlashtirilgan navbat: belgili sessiya jimlikdan keyin yopiladi', async () => {
  const s = sm.getOrCreateSession('p-merged-evict', root, '', null);
  const q = lastQ();
  s.pushUserMessage('bir', [], 'h1');
  s.pushUserMessage('ikki', [], 'h2');
  s.pushUserMessage('uch', [], 'h3');
  await tick();
  sm.evictAllSessions('account_switch');
  assert.strictEqual(q.closed, false);
  q.push(result);
  await sleep(SETTLE_MS + 60);
  assert.strictEqual(q.closed, true, 'navbat tugagach yopildi');
  assert.notStrictEqual(sm.getOrCreateSession('p-merged-evict', root, '', null), s);
});

test("result'dan keyin SDK xabari kelsa (birlashgan navbat ishlayapti) — yopilmaydi", async () => {
  const s = sm.getOrCreateSession('p-still', root, '', null);
  const q = lastQ();
  s.pushUserMessage('bir', [], 'k1');
  s.pushUserMessage('ikki', [], 'k2');
  s.pushUserMessage('uch', [], 'k3');
  await tick();
  sm.evictAllSessions('account_switch');
  q.push(result);
  q.push(status); // birlashgan navbat boshlandi
  await sleep(SETTLE_MS + 60);
  assert.strictEqual(q.closed, false, 'ish davom etayotgan sessiya yopilmadi');
  assert.strictEqual(s.isIdle(), false);
  // birlashgan navbatning natijasi keldi -> jimlikdan keyin yopiladi
  q.push(result);
  await sleep(SETTLE_MS + 60);
  assert.strictEqual(q.closed, true);
});

test('hisoblagich qotsa ham: uzoq jimlikdan keyin majburan yopiladi', async () => {
  const s = sm.getOrCreateSession('p-stuck', root, '', null);
  const q = lastQ();
  s.pushUserMessage('bir', [], 'n1');
  s.pushUserMessage('ikki', [], 'n2');
  await tick();
  sm.evictAllSessions('account_switch');
  q.push(result);
  q.push(status); // jimlik tekshiruvini bekor qiladi, keyin hech narsa kelmaydi
  await sleep(SETTLE_MS + 60);
  assert.strictEqual(q.closed, false);
  assert.strictEqual(s.isIdle(), false, 'hisoblagich 0 ga tushmadi');
  await sleep(MAX_QUIET_MS + 150);
  assert.strictEqual(q.closed, true, '5 daqiqalik (testda qisqa) zaxira yopdi');
  assert.strictEqual(sm.pendingEvictCount(), 0);
});
