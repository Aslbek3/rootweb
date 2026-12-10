// logs-status.js — jonli loglar, VPS holati, favqulodda
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addSystemNote, allowSshBtn, bannedList, confirmDialog, emergencyBox, escapeHtml, fileViewerContent, statusBody, unbanForm, unbanIpInput } = App;

  // ---------------- jonli loglar ----------------
  // Avval loglar bir marta olinardi va statik turardi: bot xatosini
  // kuzatayotganda "loglar" tugmasini qayta-qayta bosish kerak edi.
  // Endi "jonli" rejimida yangi qatorlar o'zi kelib turadi (SSE).
  App.logStream = null;

  function stopLogStream() {
    if (App.logStream) {
      App.logStream.close();
      App.logStream = null;
    }
    if (App.liveLogBtn) App.liveLogBtn.classList.remove('on');
  }

  App.liveLogBtn = null;

  const LOG_MAX_CHARS = 200000;
  let logChars = 0;
  let logPending = [];
  let logPendingChars = 0;
  let logFlushScheduled = false;

  function flushLogChunks() {
    logFlushScheduled = false;
    if (!logPending.length) return;
    // Foydalanuvchi yuqoriga chiqib o'qiyotgan bo'lsa pastga tortmaymiz.
    const atBottom = fileViewerContent.scrollHeight - fileViewerContent.scrollTop
      - fileViewerContent.clientHeight < 60;
    const text = logPending.join('');
    logPending = [];
    logPendingChars = 0;
    fileViewerContent.appendChild(document.createTextNode(text));
    logChars += text.length;
    // Cheksiz o'smasin — eng eski node'lar tashlanadi (oxirgisi qoladi).
    while (logChars > LOG_MAX_CHARS && fileViewerContent.firstChild
      && fileViewerContent.firstChild !== fileViewerContent.lastChild) {
      const old = fileViewerContent.firstChild;
      logChars -= (old.textContent || '').length;
      old.remove();
    }
    if (atBottom) fileViewerContent.scrollTop = fileViewerContent.scrollHeight;
  }

  function startLogStream(name) {
    stopLogStream();
    // Oqim ochilganda mavjud matn saqlanadi, yangi qatorlar ustiga qo'shiladi.
    App.logStream = new EventSource(`/api/pm2/${encodeURIComponent(name)}/logs/stream`);
    App.liveLogBtn.classList.add('on');

    // ⚠️ Avval har bo'lakda `textContent += chunk` qilinardi: butun matn
    // (200KB gacha) har safar qayta o'qilib, qayta parse qilinib, qayta
    // layout bo'lardi — tez log oqimida telefon qotardi. Endi bo'laklar
    // yig'iladi va bir kadrda (`requestAnimationFrame`) bitta matn
    // node'i sifatida qo'shiladi; 200KB dan oshsa eng eski node'lar
    // o'chiriladi (butun matnni qayta yozmasdan).
    logChars = fileViewerContent.textContent.length;
    logPending = [];
    logPendingChars = 0;
    App.logStream.onmessage = (e) => {
      let chunk;
      try { chunk = JSON.parse(e.data); } catch { return; }
      if (typeof chunk !== 'string' || !chunk) return;
      logPending.push(chunk);
      logPendingChars += chunk.length;
      // Sahifa yashirin bo'lsa rAF ishlamaydi — kutayotgan bo'laklar ham
      // chegaradan oshmasin.
      while (logPendingChars > LOG_MAX_CHARS && logPending.length > 1) {
        logPendingChars -= logPending.shift().length;
      }
      if (!logFlushScheduled) {
        logFlushScheduled = true;
        requestAnimationFrame(flushLogChunks);
      }
    };
    App.logStream.addEventListener('error', () => {
      // Server xatosi yoki ulanish uzilishi — EventSource o'zi qayta ulanadi,
      // lekin foydalanuvchiga holatni ko'rsatib qo'yamiz.
      if (App.liveLogBtn) App.liveLogBtn.classList.remove('on');
    });
    App.logStream.addEventListener('end', () => stopLogStream());
  }



  // ================= VPS holati va favqulodda amallar =================
  //
  // Nega bu Claude orqali emas: "hujum bo'ldimi", "yuklama qanday",
  // "disk to'lmadimi" — deterministik savollar. Claude'dan so'ralganda u
  // 5-10 buyruq ishga tushiradi, natijalar kontekstga tushadi va sessiya
  // oxirigacha har navbatda qayta yuboriladi. Bu yerda: bir so'rov, 0 token.
  //
  // Favqulodda amallar ayniqsa muhim: fail2ban/UFW ga tushib qolgan paytda
  // Claude sekin bo'lishi yoki limitga urilishi mumkin — chiqish yo'li
  // AI'ga bog'liq bo'lmasligi kerak.

  function fmtUptime(sec) {
    if (!sec) return '—';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    if (d) return `${d} kun ${h} soat`;
    const m = Math.floor((sec % 3600) / 60);
    return h ? `${h} soat ${m} daq` : `${m} daq`;
  }

  // Foizga qarab rang: 0-69 normal, 70-89 ogohlantirish, 90+ xavfli.
  function pctTier(pct) {
    if (pct == null) return '';
    if (pct >= 90) return 'critical';
    if (pct >= 70) return 'warning';
    return '';
  }

  function statusBar(label, pct, detail) {
    const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    return `
      <div class="rl-row">
        <div class="rl-label-row"><span class="rl-name">${escapeHtml(label)}</span><span class="rl-pct">${pct == null ? '—' : p + '%'}</span></div>
        <div class="rl-track"><div class="rl-fill ${pctTier(pct)}" style="width:${p}%"></div></div>
        <div class="rl-reset">${escapeHtml(detail || '')}</div>
      </div>`;
  }

  // `silent` — avtomatik (fon) yangilanishda `true`: raqamlarni "Yuklanmoqda…"
  // bilan bir lahzaga yashirmaydi (har 10 soniyada miltillab turmasin uchun).
  // Birinchi ochilishda/qo'lda chaqirilganda `false` — darhol tushunarli
  // bo'lishi uchun joy-tutuvchi ko'rsatiladi.
  async function loadStatus(silent) {
    if (!silent) statusBody.innerHTML = '<div class="empty-hint">Yuklanmoqda…</div>';
    let s;
    try {
      const res = await fetch('/api/status');
      s = await res.json();
      if (!res.ok) throw new Error(s.error || 'Xatolik');
    } catch (err) {
      statusBody.innerHTML = `<div class="empty-hint">⚠️ ${escapeHtml(err.message || "Serverga ulanib bo'lmadi")}</div>`;
      return;
    }

    const parts = [];
    parts.push(`<div class="status-head">${escapeHtml(s.host || '')} · ${fmtUptime(s.uptimeSec)} ishlayapti</div>`);

    parts.push('<div class="rate-limit-stats">');
    if (s.load) {
      parts.push(statusBar('Protsessor yuklamasi', s.load.pct,
        `${s.load.m1} / ${s.load.m5} / ${s.load.m15}  ·  ${s.load.cores} yadro`));
    }
    if (s.memory) {
      parts.push(statusBar('Xotira', s.memory.usedPct,
        `${s.memory.usedGb ?? '?'} GB / ${s.memory.totalGb} GB band`));
    }
    if (s.disk) {
      parts.push(statusBar('Disk', s.disk.usedPct,
        `${s.disk.usedGb} GB / ${s.disk.totalGb} GB band`));
    }
    parts.push('</div>');

    // Xavfsizlik ko'rsatkichlari
    const sec = [];
    if (s.fail2ban) {
      const worst = s.fail2ban.jails[0];
      sec.push(`<div class="usage-row"><span>Hozir banlangan IP</span><span>${s.fail2ban.totalBanned}</span></div>`);
      if (worst && worst.banned > 0) {
        sec.push(`<div class="usage-row"><span>Eng ko'p</span><span>${escapeHtml(worst.jail)} (${worst.banned})</span></div>`);
      }
    }
    if (s.ssh) {
      sec.push(`<div class="usage-row"><span>SSH: muvaffaqiyatsiz (24s)</span><span>${s.ssh.failed}</span></div>`);
      sec.push(`<div class="usage-row"><span>SSH: muvaffaqiyatli (24s)</span><span>${s.ssh.accepted}</span></div>`);
    }
    if (sec.length) {
      parts.push('<div class="usage-stats"><div class="usage-stats-title">Xavfsizlik (24 soat)</div>' + sec.join('') + '</div>');
    }
    if (!s.fail2ban) {
      parts.push('<div class="empty-hint">fail2ban ma\'lumoti mavjud emas (o\'rnatilmagan yoki huquq yo\'q).</div>');
    }

    statusBody.innerHTML = parts.join('');

    // Favqulodda bo'limi faqat root instansiyasida
    if (emergencyBox) {
      emergencyBox.classList.toggle('hidden', !App.instanceConfig.isRoot);
      if (App.instanceConfig.isRoot) loadBannedList();
    }
  }

  async function loadBannedList() {
    try {
      const res = await fetch('/api/emergency/banned');
      const data = await res.json();
      if (!res.ok) { bannedList.innerHTML = ''; return; }
      if (!data.jails || !data.jails.length) {
        bannedList.innerHTML = '<div class="empty-hint">Banlangan IP yo\'q.</div>';
        return;
      }
      bannedList.innerHTML = '';
      for (const j of data.jails) {
        const row = document.createElement('div');
        row.className = 'banned-row';
        row.innerHTML = '<span class="banned-jail"></span><span class="banned-ips"></span>';
        row.querySelector('.banned-jail').textContent = j.jail;
        row.querySelector('.banned-ips').textContent = j.ips.join(', ');
        bannedList.appendChild(row);
      }
    } catch { /* tarmoq xatosi — ro'yxat bo'sh qoladi */ }
  }

  if (unbanForm) {
    unbanForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ip = unbanIpInput.value.trim();
      if (!ip) return;
      const ok = await confirmDialog({
        title: `${ip} banini yechish`,
        message: 'Bu IP barcha fail2ban jail\'laridan chiqariladi.',
        confirmText: 'Yechish',
      });
      if (!ok) return;
      try {
        const res = await fetch('/api/emergency/unban', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ip }),
        });
        const data = await res.json();
        if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Xatolik')); return; }
        addSystemNote(data.unbannedFrom.length
          ? `${ip} chiqarildi: ${data.unbannedFrom.join(', ')}`
          : `${ip} hech qaysi jail'da banlangan emas edi`);
        loadBannedList();
      } catch {
        addSystemNote("⚠️ Serverga ulanib bo'lmadi");
      }
    });
  }

  if (allowSshBtn) {
    allowSshBtn.addEventListener('click', async () => {
      const ip = unbanIpInput.value.trim();
      if (!ip) { addSystemNote('⚠️ Avval IP manzilni kiriting'); return; }
      const ok = await confirmDialog({
        title: `${ip} ga SSH ochish`,
        message: 'Bu IP uchun 22-port (SSH) firewall\'da DOIMIY ochiladi. '
          + 'Faqat o\'zingizning ishonchli manzilingiz bo\'lsa qiling.',
        confirmText: 'Ochish',
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await fetch('/api/emergency/allow-ssh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ip }),
        });
        const data = await res.json();
        addSystemNote(res.ok ? `${ip} uchun SSH ochildi` : '⚠️ ' + (data.error || 'Xatolik'));
      } catch {
        addSystemNote("⚠️ Serverga ulanib bo'lmadi");
      }
    });
  }

  Object.assign(App, { stopLogStream, startLogStream, loadStatus });
})();
