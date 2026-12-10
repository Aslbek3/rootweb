// bots.js — botlar (PM2), polling
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addSystemNote, botListEl, confirmDialog, escapeHtml, fetchProjects, statusRefreshBtn } = App;

  // ---------------- botlar (PM2) ----------------

  const PM2_STATUS_LABEL = { online: 'ishlayapti', stopped: "to'xtatilgan", errored: 'xato', stopping: "to'xtamoqda", launching: 'ishga tushmoqda' };

  // Birlik qisqartmalari: avval `s` bitta funksiya ichida HAM soniya, HAM
  // soat ma'nosida ishlatilardi — "45s" 45 soniya, "3s" esa 3 soat edi.
  // Endi soniya `son`, daqiqa `daq`, soat `soat`, kun `kun`.
  function formatUptime(ts) {
    if (!ts) return '';
    const sec = Math.floor((Date.now() - ts) / 1000);
    if (sec < 60) return `${sec} son`;
    if (sec < 3600) return `${Math.floor(sec / 60)} daq`;
    if (sec < 86400) return `${Math.floor(sec / 3600)} soat`;
    return `${Math.floor(sec / 86400)} kun`;
  }

  function formatMem(bytes) {
    if (!bytes) return '0M';
    return (bytes / 1024 / 1024).toFixed(0) + 'M';
  }

  async function loadBotList() {
    try {
      const res = await fetch('/api/pm2/list');
      const data = await res.json();
      if (!res.ok) { botListEl.innerHTML = `<div class="empty-hint">⚠️ ${escapeHtml(data.error || 'Xatolik')}</div>`; return; }
      renderBotList(data.processes || []);
      App.updatePm2Badge(data.processes || []);
    } catch {
      botListEl.innerHTML = '<div class="empty-hint">Serverga ulanib bo\'lmadi</div>';
    }
  }

  // ---------------- polling (faqat sahifa ko'rinib turganda) ----------------
  // `*Wanted` — tab/drawer holati bo'yicha polling KERAKMI; taymerning
  // o'zi esa faqat sahifa ko'rinib turganda ishlaydi. Avval telefon
  // qulflangan yoki ilova fonda bo'lsa ham har 5s loyihalar, 5s holat
  // (24 soatlik journalctl!) va 12s botlar so'ralardi — batareya, trafik va
  // server yuklamasi behuda ketardi.
  const PROJECTS_POLL_MS = 10000;
  const BOT_POLL_MS = 12000;
  const STATUS_POLL_MS = 15000;
  let projectsPollTimer = null;
  let botPollWanted = false;
  let statusPollWanted = false;

  function startProjectsPolling() {
    if (projectsPollTimer) clearInterval(projectsPollTimer);
    projectsPollTimer = document.hidden ? null : setInterval(fetchProjects, PROJECTS_POLL_MS);
  }

  function startBotPolling() {
    botPollWanted = true;
    if (App.botPollTimer) clearInterval(App.botPollTimer);
    App.botPollTimer = document.hidden ? null : setInterval(loadBotList, BOT_POLL_MS);
  }

  function stopBotPolling() {
    botPollWanted = false;
    if (App.botPollTimer) { clearInterval(App.botPollTimer); App.botPollTimer = null; }
  }

  // VPS holati (protsessor/xotira/disk/xavfsizlik) — Claude'siz, to'g'ridan-to'g'ri
  // o'qiladi (0 token sarflanadi), shuning uchun "botlar" tabi bilan bir xil
  // naqshda avtomatik yangilanadi: faqat shu tab ko'rinib turganda (15s),
  // drawer yopilsa yoki boshqa tabga o'tilsa to'xtaydi.
  function startStatusPolling() {
    statusPollWanted = true;
    if (App.statusPollTimer) clearInterval(App.statusPollTimer);
    App.statusPollTimer = document.hidden ? null : setInterval(() => App.loadStatus(true), STATUS_POLL_MS);
  }

  function stopStatusPolling() {
    statusPollWanted = false;
    if (App.statusPollTimer) { clearInterval(App.statusPollTimer); App.statusPollTimer = null; }
  }

  // Sahifa yashirinsa — barcha taymerlar to'xtaydi (kerakligi eslab
  // qolinadi); qaytganda — darhol bir marta yangilanib, qayta boshlanadi.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (projectsPollTimer) { clearInterval(projectsPollTimer); projectsPollTimer = null; }
      if (App.botPollTimer) { clearInterval(App.botPollTimer); App.botPollTimer = null; }
      if (App.statusPollTimer) { clearInterval(App.statusPollTimer); App.statusPollTimer = null; }
      return;
    }
    fetchProjects();
    startProjectsPolling();
    if (botPollWanted) { loadBotList(); startBotPolling(); }
    if (statusPollWanted) { App.loadStatus(true); startStatusPolling(); }
  });

  // Qo'lda "hozir yangilash" — avtomatik yangilanishni (15s) kutmasdan.
  if (statusRefreshBtn) {
    statusRefreshBtn.addEventListener('click', () => {
      statusRefreshBtn.classList.add('spin');
      App.loadStatus(false).finally(() => statusRefreshBtn.classList.remove('spin'));
    });
  }

  // Restart soni shu chegaradan oshsa ogohlantiramiz. Avval bu shunchaki
  // raqam edi va ko'zga tashlanmasdi — natijada `zayafka-bot`ning 139 ta
  // restarti (boshqalarda 2-13) oylab sezilmay ketishi mumkin edi.
  const RESTART_WARN = 25;
  const RESTART_ALERT = 60;

  // Uptime juda qisqa + restart ko'p bo'lsa — bu crash-loop alomati:
  // jarayon ko'tarilyapti, yiqilyapti va PM2 uni qayta ko'taryapti.
  function restartSeverity(p) {
    const restarts = p.restarts || 0;
    const upSec = p.uptime ? (Date.now() - p.uptime) / 1000 : Infinity;
    if (restarts >= RESTART_ALERT || (restarts >= RESTART_WARN && upSec < 300)) return 'alert';
    if (restarts >= RESTART_WARN) return 'warn';
    return '';
  }

  function renderBotList(processes) {
    botListEl.innerHTML = '';
    if (!processes.length) {
      botListEl.innerHTML = '<div class="empty-hint">PM2 jarayoni topilmadi.</div>';
      return;
    }
    // Muammolilar tepaga: xato/to'xtagan, keyin ko'p restart bo'lganlar.
    const ordered = processes.slice().sort((a, b) => {
      const rank = (p) => (p.status !== 'online' ? 0 : (restartSeverity(p) ? 1 : 2));
      return rank(a) - rank(b);
    });
    for (const p of ordered) {
      const row = document.createElement('div');
      const sev = restartSeverity(p);
      row.className = 'bot-row' + (sev ? ` restart-${sev}` : '');
      const statusClass = p.status === 'online' ? 'ok' : (p.status === 'errored' ? 'error' : 'warn');
      row.innerHTML = `
        <div class="bot-main">
          <span class="bot-dot ${statusClass}"></span>
          <span class="bot-name"></span>
          <span class="bot-ns"></span>
        </div>
        <div class="bot-meta">
          <span>${escapeHtml(PM2_STATUS_LABEL[p.status] || p.status || '?')}</span>
          <span>CPU ${p.cpu ?? 0}%</span>
          <span>${formatMem(p.memory)}</span>
          <span class="bot-restarts${sev ? ' ' + sev : ''}" ${sev ? `title="Ko'p qayta ishga tushgan — crash-loop bo'lishi mumkin"` : ''}>↻ ${p.restarts ?? 0}</span>
          <span>${formatUptime(p.uptime)}</span>
        </div>
        ${sev === 'alert' ? '<div class="bot-warning">⚠️ Tez-tez qayta ishga tushyapti — loglarni tekshiring</div>' : ''}
        <div class="bot-actions">
          <button type="button" class="bot-chat-btn" title="Shu bot bilan suhbat">💬 suhbat</button>
          <button type="button" class="bot-logs-btn" title="Loglar">loglar</button>
          <button type="button" class="bot-restart-btn" title="Restart">restart</button>
          <button type="button" class="bot-stop-btn" title="To'xtatish">to'xtatish</button>
        </div>`;
      row.querySelector('.bot-name').textContent = p.name;
      // Qaysi PM2 muhitiga tegishli (poster, rasm, tgbots...) — root'niki belgisiz.
      row.querySelector('.bot-ns').textContent = p.owner && p.owner !== 'root' && p.owner !== 'self'
        ? `(${p.owner})`
        : (p.namespace && p.namespace !== 'default' ? `(${p.namespace})` : '');
      row.querySelector('.bot-restart-btn').addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: `"${p.name}" ni qayta ishga tushirish`,
          message: "Jarayon bir necha soniyaga to'xtaydi, keyin o'zi ko'tariladi.",
          confirmText: 'Restart',
        });
        if (!ok) return;
        await pm2Action(p.name, 'restart');
      });
      row.querySelector('.bot-stop-btn').addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: `"${p.name}" ni to'xtatish`,
          message: "Jarayon TO'XTATILADI va qo'lda qayta ishga tushirmaguningizcha ishlamaydi.",
          confirmText: "To'xtatish",
          danger: true,
        });
        if (!ok) return;
        await pm2Action(p.name, 'stop');
      });
      row.querySelector('.bot-chat-btn').addEventListener('click', () => App.openBotChat(p));
      row.querySelector('.bot-logs-btn').addEventListener('click', () => App.showBotLogs(p.name));
      botListEl.appendChild(row);
    }
  }

  async function pm2Action(name, action) {
    try {
      const res = await fetch(`/api/pm2/${encodeURIComponent(name)}/${action}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Xatolik')); return; }
      loadBotList();
    } catch {
      addSystemNote("⚠️ Serverga ulanib bo'lmadi");
    }
  }

  Object.assign(App, { PM2_STATUS_LABEL, loadBotList, startProjectsPolling, startBotPolling, stopBotPolling, startStatusPolling, stopStatusPolling });
})();
