// messages.js — tarixni chizish, handleMessage, forma yuborish
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addBubble, addPermissionCard, addQuestionCard, addSystemNote, addToolCard, addTurnCopy, finalizeAllStreams, finalizeStreamFor, findLine, forceReconnect, form, hideTyping, input, markAcked, markToolResult, maybeDelivered, messagesEl, onAssistantDelta, onServerReceiving, outbox, persistOutbox, pm2StatusBadge, replayOutbox, scrollToBottom, sendOutgoing, setBusy, settingsSheet, showTypingAtEnd, streamBubbles, toolSummary } = App;

  // ---------------- tarixni chizish ----------------
  // Faqat oxirgi `HISTORY_PAGE` ta voqea chiziladi, tepada "Oldingi
  // xabarlarni ko'rsatish" tugmasi qolganini bo'lak-bo'lak ochadi.
  const HISTORY_PAGE = 100;
  let historyEvents = [];
  let historyRenderedFrom = 0;
  let olderBtn = null;

  // Voqealarni DocumentFragment'ga chizadi (ekranga emas). `replaying`
  // paytida skroll, typing indikatori va jonli holat o'zgarishlari o'chiq.
  function renderEventsToFragment(events) {
    const frag = document.createDocumentFragment();
    const prevTarget = App.fragmentTarget;
    const prevReplaying = App.replaying;
    App.fragmentTarget = frag;
    App.replaying = true;
    try {
      for (const evt of events) handleMessage(evt, true);
    } finally {
      App.fragmentTarget = prevTarget;
      App.replaying = prevReplaying;
    }
    return frag;
  }

  function updateOlderButton() {
    if (historyRenderedFrom <= 0) {
      if (olderBtn) { olderBtn.remove(); olderBtn = null; }
      return;
    }
    if (!olderBtn) {
      olderBtn = document.createElement('button');
      olderBtn.type = 'button';
      olderBtn.className = 'history-more';
      olderBtn.addEventListener('click', showOlderHistory);
    }
    olderBtn.textContent = `Oldingi xabarlarni ko'rsatish (${historyRenderedFrom} ta voqea)`;
    if (messagesEl.firstChild !== olderBtn) messagesEl.insertBefore(olderBtn, messagesEl.firstChild);
  }

  function renderHistory(events) {
    historyEvents = events;
    historyRenderedFrom = Math.max(0, events.length - HISTORY_PAGE);
    const frag = renderEventsToFragment(events.slice(historyRenderedFrom));
    messagesEl.appendChild(frag); // DOM'ga BIR marta
    olderBtn = null; // `innerHTML = ''` eskisini allaqachon o'chirgan
    updateOlderButton();
  }

  function showOlderHistory() {
    const from = Math.max(0, historyRenderedFrom - HISTORY_PAGE);
    const frag = renderEventsToFragment(historyEvents.slice(from, historyRenderedFrom));
    // Foydalanuvchi o'qiyotgan joy siljimasin: tepaga qo'shilgan balandlik
    // qadar skrollni pastga suramiz.
    const prevHeight = messagesEl.scrollHeight;
    const prevTop = messagesEl.scrollTop;
    olderBtn.after(frag);
    historyRenderedFrom = from;
    messagesEl.scrollTop = prevTop + (messagesEl.scrollHeight - prevHeight);
    updateOlderButton();
  }

  function handleMessage(msg, isReplay) {
    switch (msg.type) {
      case 'session_state': {
        App.lastCwd = msg.cwd || '';
        App.renderCwdLabel(App.lastCwd);
        App.setSlashCommands(msg.commands);
        App.syncActiveProjectFromCwd(msg.cwd);
        App.setActiveMode(msg.permissionMode || 'default');
        App.activeProjectPm2Name = msg.pm2Name || null;
        if (App.activeProjectPm2Name) App.loadBotList(); else pm2StatusBadge.classList.add('hidden');
        messagesEl.innerHTML = '';
        // DOM tozalandi — navbat kuzatuvi ham nolga tushadi, aks holda
        // mavjud bo'lmagan elementlarga ishora qilib qolardi.
        App.queuedIds.length = 0;
        streamBubbles.length = 0;
        hideTyping();
        if (msg.projectId) App.sessionProjectId = msg.projectId;
        App.lastActivityAt = Date.now() - (Number(msg.lastActivityAgoMs) || 0);
        // Dublikat/outbox tekshiruvi uchun id'lar BUTUN tarixdan olinadi —
        // ekranda faqat oxirgi qismi chizilsa ham.
        const historyIds = new Set();
        for (const evt of msg.history || []) {
          if (evt.type === 'user_message' && evt.id) historyIds.add(evt.id);
        }
        renderHistory(msg.history || []);
        setBusy(!!msg.busy);
        // Hali ack olmagan lokal xabarlar: tarixda bo'lmasa qayta chiziladi
        // va qayta yuboriladi — ekrandan yo'qolmaydi.
        if (replayOutbox(App.sessionProjectId, historyIds)) setBusy(true);
        // Tarix qayta chizilgandan keyin har doim pastga tushamiz — bu
        // foydalanuvchining o'z amali (ulanish/loyiha almashish) natijasi.
        scrollToBottom(true);
        if (App.isSwitching) {
          addSystemNote("Loyiha almashtirildi: " + (msg.cwd || ''));
          App.isSwitching = false;
        }
        break;
      }
      case 'user_message': {
        // Server xabarni qabul qilib yozdi — demak ✓ (ack yo'qolgan bo'lsa
        // ham). O'zimizning pufakchamiz allaqachon ekranda bo'lsa (`id`
        // bo'yicha) — ikkinchi marta chizmaymiz.
        if (msg.id && findLine(msg.id)) {
          markAcked(msg.id);
          break;
        }
        if (msg.id && outbox.has(msg.id)) markAcked(msg.id);
        const note = msg.imageCount ? ` [+${msg.imageCount} rasm]` : '';
        const status = msg.id ? (msg.delivered ? 'delivered' : 'acked') : null;
        const content = addBubble('user', (msg.text || '(ilova)') + note, null, { msgId: msg.id, status, raw: msg.text || '' });
        if (msg.delivered) content.closest('.line').dataset.delivered = '1';
        if (!isReplay) showTypingAtEnd();
        break;
      }
      case 'chat_ack':
        markAcked(msg.id);
        break;
      case 'user_delivered': {
        const line = findLine(msg.id);
        if (line) {
          line.dataset.delivered = '1';
          maybeDelivered(line);
        }
        break;
      }
      case 'pong':
        break;
      case 'rx':
        onServerReceiving();
        break;
      case 'assistant_delta':
        if (!isReplay) onAssistantDelta(msg);
        break;
      case 'assistant':
        // Oqimda yig'ilgan pufakcha bo'lsa — o'shani yakunlaymiz (dublikat
        // yo'q); aks holda (tarix, eski server) oddiy pufakcha.
        if (!isReplay && finalizeStreamFor(msg)) {
          showTypingAtEnd();
          break;
        }
        hideTyping();
        addBubble('assistant', msg.text);
        if (!isReplay) showTypingAtEnd();
        break;
      case 'tool_use':
        hideTyping();
        // Matndan keyin tool boshlandi — yakuniy matni kelmagan pufakcha
        // bo'lsa yopamiz (keyingi bo'laklar yangi pufakchaga tushadi).
        if (!isReplay) finalizeAllStreams();
        addToolCard(msg.id, msg.name, msg.input);
        if (!isReplay) showTypingAtEnd();
        break;
      case 'tool_result':
        markToolResult(msg.id, msg.isError, msg.output, msg.truncated, msg.fullLength);
        if (!isReplay) showTypingAtEnd();
        break;
      case 'permission_request':
        hideTyping();
        addPermissionCard(msg.id, msg.name, msg.input);
        if (!isReplay && document.hidden) {
          App.notify('Ruxsat kerak', `[${msg.name}] ${toolSummary(msg.name, msg.input)}`.slice(0, 140));
        }
        break;
      case 'question_request':
        hideTyping();
        addQuestionCard(msg.id, msg.questions || []);
        if (!isReplay && document.hidden) {
          const first = (msg.questions && msg.questions[0]) || {};
          App.notify('Savol bor', first.question || 'Javob kerak');
        }
        break;
      // Tarixdagi eski holat voqealari joriy holatni buzmasin: rejim va
      // "band" holati `session_state`da aniq keladi. Bu ayniqsa "oldingi
      // xabarlarni ko'rsatish"da muhim — u Claude ishlayotgan paytda ham
      // bosilishi mumkin.
      case 'permission_mode':
        if (!isReplay) App.setActiveMode(msg.mode);
        break;
      case 'busy':
        if (!isReplay) setBusy(!!msg.value);
        break;
      // "/" menyusi ro'yxati yangilandi (sessiya ochilgach yoki init kelgach).
      case 'commands':
        App.setSlashCommands(msg.commands);
        break;
      case 'result': {
        if (isReplay) {
          if (msg.isError) addSystemNote('⚠️ ' + (msg.message || 'Xatolik yuz berdi'));
          addTurnCopy(msg.durationMs);
          break;
        }
        finalizeAllStreams();
        addTurnCopy(msg.durationMs);
        // Bitta navbat tugadi. Navbatda kutayotgan xabar bo'lsa — endi
        // uning navbati keldi, ya'ni ish DAVOM etadi va "band" holatini
        // saqlab qolamiz. Aks holda ish tugadi.
        const stillWorking = App.releaseOldestQueued();
        setBusy(stillWorking);
        if (msg.isError) addSystemNote('⚠️ ' + (msg.message || 'Xatolik yuz berdi'));
        if (!isReplay && document.hidden && !stillWorking) {
          App.notify('Claude tugatdi', msg.isError ? (msg.message || 'Xatolik yuz berdi') : 'Vazifa yakunlandi');
        }
        break;
      }
      case 'rate_limit_data':
        App.rateLimitState = msg.data;
        App.rateLimitLoaded = true;
        // Limit endi sozlamalar panelida ko'rsatiladi (drawer'dagi tabda emas)
        if (settingsSheet.classList.contains('open')) App.renderRateLimits();
        break;
      case 'error':
        if (!isReplay) {
          finalizeAllStreams();
          setBusy(false);
        }
        addSystemNote('⚠️ ' + msg.message);
        break;
      // Sessiya boshqa qurilmada tozalandi/o'chirildi. Avval bu xabar umuman
      // yo'q edi va bu tab o'lik sessiyaga bog'lanib qolardi: yuborilgan
      // xabarlar jimgina yo'qolar, "band" holati esa abadiy qotib qolardi.
      // Ulanishni yopamiz — mavjud avtomatik qayta ulanish (`close` handleri)
      // darhol yangi, to'g'ri holatni olib keladi.
      //
      // `reason`: 'reset' — chat boshqa joyda tozalandi; 'evicted' — sessiya
      // bo'sh turgani uchun yopildi; 'died' — Claude jarayoni bilan aloqa
      // uzildi. Hammasida yangi ulanish yangi sessiyaga tushadi va ack
      // olmagan xabarlar avtomatik qayta yuboriladi.
      case 'session_invalidated': {
        const notes = {
          reset: 'Suhbat boshqa qurilmada tozalandi — qayta ulanmoqda…',
          evicted: 'Sessiya uzoq ishlatilmagani uchun yopilgan edi — qayta ulanmoqda…',
          died: "Claude bilan aloqa uzildi — yangi sessiya ochilmoqda…",
        };
        addSystemNote(notes[msg.reason] || notes.reset);
        setBusy(false);
        forceReconnect();
        break;
      }
      case 'auth_error':
        window.location.href = '/login.html';
        break;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    // ⚠️ `if (busy) return` OLIB TASHLANDI. Claude ishlayotgan paytda ham
    // xabar yuborish mumkin — u navbatga tushadi va joriy navbat tugagach
    // uzatiladi (terminaldagi Claude Code kabi). Bu qo'shimcha ko'rsatma
    // berish uchun kerak: "yo'q, u faylga tegma", "avval testni ishga tushir".
    const text = input.value.trim();
    if (!text && App.pendingAttachments.length === 0) return;
    if (App.pendingAttachments.some((a) => a.uploading)) {
      addSystemNote('⚠️ Fayl hali yuklanmoqda, kuting...');
      return;
    }
    const images = App.pendingAttachments.filter((a) => a.kind === 'image');
    const fileNames = App.pendingAttachments.filter((a) => a.kind === 'file').map((a) => a.uploadedName);
    let outgoingText = text;
    if (fileNames.length) {
      outgoingText += (text ? '\n\n' : '') + `[Ilova qilingan fayllar: ${fileNames.join(', ')}]`;
    }

    const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const content = addBubble('user', text || '(ilova)', App.pendingAttachments, { msgId, status: 'sending', raw: outgoingText });
    // Band bo'lsa xabar darhol uzatilmaydi — buni ochiq ko'rsatamiz, aks
    // holda foydalanuvchi "yubordimmi yo'qmi?" deb qoladi.
    if (App.busy) App.markQueued(content, msgId);
    scrollToBottom(true); // o'z xabaringizni yuborganda har doim pastga
    const payload = { type: 'chat', id: msgId, text: outgoingText, images: images.map((a) => ({ mediaType: a.mediaType, data: a.data })) };
    // Xabar serverdan `chat_ack` olmaguncha outbox'da (va localStorage'da)
    // turadi: zombi ulanish, qayta ulanish va F5 dan omon qoladi.
    const entry = {
      id: msgId,
      projectId: App.sessionProjectId,
      payload,
      displayText: text || '(ilova)',
      imageCount: images.length,
      needsImages: false,
      status: 'sending',
      retries: 0,
      timer: null,
      ts: Date.now(),
    };
    outbox.set(msgId, entry);
    persistOutbox();
    if (!sendOutgoing(entry)) {
      addSystemNote("⚠️ Ulanish yo'q — xabar saqlandi, internet tiklangach avtomatik yuboriladi.");
    }
    input.value = '';
    input.style.height = 'auto';
    App.pendingAttachments = [];
    App.renderAttachments();
    setBusy(true);
  });

  Object.assign(App, { handleMessage });
})();
