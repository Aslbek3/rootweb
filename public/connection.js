// connection.js — WebSocket ulanish, heartbeat, qayta ulanish
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { NON_ACTIVITY_EVENTS, send, statusDot } = App;

  // ---------------- ulanish va heartbeat ----------------
  //
  // Klient har 20s'da `{type:'ping'}` yuboradi; 8s ichida javob (yoki
  // umuman istalgan server xabari) kelmasa ulanish o'lik deb hisoblanadi
  // va majburan qayta ochiladi. Ilova fonga ketib qaytganda yoki internet
  // tiklanganda tekshiruv DARHOL qilinadi — aynan shu paytlarda zombi
  // ulanish eng ko'p uchraydi. Server o'zi ham 25s'da protokol ping'ini
  // yuboradi (`index.js`).
  const PING_INTERVAL_MS = 20000;
  const PONG_TIMEOUT_MS = 8000;
  let pongTimer = null;
  let reconnectTimer = null;

  function checkAlive() {
    if (!App.ws || App.ws.readyState !== 1) return;
    if (pongTimer) return; // allaqachon javob kutilmoqda
    // Katta xabar (rasm) yuklanayotgan bo'lsa ping uning ORTIDA navbatda
    // turadi va pong 8s ichida qaytmaydi — yuklash noto'g'ri uzilardi.
    // Bu paytda ulanish tirikligini `watchUpload` (bufferedAmount
    // kamayishi) kuzatadi.
    if (App.ws.bufferedAmount > 0) return;
    send({ type: 'ping' });
    pongTimer = setTimeout(() => {
      pongTimer = null;
      forceReconnect();
    }, PONG_TIMEOUT_MS);
  }
  setInterval(checkAlive, PING_INTERVAL_MS);

  // Eski ulanishni tashlab, DARHOL yangisini ochadi. Eski soketning `close`
  // hodisasini kutmaymiz: o'lik ulanishda `close()`ning yopilish
  // handshake'i uzoq osilib qolishi mumkin.
  function forceReconnect() {
    clearTimeout(pongTimer);
    pongTimer = null;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    const old = App.ws;
    App.ws = null;
    if (old) { try { old.close(); } catch { /* noop */ } }
    statusDot.className = 'status-dot';
    connect();
  }

  function onBackToLife() {
    if (!App.ws || App.ws.readyState === 2 || App.ws.readyState === 3) {
      forceReconnect();
    } else if (App.ws.readyState === 1) {
      checkAlive();
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onBackToLife();
  });
  window.addEventListener('online', onBackToLife);

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/ws`);
    App.ws = sock;

    sock.addEventListener('open', () => {
      if (App.ws !== sock) return;
      App.reconnectDelay = 1000;
      statusDot.className = 'status-dot connected';
      // ⚠️ Avval YO'Q edi: server HAR BIR yangi ulanishda (shu jumladan
      // qayta ulanishda) avtomatik "eng oxirgi ishlatilgan loyiha"ga
      // ulardi (`index.js`dagi `attachToProject(projects.list()[0])`) —
      // siz qaysi chatda turgan bo'lsangiz ham emas. Natijada tarmoq
      // uzilib-qayta ulanganda chat sababsiz BOSHQA loyihaga sakrab
      // o'tardi. Endi qayta ulanishda (`activeProjectId` allaqachon
      // ma'lum bo'lsa) darhol o'sha loyihaga qaytib so'raymiz.
      if (App.activeProjectId) send({ type: 'switch_project', id: App.activeProjectId });
      // Yuborilmay qolgan xabarlar bu yerda EMAS, `session_state` kelganda
      // qayta yuboriladi (`replayOutbox`): shunda ular to'g'ri loyihaga va
      // ekrandagi tarix bilan solishtirilgan holda ketadi.
    });

    sock.addEventListener('close', () => {
      // Eskirgan soket (forceReconnect allaqachon yangisini ochgan) —
      // ikkinchi qayta ulanishni rejalashtirmaymiz.
      if (App.ws !== sock) return;
      statusDot.className = 'status-dot';
      clearTimeout(pongTimer);
      pongTimer = null;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, App.reconnectDelay);
      App.reconnectDelay = Math.min(App.reconnectDelay * 1.6, 15000);
    });

    sock.addEventListener('error', () => { try { sock.close(); } catch { /* noop */ } });

    sock.addEventListener('message', (ev) => {
      if (App.ws !== sock) return;
      // Istalgan server xabari — ulanish tirik.
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!NON_ACTIVITY_EVENTS.has(msg.type)) App.lastActivityAt = Date.now();
      App.handleMessage(msg);
      if (App.PROJECT_STATE_EVENTS.has(msg.type)) App.scheduleProjectsRefresh();
    });
  }

  Object.assign(App, { forceReconnect, connect });
})();
