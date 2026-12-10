// search-nav.js — qidiruv, swipe, keng ekran, ⋯ menyu
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { closeDrawer, drawer, fetchProjects, hasOverlay, isWide, loadBotList, loadStatus, messagesEl, openDrawer, openOverlay, requestCloseOverlay, searchBar, searchBtn, searchClose, searchCount, searchInput, searchNext, searchPrev, startBotPolling, startStatusPolling, stopBotPolling, stopStatusPolling, wideMq } = App;

  // ================= L: chatda qidirish =================
  // Uzun sessiyada biror narsani topishning yagona yo'li brauzerning o'z
  // Ctrl+F i edi — u esa telefonda PWA rejimida umuman yo'q.

  let searchMatches = [];
  let searchIndex = -1;

  function clearSearchHighlights() {
    for (const el of messagesEl.querySelectorAll('.search-hit')) {
      el.classList.remove('search-hit', 'search-hit-active');
    }
    searchMatches = [];
    searchIndex = -1;
    searchCount.textContent = '';
  }

  function runSearch(term) {
    clearSearchHighlights();
    const q = term.trim().toLowerCase();
    if (q.length < 2) return;
    // Butun bloklarni belgilaymiz (matn tugunlarini bo'lakka bo'lmasdan) —
    // shunda mavjud DOM va nusxa tugmalari buzilmaydi.
    const blocks = messagesEl.querySelectorAll('.line, .tool-card, .system-note, .permission-card, .permission-resolved');
    for (const b of blocks) {
      if ((b.textContent || '').toLowerCase().includes(q)) {
        b.classList.add('search-hit');
        searchMatches.push(b);
      }
    }
    if (searchMatches.length) {
      searchIndex = searchMatches.length - 1; // eng oxirgisidan boshlaymiz
      focusSearchMatch();
    } else {
      searchCount.textContent = '0';
    }
  }

  function focusSearchMatch() {
    searchMatches.forEach((m) => m.classList.remove('search-hit-active'));
    const el = searchMatches[searchIndex];
    if (!el) return;
    el.classList.add('search-hit-active');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    searchCount.textContent = `${searchIndex + 1}/${searchMatches.length}`;
  }

  function stepSearch(delta) {
    if (!searchMatches.length) return;
    searchIndex = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    focusSearchMatch();
  }

  function closeSearch() {
    searchBar.classList.add('hidden');
    clearSearchHighlights();
    searchInput.value = '';
  }

  searchBtn.addEventListener('click', () => {
    if (!searchBar.classList.contains('hidden')) {
      requestCloseOverlay('search');
      return;
    }
    searchBar.classList.remove('hidden');
    searchInput.focus();
    openOverlay('search', closeSearch);
  });
  searchClose.addEventListener('click', () => requestCloseOverlay('search'));
  searchPrev.addEventListener('click', () => stepSearch(-1));
  searchNext.addEventListener('click', () => stepSearch(1));

  let searchDebounce = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSearch(searchInput.value), 180);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepSearch(e.shiftKey ? -1 : 1);
    }
  });

  // ================= O: swipe bilan drawer ochish/yopish =================
  // Telefonda o'ng chetdan chapga surish — drawer ochiladi; drawer ustida
  // o'ngga surish — yopiladi.
  const SWIPE_EDGE_PX = 28;
  const SWIPE_MIN_PX = 60;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchTracking = false;

  document.addEventListener('touchstart', (e) => {
    if (isWide()) { touchTracking = false; return; }
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    const fromRightEdge = touchStartX > window.innerWidth - SWIPE_EDGE_PX;
    const inDrawer = drawer.classList.contains('open') && drawer.contains(e.target);
    touchTracking = fromRightEdge || inDrawer;
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!touchTracking) return;
    touchTracking = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = Math.abs(t.clientY - touchStartY);
    // Vertikal harakat gorizontaldan katta bo'lsa — bu skroll, swipe emas.
    if (dy > Math.abs(dx)) return;
    if (dx < -SWIPE_MIN_PX && !drawer.classList.contains('open')) {
      openDrawer();
      fetchProjects();
    } else if (dx > SWIPE_MIN_PX && drawer.classList.contains('open')) {
      closeDrawer();
    }
  }, { passive: true });

  // ================= keng ekran: yon panel =================
  // Drawer komponentining O'ZI (nusxa emas) ≥1200px da CSS orqali doimiy yon
  // panelga aylanadi. Bu yerda faqat ekran o'lchami o'zgarganda holatni
  // to'g'rilaymiz: telefonda ochiq qolgan drawer tarixdagi yozuvini yopamiz,
  // panelda ko'rinib turgan "botlar"/"holat" tabining yangilanishini davom
  // ettiramiz (yopiq drawer'da esa to'xtatamiz).
  wideMq.addEventListener('change', () => {
    const active = drawer.querySelector('.drawer-tab.active');
    const tab = active ? active.dataset.tab : '';
    if (isWide()) {
      if (hasOverlay('drawer')) requestCloseOverlay('drawer');
      if (tab === 'bots') { loadBotList(); startBotPolling(); }
      if (tab === 'status') { loadStatus(); startStatusPolling(); }
    } else if (!drawer.classList.contains('open')) {
      stopBotPolling();
      stopStatusPolling();
    }
  });

  // ================= topbar ⋯ menyusi =================
  // Telefonda topbar'da faqat holat nuqtasi, loyiha nomi, fayllar va ⋯.
  // Menyu elementlari eski id'larni saqlaydi (searchBtn, settingsBtn,
  // clearChatBtn) — ularning ishlovchilari yuqorida, o'zgarmagan.
  // Menyu overlay stekiga (history) qo'shilmaydi: element bosilganda darhol
  // boshqa oyna (qidiruv, sozlamalar, dialog) ochiladi va ikki `history.back`
  // bir-biriga to'qnashardi.
  const menuBtn = document.getElementById('menuBtn');
  const topMenu = document.getElementById('topMenu');
  const menuItems = () => Array.from(topMenu.querySelectorAll('.top-menu-item'));

  function openTopMenu() {
    topMenu.classList.remove('hidden');
    menuBtn.setAttribute('aria-expanded', 'true');
    // Klaviatura bilan ochilganda fokus birinchi elementga.
    if (!window.matchMedia('(pointer: coarse)').matches) {
      const first = menuItems()[0];
      if (first) first.focus();
    }
  }

  function closeTopMenu(returnFocus) {
    if (topMenu.classList.contains('hidden')) return;
    topMenu.classList.add('hidden');
    menuBtn.setAttribute('aria-expanded', 'false');
    if (returnFocus) menuBtn.focus();
  }

  menuBtn.addEventListener('click', () => {
    if (topMenu.classList.contains('hidden')) openTopMenu();
    else closeTopMenu();
  });
  // Elementning o'z ishlovchisi (target) birinchi ishlaydi, keyin menyu yopiladi.
  topMenu.addEventListener('click', (e) => {
    if (e.target.closest('.top-menu-item')) closeTopMenu();
  });
  document.addEventListener('click', (e) => {
    if (!topMenu.contains(e.target) && !menuBtn.contains(e.target)) closeTopMenu();
  });
  topMenu.addEventListener('keydown', (e) => {
    const items = menuItems();
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      items[(i + d + items.length) % items.length].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1].focus();
    } else if (e.key === 'Tab') {
      closeTopMenu();
    }
  });
  // Escape: ochiq menyuni yopadi va `ui-core`ning umumiy Escape'iga
  // (history.back) yetib bormaydi — aks holda orqadagi oyna ham yopilardi.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !topMenu.classList.contains('hidden')) {
      e.preventDefault();
      e.stopPropagation();
      closeTopMenu(true);
    }
  }, true);
})();
