// sessionManager + pendingEvict ulanishi: hisob almashtirilganda band
// sessiya navbati TO'LIQ tugagach yopiladi.
//
// Haqiqiy server/data fayllariga tegmaslik uchun server/*.js vaqtinchalik
// papkaga ko'chiriladi va SDK (hamda zod) soxtasi bilan almashtiriladi —
// hech qanday `claude` jarayoni ochilmaydi, token ishlatilmaydi.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-sess-test-'));
process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude-config');
const srvDir = path.join(root, 'server');
fs.mkdirSync(path.join(srvDir, 'data'), { recursive: true });
for (const f of fs.readdirSync(path.join(__dirname, '..', 'server'))) {
  if (f.endsWith('.js')) fs.copyFileSync(path.join(__dirname, '..', 'server', f), path.join(srvDir, f));
}

// --- soxta paketlar ---
const nm = path.join(root, 'node_modules');
fs.mkdirSync(path.join(nm, '@anthropic-ai', 'claude-agent-sdk'), { recursive: true });
fs.mkdirSync(path.join(nm, 'zod'), { recursive: true });
fs.writeFileSync(path.join(nm, 'zod', 'index.js'), `
const chain = () => new Proxy(function () {}, { get: () => chain, apply: () => chain() });
module.exports = { z: chain() };
`);
fs.writeFileSync(path.join(nm, '@anthropic-ai', 'claude-agent-sdk', 'index.js'), `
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
`);

const sdk = require(path.join(nm, '@anthropic-ai', 'claude-agent-sdk'));
const sm = require(path.join(srvDir, 'sessionManager.js'));
const tick = () => new Promise((r) => setTimeout(r, 20));
const result = { type: 'result', is_error: false };

// `test.after` emas: sessions_meta.json'ning kechiktirilgan yozuvi papkani
// qayta yaratib qo'yardi. 'exit'dan keyin hech narsa yozilmaydi.
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));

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

