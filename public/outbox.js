// outbox.js — send, outbox, ack, yuklash kuzatuvi
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addBubble, addSystemNote, findLine, setBusy, setLineStatus } = App;

  // `true`/`false` qaytaradi — chaqiruvchi ulanish yo'qligini bilib,
  // xabarni yo'qotmasdan navbatga qo'ya olishi uchun (pastga qarang).
  function send(obj) {
    if (App.ws && App.ws.readyState === 1) { App.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }

  // ---------------- chiquvchi xabarlar (outbox) ----------------
  //
  // MUAMMO edi: xabar yuborilganda ba'zan "generating"da qotib qolardi, F5
  // bosilsa xabar umuman ketmagan bo'lib chiqardi. Sabablar: telefondagi
  // "zombi" ulanish (`readyState === 1`, lekin `ws.send` jimgina yo'qoladi),
  // serverdan tasdiq (ack) yo'qligi, va avvalgi `offlineQueue` faqat
  // xotirada yashagani (F5 da yo'qolardi).
  //
  // Endi har bir xabar serverdan `chat_ack` olmaguncha shu yerda turadi va
  // localStorage'ga ham yoziladi (rasmlarsiz — ular katta). 5s ichida ack
  // kelmasa ulanish majburan qayta ochiladi va xabar qayta yuboriladi;
  // server bir xil `id`ni ikkinchi marta ishlamaydi (`chatHandler.js`).
  const ACK_TIMEOUT_MS = 5000;
  const MAX_RETRIES = 2;
  const OUTBOX_KEY = 'rootwebOutbox';
  const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const outbox = new Map(); // id -> entry
  // Oxirgi `session_state` qaysi loyihaniki — yangi xabar shu loyihaga
  // tegishli deb saqlanadi va faqat shu loyihaga qayta yuboriladi.
  App.sessionProjectId = null;

  function persistOutbox() {
    try {
      const list = [...outbox.values()].map((e) => ({
        id: e.id, projectId: e.projectId, text: e.payload.text, displayText: e.displayText,
        imageCount: e.imageCount, failed: e.status === 'failed', ts: e.ts,
      }));
      if (list.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
      else localStorage.removeItem(OUTBOX_KEY);
    } catch { /* localStorage to'la yoki taqiqlangan — xotirada baribir bor */ }
  }

  // F5 dan keyin: ack olmagan xabarlar tiklanadi va o'z loyihasining
  // `session_state`i kelganda avtomatik qayta yuboriladi. Rasmli xabarning
  // rasmlari saqlanmagan — u "rasm qayta biriktirilsin" deb to'xtatib
  // qo'yiladi (rasmsiz yuborish Claude'ni chalg'itishi mumkin).
  function loadOutbox() {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { list = []; }
    if (!Array.isArray(list)) return;
    const now = Date.now();
    for (const it of list) {
      if (!it || typeof it.id !== 'string' || typeof it.text !== 'string') continue;
      if (now - (it.ts || 0) > OUTBOX_MAX_AGE_MS) continue;
      const needsImages = (it.imageCount || 0) > 0;
      outbox.set(it.id, {
        id: it.id,
        projectId: it.projectId || null,
        payload: { type: 'chat', id: it.id, text: it.text, images: [] },
        displayText: it.displayText || it.text,
        imageCount: it.imageCount || 0,
        needsImages,
        status: (it.failed || needsImages) ? 'failed' : 'sending',
        retries: 0,
        timer: null,
        ts: it.ts || now,
      });
    }
    persistOutbox();
  }
  loadOutbox();

  function bubbleTextFor(entry) {
    const note = entry.imageCount ? ` [+${entry.imageCount} rasm]` : '';
    return entry.displayText + note;
  }

  // Xabarni (qayta) yuboradi. Ulanish yo'q bo'lsa 🕓 holatida qoladi va
  // keyingi `session_state`da avtomatik yuboriladi.
  //
  // ⚠️ 5s ack taymeri `ws.send()` zahoti EMAS, xabar brauzerdan to'liq
  // chiqib ketgach (`bufferedAmount === 0`) boshlanadi. Avval darhol
  // boshlanardi: rasmli xabar (bir necha MB base64) sekin mobil internetda
  // 5s'dan ko'p yuklanadi, server esa `chat_ack`ni xabar TO'LIQ kelgach
  // yuboradi — natijada yuklash yarmida `forceReconnect` bilan uzilardi,
  // qayta urinish ham uzilardi va telefondan rasm yuborib bo'lmasdi.
  function sendOutgoing(entry) {
    entry.status = 'sending';
    setLineStatus(findLine(entry.id), 'sending', true);
    clearTimeout(entry.timer);
    entry.timer = null;
    entry.ackArmed = false;
    const sock = App.ws;
    if (!send(entry.payload)) return false;
    // Qaysi soket orqali ketganini eslab qolamiz — `replayOutbox` bir
    // ulanishda ikki marta kelgan `session_state`da (ulanishdagi standart
    // loyiha + `switch_project`) bir necha MB'lik xabarni qayta yubormasin.
    entry.sentSock = sock;
    watchUpload(entry, sock);
    return true;
  }

  // 5s ack taymerini (qayta) boshlaydi.
  function armAckTimer(entry) {
    clearTimeout(entry.timer);
    entry.ackArmed = true;
    entry.timer = setTimeout(() => onAckTimeout(entry.id), ACK_TIMEOUT_MS);
  }

  // Server katta xabarni hali qabul qilyapti (`rx`, `index.js`ga qara):
  // `bufferedAmount` 0 bo'lgan bo'lsa ham ma'lumot OS buferidan sekin
  // ketayotgan bo'lishi mumkin — ack kutayotgan xabarlarning taymeri
  // uzaytiriladi va "yuklanmoqda…" saqlanadi.
  let lastRxAt = 0;
  function onServerReceiving() {
    lastRxAt = Date.now();
    for (const entry of outbox.values()) {
      if (entry.status !== 'sending') continue;
      setUploading(entry.id, true);
      if (entry.ackArmed) armAckTimer(entry);
    }
  }

  // Yuklash kuzatuvi: har 250ms `bufferedAmount`ni tekshiradi.
  //   0 bo'ldi          → hammasi yuborildi, endi 5s ack taymeri;
  //   kamayib boryapti  → yuklash davom etyapti, ulanishga tegmaymiz;
  //   15s umuman kamaymadi → haqiqiy zombi ulanish, `onAckTimeout` yo'li
  //                          (qayta ulanish, urinishlar hisobi bilan);
  //   soket almashdi    → to'xtaymiz, `replayOutbox` o'zi qayta yuboradi.
  const UPLOAD_POLL_MS = 250;
  const UPLOAD_STALL_MS = 15000;

  function setUploading(id, on) {
    const line = findLine(id);
    if (line) line.classList.toggle('uploading', !!on);
  }

  function watchUpload(entry, sock) {
    let last = sock.bufferedAmount;
    let lastProgressAt = Date.now();
    const tick = () => {
      entry.timer = null;
      if (outbox.get(entry.id) !== entry || entry.status !== 'sending' || App.ws !== sock) {
        setUploading(entry.id, false);
        return;
      }
      const buffered = sock.bufferedAmount;
      if (buffered === 0) {
        // "yuklanmoqda…" bu yerda o'chirilmaydi: server `rx` yuborib turgan
        // bo'lsa yuklash hali davom etyapti — ack kelganda o'chadi.
        if (Date.now() - lastRxAt > 2000) setUploading(entry.id, false);
        armAckTimer(entry);
        return;
      }
      if (buffered < last || lastRxAt > lastProgressAt) {
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt >= UPLOAD_STALL_MS) {
        setUploading(entry.id, false);
        onAckTimeout(entry.id);
        return;
      }
      // Buferga yangi xabar qo'shilsa qiymat o'sadi — uni yangi boshlang'ich
      // nuqta qilamiz, aks holda keyingi kamayish "progress" deb sanalmasdi.
      last = buffered;
      setUploading(entry.id, true);
      entry.timer = setTimeout(tick, UPLOAD_POLL_MS);
    };
    tick();
  }

  function onAckTimeout(id) {
    const entry = outbox.get(id);
    if (!entry || entry.status !== 'sending') return;
    entry.timer = null;
    entry.retries += 1;
    if (entry.retries > MAX_RETRIES) {
      entry.status = 'failed';
      persistOutbox();
      setLineStatus(findLine(id), 'failed', true);
      return;
    }
    // Ulanish "ochiq" ko'rinsa ham tasdiq kelmadi — zombi ulanish. Qayta
    // ulanamiz; xabar yangi `session_state` kelganda qayta yuboriladi.
    App.forceReconnect();
  }

  function markAcked(id) {
    const entry = outbox.get(id);
    if (entry) {
      clearTimeout(entry.timer);
      outbox.delete(id);
      persistOutbox();
    }
    setUploading(id, false);
    setLineStatus(findLine(id), 'acked');
  }

  function retryOutgoing(id) {
    const entry = outbox.get(id);
    if (!entry) return;
    entry.retries = 0;
    entry.needsImages = false; // "Matnni yuborish" — rasmsiz yuboriladi
    persistOutbox();
    const line = findLine(id);
    if (App.busy && line && !line.classList.contains('queued')) App.markQueued(line.querySelector('.line-content'), id);
    if (!sendOutgoing(entry)) addSystemNote("⚠️ Ulanish yo'q — internet tiklangach avtomatik yuboriladi.");
    setBusy(true);
  }

  function dropOutgoing(id) {
    const entry = outbox.get(id);
    if (entry) clearTimeout(entry.timer);
    outbox.delete(id);
    persistOutbox();
    const line = findLine(id);
    if (line) line.remove();
  }

  // `session_state` tarixni chizib bo'lgach chaqiriladi: shu loyihaning ack
  // olmagan xabarlari tarixda bo'lsa (demak serverga yetgan, faqat ack
  // yo'qolgan) — outbox'dan olib tashlanadi; bo'lmasa ekranga qayta
  // chiziladi (DOM endigina tozalangan) va qayta yuboriladi.
  function replayOutbox(projectId, historyIds) {
    let resent = false;
    for (const entry of [...outbox.values()]) {
      if (entry.projectId && entry.projectId !== projectId) continue;
      if (!entry.projectId) entry.projectId = projectId;
      if (historyIds.has(entry.id)) {
        clearTimeout(entry.timer);
        outbox.delete(entry.id);
        continue;
      }
      if (!findLine(entry.id)) {
        addBubble('user', bubbleTextFor(entry), null, { msgId: entry.id, status: entry.status, raw: entry.payload.text });
      }
      if (entry.status === 'sending' && entry.sentSock && entry.sentSock === App.ws) {
        // Shu ulanish orqali allaqachon yuborilgan va hali kutilmoqda —
        // faqat holatini qayta ko'rsatamiz.
        setLineStatus(findLine(entry.id), 'sending', true);
        resent = true;
      } else if (entry.status !== 'failed') {
        if (App.busy) App.markQueued(findLine(entry.id).querySelector('.line-content'), entry.id);
        sendOutgoing(entry);
        resent = true;
      }
    }
    persistOutbox();
    return resent;
  }

  Object.assign(App, { send, outbox, persistOutbox, sendOutgoing, onServerReceiving, markAcked, retryOutgoing, dropOutgoing, replayOutbox });
})();
