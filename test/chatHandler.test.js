const test = require('node:test');
const assert = require('node:assert');
const { handleChat, createSeenStore, sanitizeImages, MAX_SEEN_IDS } = require('../server/chatHandler');

// Soxta sessiya — SDK'siz. `pushUserMessage` chaqiruvlarini yozib boradi.
function fakeSession(projectId, { dead = false, historyIds = [] } = {}) {
  const pushed = [];
  return {
    projectId,
    pushed,
    isDead: () => dead,
    hasMessageId: (id) => historyIds.includes(id),
    pushUserMessage(text, images, id) { pushed.push({ text, images, id }); },
  };
}

function makeCtx(session, { onReattach } = {}) {
  const sent = [];
  const ctx = {
    current: session,
    sent,
    seen: createSeenStore(),
    reattachCount: 0,
    getSession: () => ctx.current,
    reattach: () => {
      ctx.reattachCount += 1;
      ctx.current = onReattach ? onReattach() : fakeSession(session.projectId);
      return ctx.current;
    },
    send: (obj) => sent.push(obj),
  };
  return ctx;
}

test('chat qabul qilinganda yuboruvchiga chat_ack yuboriladi', () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  const r = handleChat({ type: 'chat', id: 'm-1', text: 'salom' }, ctx);
  assert.strictEqual(r, 'accepted');
  assert.strictEqual(s.pushed.length, 1);
  assert.deepStrictEqual(s.pushed[0], { text: 'salom', images: [], id: 'm-1' });
  assert.deepStrictEqual(ctx.sent, [{ type: 'chat_ack', id: 'm-1' }]);
});

test('bir xil id ikkinchi marta kelsa qayta ishlanmaydi, faqat ack qaytadi', () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  handleChat({ type: 'chat', id: 'm-dup', text: 'rm -rf build' }, ctx);
  const r = handleChat({ type: 'chat', id: 'm-dup', text: 'rm -rf build' }, ctx);
  assert.strictEqual(r, 'duplicate');
  assert.strictEqual(s.pushed.length, 1, 'Claude buyruqni ikki marta olmasligi kerak');
  assert.deepStrictEqual(ctx.sent[1], { type: 'chat_ack', id: 'm-dup', duplicate: true });
});

test('server restartidan keyin ham dublikat aniqlanadi (sessiya tarixi orqali)', () => {
  // Xotiradagi to'plam bo'sh (restart), lekin diskdan tiklangan tarixda bor.
  const s = fakeSession('p1', { historyIds: ['m-old'] });
  const ctx = makeCtx(s);
  const r = handleChat({ type: 'chat', id: 'm-old', text: 'salom' }, ctx);
  assert.strictEqual(r, 'duplicate');
  assert.strictEqual(s.pushed.length, 0);
  assert.strictEqual(ctx.sent[0].type, 'chat_ack');
});

test("o'lik sessiyada xabar yangi sessiyaga ketadi", () => {
  const dead = fakeSession('p1', { dead: true });
  const fresh = fakeSession('p1');
  const ctx = makeCtx(dead, { onReattach: () => fresh });
  const r = handleChat({ type: 'chat', id: 'm-2', text: 'davom et' }, ctx);
  assert.strictEqual(r, 'accepted');
  assert.strictEqual(ctx.reattachCount, 1);
  assert.strictEqual(dead.pushed.length, 0, "o'lik navbatga hech narsa tushmasligi kerak");
  assert.strictEqual(fresh.pushed.length, 1);
  assert.strictEqual(fresh.pushed[0].id, 'm-2');
  assert.strictEqual(ctx.current, fresh);
  assert.deepStrictEqual(ctx.sent.at(-1), { type: 'chat_ack', id: 'm-2' });
});

test("tirik sessiyada qayta ulanish qilinmaydi", () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  handleChat({ type: 'chat', id: 'm-3', text: 'x' }, ctx);
  assert.strictEqual(ctx.reattachCount, 0);
});

test("o'lik sessiyada dublikat kelsa yangi sessiya ochilmaydi, faqat ack", () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  handleChat({ type: 'chat', id: 'm-4', text: 'x' }, ctx);
  ctx.current = fakeSession('p1', { dead: true });
  const r = handleChat({ type: 'chat', id: 'm-4', text: 'x' }, ctx);
  assert.strictEqual(r, 'duplicate');
  assert.strictEqual(ctx.reattachCount, 0);
});

test("bo'sh xabar ishlanmaydi, lekin ack qaytadi (klient qayta yubormasin)", () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  const r = handleChat({ type: 'chat', id: 'm-5', text: '   ' }, ctx);
  assert.strictEqual(r, 'empty');
  assert.strictEqual(s.pushed.length, 0);
  assert.deepStrictEqual(ctx.sent, [{ type: 'chat_ack', id: 'm-5' }]);
});

test("id'siz (eski klient) xabar ham ishlanadi, ack yuborilmaydi", () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  const r = handleChat({ type: 'chat', text: 'salom' }, ctx);
  assert.strictEqual(r, 'accepted');
  assert.strictEqual(s.pushed.length, 1);
  assert.strictEqual(ctx.sent.length, 0);
});

test('matn satr bo\'lmasa e\'tiborsiz qoldiriladi', () => {
  const s = fakeSession('p1');
  const ctx = makeCtx(s);
  assert.strictEqual(handleChat({ type: 'chat', id: 'm-6', text: 42 }, ctx), 'ignored');
  assert.strictEqual(s.pushed.length, 0);
});

test('dublikat tekshiruvi loyiha bo\'yicha alohida', () => {
  const seen = createSeenStore();
  seen.add('p1', 'a');
  assert.strictEqual(seen.has('p1', 'a'), true);
  assert.strictEqual(seen.has('p2', 'a'), false);
});

test(`seen to'plami oxirgi ${MAX_SEEN_IDS} ta id'ni saqlaydi`, () => {
  const seen = createSeenStore();
  for (let i = 0; i < MAX_SEEN_IDS + 50; i += 1) seen.add('p', `id-${i}`);
  assert.strictEqual(seen.size('p'), MAX_SEEN_IDS);
  assert.strictEqual(seen.has('p', 'id-0'), false);
  assert.strictEqual(seen.has('p', `id-${MAX_SEEN_IDS + 49}`), true);
});

test('rasmlar: faqat image/*, 6 tagacha', () => {
  const ok = { mediaType: 'image/png', data: 'AAAA' };
  const list = [...Array(10)].map(() => ok).concat([{ mediaType: 'text/plain', data: 'x' }, null]);
  assert.strictEqual(sanitizeImages(list).length, 6);
  assert.deepStrictEqual(sanitizeImages([{ mediaType: 'text/html', data: 'x' }]), []);
  assert.deepStrictEqual(sanitizeImages('yo\'q'), []);
});
