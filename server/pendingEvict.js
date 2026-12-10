// Hisob almashtirilganda (yoki qayta ulanganda) band sessiyalarni KEYINROQ
// yopish.
//
// `evictAllSessions` ish bajarayotgan sessiyani yopmaydi (foydalanuvchi ishi
// yo'qolmasin) — u ESKI hisob tokeni bilan ishlashda davom etadi va CLI
// tokenni yangilasa, uni jonli credentials fayliga (endi boshqa hisobniki!)
// qayta yozib qo'yishi mumkin. Shuning uchun bunday sessiyaga "pendingEvict"
// belgisi qo'yiladi: navbati tugashi bilan (busy emas, ruxsat/savol kutmaydi,
// navbatda xabar yo'q) u yopiladi — keyingi xabar yangi hisob bilan
// ochilgan sessiyaga tushadi.
//
// Zaxira: hisoblagich biror sabab bilan 0 ga tushmasa ham, belgili sessiya
// uzoq jim tursa (`isStale`, odatda 5 daqiqa, band emas) `sweep()` uni
// majburan yopadi.
//
// Belgi sessiya OBYEKTIGA bog'lanadi (id'ga emas): sessiya boshqa yo'l bilan
// yopilib, shu loyiha uchun yangisi ochilgan bo'lsa, yangisi yopilmaydi.

function createPendingEvict({ get, isIdle, isStale = () => false, evict, log = () => {} }) {
  const pending = new Map(); // projectId -> { ref, reason, since }

  // Belgi hali amaldagi sessiyaga tegishlimi; eskirgan bo'lsa tozalanadi.
  function current(id) {
    const e = pending.get(id);
    if (!e) return null;
    if (get(id) !== e.ref) {
      pending.delete(id);
      return null;
    }
    return e;
  }

  function mark(id, reason) {
    const ref = get(id);
    if (!ref) return false;
    pending.set(id, { ref, reason, since: Date.now() });
    return true;
  }

  // Hammasini darhol yopishga urinadi; band bo'lganlari belgilanadi.
  function evictAll(ids, reason) {
    let evicted = 0;
    let skipped = 0;
    for (const id of ids) {
      if (evict(id, reason)) {
        pending.delete(id);
        evicted += 1;
      } else if (mark(id, reason)) {
        skipped += 1;
      }
    }
    return { evicted, skipped };
  }

  // Sessiya navbati tugaganda chaqiriladi. Yopilgan bo'lsa true.
  function onIdle(id) {
    const e = current(id);
    if (!e || !isIdle(e.ref)) return false;
    if (!evict(id, `${e.reason}_deferred`)) return false;
    pending.delete(id);
    log(`[sessions] ${id}: ish tugadi — yangi hisob uchun yopildi (${e.reason})`);
    return true;
  }

  // Davriy chaqiriladi: uzoq jim turgan belgili sessiyalarni majburan yopadi.
  function sweep() {
    let closed = 0;
    for (const id of [...pending.keys()]) {
      const e = current(id);
      if (!e || !isStale(e.ref)) continue;
      if (!evict(id, `${e.reason}_timeout`)) continue;
      pending.delete(id);
      closed += 1;
      log(`[sessions] ${id}: uzoq jim turdi — yangi hisob uchun majburan yopildi (${e.reason})`);
    }
    return closed;
  }

  function count() {
    for (const id of [...pending.keys()]) current(id);
    return pending.size;
  }

  return {
    evictAll,
    onIdle,
    sweep,
    count,
    has: (id) => !!current(id),
    forget: (id) => { pending.delete(id); },
  };
}

module.exports = { createPendingEvict };
