// Klientdan kelgan `{type:'chat'}` xabarini qabul qilish mantig'i.
//
// `index.js`dagi WS handleridan ataylab ajratilgan: bu yerda SDK ham, tarmoq
// ham yo'q — faqat qaror qabul qilish (dublikatmi? sessiya o'likmi? ack
// yuborish). Shuning uchun `test/chatHandler.test.js` uni soxta sessiya
// obyektlari bilan to'g'ridan-to'g'ri sinay oladi.
//
// Oqim (2026-12 "xabar yetib bordimi?" tuzatishi):
//   1. klient har xabarga `id` beradi;
//   2. server xabarni olishi bilan yuboruvchiga `{type:'chat_ack', id}`
//      qaytaradi — klient ✓ belgisini qo'yadi. 5s ichida ack kelmasa klient
//      ulanishni qayta ochib, xabarni QAYTA yuboradi;
//   3. shuning uchun bir xil `id` ikkinchi marta kelishi mumkin — bunday
//      xabar qayta ishlanmaydi, faqat ack qaytariladi (aks holda Claude bir
//      buyruqni ikki marta bajarardi);
//   4. joriy sessiya o'lgan bo'lsa (SDK oqimi xato bilan tugagan, watchdog
//      yoki close) — xabar o'lik navbatga tushib 10 daqiqa yo'qolib
//      yotmasligi uchun avval yangi sessiyaga ulanamiz.

const MAX_SEEN_IDS = 200;
const MAX_ID_LENGTH = 100;
const MAX_IMAGES = 6;
const MAX_IMAGE_B64 = 7 * 1024 * 1024; // ~5MB dekodlangan

// Loyiha bo'yicha oxirgi ~200 ta qabul qilingan xabar id'si. Modul darajasida
// — sessiya qayta yaratilsa ham (o'lik sessiya → yangi sessiya) saqlanadi.
// Server restartidan keyingi dublikatlar uchun `session.hasMessageId()`
// (diskdan tiklangan tarix) zaxira tekshiruv bo'lib xizmat qiladi.
function createSeenStore(max = MAX_SEEN_IDS) {
  const byProject = new Map(); // projectId -> { set, order }
  function bucket(projectId) {
    let b = byProject.get(projectId);
    if (!b) { b = { set: new Set(), order: [] }; byProject.set(projectId, b); }
    return b;
  }
  return {
    has(projectId, id) { return bucket(projectId).set.has(id); },
    add(projectId, id) {
      const b = bucket(projectId);
      if (b.set.has(id)) return;
      b.set.add(id);
      b.order.push(id);
      while (b.order.length > max) b.set.delete(b.order.shift());
    },
    size(projectId) { return bucket(projectId).set.size; },
  };
}

// `.slice(0, 6)` — rasm SONI ham cheklanadi. Avval faqat har bir rasmning
// hajmi tekshirilardi, soni emas: mijoz 1000 ta 7MB'lik rasm yuborsa hammasi
// xotiraga olinardi.
function sanitizeImages(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((img) => img && typeof img.data === 'string' && typeof img.mediaType === 'string'
      && img.mediaType.startsWith('image/') && img.data.length < MAX_IMAGE_B64)
    .slice(0, MAX_IMAGES);
}

function normalizeId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH ? id : null;
}

// ctx:
//   getSession()  — WS ulanishining joriy sessiyasi
//   reattach()    — joriy loyihaga qayta ulanadi (yangi sessiya), uni qaytaradi
//   send(obj)     — faqat SHU klientga yuborish
//   seen          — createSeenStore() natijasi
// Qaytaradi: 'ignored' | 'duplicate' | 'empty' | 'accepted' (testlar uchun).
function handleChat(msg, ctx) {
  if (!msg || typeof msg.text !== 'string') return 'ignored';
  const id = normalizeId(msg.id);
  const images = sanitizeImages(msg.images);
  let session = ctx.getSession();

  if (!msg.text.trim() && !images.length) {
    // Bo'sh xabar — ishlanmaydi, lekin klient abadiy qayta yubormasligi
    // uchun ack qaytaramiz.
    if (id) ctx.send({ type: 'chat_ack', id });
    return 'empty';
  }

  if (id && (ctx.seen.has(session.projectId, id)
      || (typeof session.hasMessageId === 'function' && session.hasMessageId(id)))) {
    ctx.send({ type: 'chat_ack', id, duplicate: true });
    return 'duplicate';
  }

  if (typeof session.isDead === 'function' && session.isDead()) {
    session = ctx.reattach();
  }

  if (id) ctx.seen.add(session.projectId, id);
  session.pushUserMessage(msg.text, images, id);
  if (id) ctx.send({ type: 'chat_ack', id });
  return 'accepted';
}

module.exports = { createSeenStore, sanitizeImages, handleChat, MAX_SEEN_IDS };
