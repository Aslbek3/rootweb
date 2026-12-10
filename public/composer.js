// composer.js — navbatdagi xabarlar, Enter rejimi, kiritish maydoni
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { clearChatBtn, confirmDialog, enterModeBtn, form, input, logoutBtn, maybeDelivered, renderTarget, send, stopBtn } = App;

  // ---------------- navbatdagi xabarlar ----------------
  //
  // Claude ishlayotgan paytda yuborilgan xabar darhol ishlanmaydi — joriy
  // navbat tugagach navbati keladi. Buni ochiq ko'rsatmasak foydalanuvchi
  // "yubordimmi yo'qmi?" deb qoladi.
  //
  // ⚠️ Navbat holatini SERVERDAN so'rash urinib ko'rilgan va tashlangan:
  // SDK xabarni oqimdan deyarli darhol o'z buferiga oladi (Claude uni
  // qachon ishlashidan qat'i nazar), ya'ni server "uzatildi" deb noto'g'ri
  // aytardi — sinovda `ikkinchi` xabar navbatda turgani holda "uzatildi"
  // deb belgilangan edi. Shuning uchun holat KLIENTDA, `result` (navbat
  // tugashi) chegarasi bo'yicha kuzatiladi.
  const queuedIds = [];

  function markQueued(contentEl, msgId) {
    const line = contentEl.closest('.line');
    if (!line) return;
    line.dataset.msgId = msgId;
    line.classList.add('queued');
    queuedIds.push(msgId);
    const tag = document.createElement('div');
    tag.className = 'queued-tag';
    tag.textContent = 'navbatda — Claude joriy ishni tugatgach o\'qiydi';
    contentEl.appendChild(tag);
  }

  // Bitta navbat tugadi: eng eski kutayotgan xabar endi ishlanmoqda.
  // `true` qaytarsa — hali navbatda xabar bor, ya'ni ish davom etadi.
  function releaseOldestQueued() {
    const msgId = queuedIds.shift();
    if (msgId) {
      const line = renderTarget().querySelector(`.line.queued[data-msg-id="${CSS.escape(msgId)}"]`);
      if (line) {
        line.classList.remove('queued');
        const tag = line.querySelector('.queued-tag');
        if (tag) tag.remove();
        maybeDelivered(line);
      }
    }
    return queuedIds.length > 0 || !!msgId;
  }

  // Enter yuboradimi yoki yangi qator qo'shadimi. Telefonda ko'p qatorli
  // matn yozish uchun har safar Shift+Enter bosish noqulay (virtual
  // klaviaturada Shift umuman ko'rinmasligi mumkin), shuning uchun bu
  // sozlama qo'shildi. Kompyuterda standart — Enter yuboradi.
  let enterSends = true;
  try {
    const saved = localStorage.getItem('rootwebEnterSends');
    if (saved !== null) enterSends = saved === '1';
    else enterSends = !window.matchMedia || !window.matchMedia('(pointer: coarse)').matches;
  } catch { /* standart qiymat qoladi */ }

  function setEnterSends(v) {
    enterSends = v;
    try { localStorage.setItem('rootwebEnterSends', v ? '1' : '0'); } catch { /* noop */ }
    if (enterModeBtn) {
      enterModeBtn.textContent = v ? 'Enter ⏎' : 'Ctrl+Enter';
      enterModeBtn.classList.toggle('on', v);
      const label = v
        ? 'Enter — yuborish (Shift+Enter — yangi qator). Bosib o\'zgartiring'
        : 'Ctrl+Enter — yuborish (Enter — yangi qator). Bosib o\'zgartiring';
      enterModeBtn.title = label;
      enterModeBtn.setAttribute('aria-label', label);
    }
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (enterSends) {
        e.preventDefault();
        form.requestSubmit();
      }
      // enterSends=false bo'lsa Enter odatdagidek yangi qator qo'shadi
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      // Ctrl/Cmd+Enter har doim yuboradi — rejimdan qat'i nazar
      e.preventDefault();
      form.requestSubmit();
    } else if (e.key === 'Tab' && e.shiftKey) {
      // Claude Code CLI konvensiyasi: Shift+Tab ruxsat rejimini almashtiradi.
      // Faqat yozish maydoni fokusda bo'lganda ishlaydi, shuning uchun
      // boshqa joydagi odatdagi Shift+Tab fokus-navigatsiyasiga tegmaydi.
      e.preventDefault();
      App.cyclePermissionMode();
    }
  });

  // Maksimal balandlik 120px edi — telefonda ~4 qator, ya'ni uzunroq prompt
  // yozayotganda yozganingizni ko'rmasdingiz. Endi ekran balandligining
  // 40% igacha o'sadi.
  function autoGrowInput() {
    input.style.height = 'auto';
    const max = Math.max(120, Math.round(window.innerHeight * 0.4));
    input.style.height = Math.min(input.scrollHeight, max) + 'px';
  }

  input.addEventListener('input', autoGrowInput);
  window.addEventListener('resize', autoGrowInput);

  enterModeBtn.addEventListener('click', () => {
    App.openPillMenu(enterModeBtn, [
      { value: 'enter', label: 'Enter — yuborish', desc: 'Yangi qator: Shift+Enter' },
      { value: 'ctrl', label: 'Ctrl+Enter — yuborish', desc: 'Enter — yangi qator (telefonda qulay)' },
    ], enterSends ? 'enter' : 'ctrl', (v) => setEnterSends(v === 'enter'));
  });
  setEnterSends(enterSends);

  stopBtn.addEventListener('click', () => {
    send({ type: 'stop' });
  });

  clearChatBtn.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Chatni tozalash',
      message: "Suhbat tarixi butunlay o'chadi va qaytarib bo'lmaydi. Claude ham bu suhbatni eslamaydi.",
      confirmText: 'Tozalash',
      danger: true,
    });
    if (!ok) return;
    send({ type: 'clear_chat' });
  });

  logoutBtn.addEventListener('click', async () => {
    // Tasdiq so'raymiz, chunki chiqish endi BARCHA qurilmalardagi
    // sessiyalarni bekor qiladi (serverdagi `sessionVersion` oshadi) —
    // telefondan bosilsa kompyuterdagi ochiq tab ham chiqib ketadi.
    const ok = await confirmDialog({
      title: 'Chiqish',
      message: "Barcha qurilmalardagi sessiyalar tugaydi — boshqa telefon yoki kompyuterda ochiq bo'lsa, ular ham qaytadan parol so'raydi.",
      confirmText: 'Chiqish',
      danger: true,
    });
    if (!ok) return;
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  Object.assign(App, { queuedIds, markQueued, releaseOldestQueued, autoGrowInput });
})();
