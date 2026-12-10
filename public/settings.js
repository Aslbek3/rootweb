// settings.js — mavzu, limit, bildirishnoma, sozlamalar, drawer, tezkor tugmalar
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { accountsValue, addSystemNote, drawer, drawerCloseBtn, drawerOverlay, filesBtn, isWide, limitBadge, notifyBtn, notifyGroup, notifyValue, openOverlay, rateLimitRefreshBtn, rateLimitStats, requestCloseOverlay, send, settingsBtn, settingsCloseBtn, settingsOverlay, settingsSheet, telegramValue, themeBtn, themeValue } = App;

  // ---------------- mavzu (tizim / claude / qora / yorug') ----------------
  // "tizim" varianti qo'shildi: telefon kechqurun avtomatik qorong'i rejimga
  // o'tsa, ilova ham o'tadi. Avval faqat 3 ta qo'lda tanlanadigan mavzu bor
  // edi va `prefers-color-scheme` umuman ishlatilmasdi.
  const THEME_ORDER = ['system', 'claude', 'black', 'light', 'havo'];
  const THEME_LABEL = { system: 'Tizim', claude: 'Claude', black: "Qora", light: "Yorug'", havo: 'Havo' };
  const THEME_COLOR = { claude: '#262624', black: '#050505', light: '#faf9f5', havo: '#eceff5' };
  const themeCards = document.querySelectorAll('[data-theme-choice]');

  // Havo mavzusi uchun yorug' kod ranglari (highlight.js github-light) — FAQAT shu mavzuda ulanadi.
  const HLJS_LIGHT_ID = 'hljsLightCss';
  function syncHljsLight(effective) {
    let link = document.getElementById(HLJS_LIGHT_ID);
    if (effective === 'havo') {
      if (!link) {
        link = document.createElement('link');
        link.id = HLJS_LIGHT_ID;
        link.rel = 'stylesheet';
        link.href = '/vendor/highlight-github-light.min.css';
        document.head.appendChild(link);
      }
    } else if (link) {
      link.remove();
    }
  }
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  // "tizim" tanlanganda haqiqiy mavzuni OS sozlamasidan olamiz.
  function resolveTheme(theme) {
    if (theme !== 'system') return theme;
    return darkMq && darkMq.matches ? 'claude' : 'light';
  }

  function applyTheme(theme) {
    const effective = resolveTheme(theme);
    if (effective === 'claude') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', effective);
    if (themeMeta) themeMeta.setAttribute('content', THEME_COLOR[effective] || THEME_COLOR.claude);
    syncHljsLight(effective);
    themeCards.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.themeChoice === theme)));
    themeBtn.title = `Mavzu: ${THEME_LABEL[theme]} (bosib almashtiring)`;
    // Sozlamalar panelida joriy qiymat matn bilan ko'rsatiladi (avval bu
    // topbar'dagi ikonka edi va qaysi mavzu tanlanganini bilib bo'lmasdi).
    if (themeValue) themeValue.textContent = THEME_LABEL[theme] || theme;
    try { localStorage.setItem('rootwebTheme', theme); } catch { /* xotira o'chirilgan bo'lishi mumkin */ }
  }

  function currentThemeSetting() {
    try { return localStorage.getItem('rootwebTheme') || 'claude'; } catch { return 'claude'; }
  }

  themeBtn.addEventListener('click', () => {
    const current = currentThemeSetting();
    const idx = THEME_ORDER.indexOf(current);
    applyTheme(THEME_ORDER[(idx + 1) % THEME_ORDER.length]);
  });

  themeCards.forEach((c) => c.addEventListener('click', () => applyTheme(c.dataset.themeChoice)));

  // OS mavzusi o'zgarsa, "tizim" rejimida darhol ergashamiz.
  if (darkMq && darkMq.addEventListener) {
    darkMq.addEventListener('change', () => {
      if (currentThemeSetting() === 'system') applyTheme('system');
    });
  }

  applyTheme(currentThemeSetting());


  // Claude ilovasidagi kabi 5-soatlik/haftalik limit foizi — SDK'ning
  // eksperimental "/usage" metodidan (server orqali) olinadi, panel
  // ochilganda so'raladi (doimiy poll qilinmaydi).
  App.rateLimitState = null;
  App.rateLimitLoaded = false;

  function formatResetTime(iso) {
    if (!iso) return '';
    const target = new Date(iso).getTime();
    if (Number.isNaN(target)) return '';
    const diffMs = target - Date.now();
    if (diffMs <= 0) return 'tez orada tiklanadi';
    const mins = Math.round(diffMs / 60000);
    if (mins < 60) return `${mins} daqiqadan keyin tiklanadi`;
    const hours = Math.floor(mins / 60);
    const restMins = mins % 60;
    if (hours < 24) return `${hours}s ${restMins}d dan keyin tiklanadi`;
    const days = Math.floor(hours / 24);
    return `${days} kundan keyin tiklanadi`;
  }

  function rateLimitBar(name, info) {
    if (!info || typeof info.utilization !== 'number') {
      return `<div class="rl-row"><div class="rl-label-row"><span class="rl-name">${name}</span><span class="rl-pct">—</span></div></div>`;
    }
    const pct = Math.max(0, Math.min(100, Math.round(info.utilization)));
    const tier = pct >= 90 ? 'critical' : pct >= 70 ? 'warning' : '';
    return `
      <div class="rl-row">
        <div class="rl-label-row"><span class="rl-name">${name}</span><span class="rl-pct">${pct}%</span></div>
        <div class="rl-track"><div class="rl-fill ${tier}" style="width:${pct}%"></div></div>
        <div class="rl-reset">${formatResetTime(info.resets_at)}</div>
      </div>`;
  }

  function renderRateLimits() {
    if (!App.rateLimitLoaded) {
      rateLimitStats.innerHTML = '<div class="empty-hint">Yuklanmoqda…</div>';
      return;
    }
    if (!App.rateLimitState || !App.rateLimitState.rate_limits_available) {
      rateLimitStats.innerHTML = '<div class="empty-hint">Bu hisob turi uchun limit ma\'lumoti mavjud emas.</div>';
      return;
    }
    const rl = App.rateLimitState.rate_limits || {};
    const plan = App.rateLimitState.subscription_type ? App.rateLimitState.subscription_type.toUpperCase() : '';
    rateLimitStats.innerHTML = `
      ${plan ? `<div class="rl-plan">Reja: ${plan}</div>` : ''}
      ${rateLimitBar('5 soatlik', rl.five_hour)}
      ${rateLimitBar('Haftalik', rl.seven_day)}
    `;
  }

  // Qo'lda "hozir yangilash" — sozlamalar paneli ochiq turgan holda (12s/45m
  // kabi avtomatik yangilanish yo'q, faqat panel ochilganda bir marta
  // so'raladi) darhol yangi ma'lumot so'raydi.
  if (rateLimitRefreshBtn) {
    rateLimitRefreshBtn.addEventListener('click', () => {
      rateLimitRefreshBtn.classList.add('spin');
      send({ type: 'get_rate_limits' });
      setTimeout(() => rateLimitRefreshBtn.classList.remove('spin'), 800);
    });
  }

  // ---------------- bildirishnomalar ----------------
  // Brauzer berilgan Notification ruxsatini JS orqali qaytarib bo'lmaydi -
  // shuning uchun "o'chirish" ilova darajasidagi alohida on/off holat.
  let notifyMuted = localStorage.getItem('notifyMuted') === '1';

  function updateNotifyBtn() {
    // Brauzer bildirishnomani qo'llab-quvvatlamasa butun BO'LIMNI
    // yashiramiz (avval faqat ikonka yashirilardi va sozlamalarda bo'sh
    // sarlavha qolib ketardi).
    if (!('Notification' in window)) {
      if (notifyGroup) notifyGroup.classList.add('hidden');
      return;
    }
    const active = Notification.permission === 'granted' && !notifyMuted;
    const blocked = Notification.permission === 'denied';
    notifyBtn.classList.toggle('on', active);
    notifyBtn.classList.toggle('off', !active);
    const label = blocked
      ? 'Brauzerda bloklangan'
      : (active ? 'Yoqilgan' : "O'chirilgan");
    if (notifyValue) {
      notifyValue.textContent = label;
      notifyValue.classList.toggle('on', active);
    }
    notifyBtn.title = `Bildirishnomalar: ${label}`;
    notifyBtn.setAttribute('aria-label', `Bildirishnomalar: ${label}`);
  }

  notifyBtn.addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'denied') {
      addSystemNote("Bildirishnoma bloklangan — brauzer sozlamalaridan yoqing.");
    } else if (Notification.permission === 'default') {
      await Notification.requestPermission();
      notifyMuted = false;
    } else {
      notifyMuted = !notifyMuted;
      localStorage.setItem('notifyMuted', notifyMuted ? '1' : '0');
    }
    updateNotifyBtn();
  });

  function notify(title, body, onClick) {
    if (!('Notification' in window) || Notification.permission !== 'granted' || notifyMuted) return;
    try {
      const n = new Notification(title, { body, icon: '/icon.svg' });
      n.onclick = () => {
        window.focus();
        if (onClick) onClick();
        n.close();
      };
    } catch { /* some browsers throw if unsupported in this context */ }
  }

  updateNotifyBtn();


  // ---------------- limit belgisi (topbar): "A · 33%" ----------------
  // Faol hisob, HAFTALIK foiz. /api/accounts/usage (serverdagi kesh) har 5
  // daqiqada bir so'raladi; yashirin tabda to'xtaydi. Ma'lumot bo'lmasa
  // (yangi faol hisob, xato) belgi ko'rsatilmaydi.
  const LIMIT_POLL_MS = 5 * 60 * 1000;
  let limitLastAt = 0;
  function hideLimitBadge() { if (limitBadge) limitBadge.classList.add('hidden'); }
  async function loadLimitBadge() {
    if (!limitBadge || document.hidden) return;
    limitLastAt = Date.now();
    try {
      const res = await fetch('/api/accounts/usage');
      if (!res.ok) throw new Error('usage');
      const data = await res.json();
      const slot = data && data.slots && data.slots[data.active];
      const pct = slot && slot.weekly ? Number(slot.weekly.percent) : NaN;
      if (!Number.isFinite(pct)) { hideLimitBadge(); return; }
      limitBadge.textContent = `${data.active} · ${Math.round(pct)}%`;
      limitBadge.title = `Haftalik limit: ${Math.round(pct)}% (hisob ${data.active}). Hisoblar sahifasi`;
      limitBadge.classList.remove('lvl-ok', 'lvl-warn', 'lvl-crit', 'hidden');
      limitBadge.classList.add(pct > 90 ? 'lvl-crit' : (pct >= 70 ? 'lvl-warn' : 'lvl-ok'));
    } catch { hideLimitBadge(); }
  }
  loadLimitBadge();
  setInterval(loadLimitBadge, LIMIT_POLL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - limitLastAt >= LIMIT_POLL_MS) loadLimitBadge();
  });

  // ---------------- hisob (A/B) va telegram — sozlamalar qatoridagi holat ----------------
  // Haqiqiy ulash/almashtirish/sozlash endi alohida sahifalarda
  // (`/accounts.html`, `/telegram.html`) — bu yerda faqat sozlamalar
  // panelidagi qatorning qisqa holatini ko'rsatamiz.
  const ACCOUNT_LABEL = { A: 'Hisob A', B: 'Hisob B' };

  async function loadAccountsRow() {
    if (!accountsValue) return;
    try {
      const res = await fetch('/api/accounts');
      const data = await res.json();
      const active = data.slots && data.slots[data.active];
      accountsValue.textContent = active && active.email
        ? `${ACCOUNT_LABEL[data.active]}`
        : ACCOUNT_LABEL[data.active] || '—';
    } catch { /* tarmoq xatosi — eski qiymat qoladi */ }
  }

  async function loadTelegramRow() {
    if (!telegramValue) return;
    try {
      const res = await fetch('/api/telegram/config');
      const data = await res.json();
      telegramValue.textContent = data.configured ? 'Ulangan' : 'Ulanmagan';
      telegramValue.classList.toggle('on', !!data.configured);
    } catch { /* tarmoq xatosi — eski qiymat qoladi */ }
  }

  // ---------------- sozlamalar paneli ----------------
  // Mavzu, bildirishnoma, hisob ulash va chiqish shu yerga ko'chirildi —
  // topbar'da 7 ta ikonka bor edi va telefonda ular bir-biriga tiqilib
  // ketardi. Endi topbar'da 4 ta: qidiruv, chatni tozalash, fayllar,
  // sozlamalar.

  function openSettings() {
    if (settingsSheet.classList.contains('open')) return;
    settingsSheet.classList.add('open');
    settingsOverlay.classList.remove('hidden');
    requestAnimationFrame(() => settingsOverlay.classList.add('show'));
    settingsBtn.setAttribute('aria-expanded', 'true');
    openOverlay('settings', doCloseSettings);
    // Obuna limiti (5 soatlik / haftalik) shu yerda ko'rsatiladi.
    // Doimiy so'ralmaydi — faqat panel ochilganda, chunki bu SDK'ning
    // eksperimental metodi orqali keladi va har safar so'rash keraksiz.
    renderRateLimits();
    send({ type: 'get_rate_limits' });
    loadAccountsRow();
    loadTelegramRow();
  }

  function doCloseSettings() {
    settingsSheet.classList.remove('open');
    settingsOverlay.classList.remove('show');
    setTimeout(() => settingsOverlay.classList.add('hidden'), 180);
    settingsBtn.setAttribute('aria-expanded', 'false');
  }

  function closeSettings() {
    requestCloseOverlay('settings');
  }

  settingsBtn.addEventListener('click', openSettings);
  settingsCloseBtn.addEventListener('click', closeSettings);
  settingsOverlay.addEventListener('click', closeSettings);

  // ---------------- drawer: loyihalar & fayllar ----------------

  function openDrawer() {
    // Keng ekranda drawer doim ko'rinib turadi (yon panel) — ochish shart emas.
    if (isWide()) return;
    if (drawer.classList.contains('open')) return;
    drawer.classList.add('open');
    drawerOverlay.classList.remove('hidden');
    requestAnimationFrame(() => drawerOverlay.classList.add('show'));
    openOverlay('drawer', doCloseDrawer);
    // "botlar" tabi ochiq qolgan bo'lsa so'rovlarni qayta boshlaymiz —
    // `doCloseDrawer` ularni to'xtatadi (yopiq drawer uchun har 12 soniyada
    // so'rov yuborish keraksiz edi).
    const activeTab = drawer.querySelector('.drawer-tab.active');
    if (activeTab && activeTab.dataset.tab === 'bots') {
      App.loadBotList();
      App.startBotPolling();
    } else if (activeTab && activeTab.dataset.tab === 'status') {
      App.loadStatus();
      App.startStatusPolling();
    }
  }

  // Haqiqiy yopish — faqat `popstate` orqali chaqiriladi.
  function doCloseDrawer() {
    drawer.classList.remove('open');
    drawerOverlay.classList.remove('show');
    setTimeout(() => drawerOverlay.classList.add('hidden'), 180);
    // Keng ekranda panel ko'rinishda qoladi — uning tablari yangilanib tursin.
    if (!isWide()) {
      App.stopBotPolling();
      App.stopStatusPolling();
    }
  }

  function closeDrawer() {
    requestCloseOverlay('drawer');
  }

  filesBtn.addEventListener('click', () => {
    openDrawer();
    App.fetchProjects();
  });
  drawerCloseBtn.addEventListener('click', closeDrawer);
  drawerOverlay.addEventListener('click', closeDrawer);

  // ---------------- klaviatura qisqa yo'llari (kompyuterda) ----------------
  // Ctrl+, / Cmd+, — sozlamalar (Claude.ai'dagi bilan bir xil odat).
  // Ctrl+. / Cmd+. — fayllar va loyihalar paneli. Ikkalasi ham brauzerning
  // standart qisqa yo'llari bilan to'qnashmaydi. Matn maydoniga yozayotganda
  // ham ishlaydi — Ctrl/Cmd bosilgan holda vergul/nuqta odatiy matn
  // kiritishda deyarli ishlatilmaydi.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key === ',') {
      e.preventDefault();
      if (settingsSheet.classList.contains('open')) closeSettings();
      else openSettings();
    } else if (e.key === '.') {
      e.preventDefault();
      if (isWide()) {
        // Yon panelda: loyihalar <-> fayllar tabini almashtiradi.
        const cur = drawer.querySelector('.drawer-tab.active');
        const next = drawer.querySelector(`.drawer-tab[data-tab="${cur && cur.dataset.tab === 'files' ? 'projects' : 'files'}"]`);
        if (next) next.click();
      } else if (drawer.classList.contains('open')) closeDrawer();
      else { openDrawer(); App.fetchProjects(); }
    }
  });

  Object.assign(App, { renderRateLimits, notify, openDrawer, closeDrawer });
})();
