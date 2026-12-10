// chat-bubbles.js — xabar pufakchalari, holat belgilari, tizim izohi
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { COPY_SVG, attachCodeCopyButtons, copyText, highlightCode, makeCopyBtn, renderMarkdown, renderTarget, scrollToBottom } = App;

  // Pufakchaning XOM (render qilinmagan) matni — nusxa tugmasi markdown'ni
  // o'zgartirmasdan, aynan Claude yozgan/foydalanuvchi yuborgan ko'rinishda
  // nusxalashi uchun. `.line` elementiga bog'langan, element o'chsa o'zi
  // tozalanadi.
  const rawTextOf = new WeakMap();

  // opts: { msgId, status, raw } — `raw` berilmasa `text` ishlatiladi.
  // `status` faqat foydalanuvchi xabarlari uchun (🕓 / ✓ / ✓✓ / ⚠️).
  function addBubble(role, text, attachments, opts) {
    opts = opts || {};
    const wrap = document.createElement('div');
    wrap.className = `line ${role}`;
    if (opts.msgId) wrap.dataset.msgId = opts.msgId;
    rawTextOf.set(wrap, opts.raw != null ? opts.raw : text);
    const marker = document.createElement('span');
    marker.className = 'marker';
    marker.textContent = role === 'user' ? '❯' : '·';
    const content = document.createElement('div');
    content.className = 'line-content';
    if (attachments && attachments.length) {
      const row = document.createElement('div');
      row.className = 'line-attachments';
      for (const att of attachments) {
        if (att.kind === 'image') {
          const img = document.createElement('img');
          img.src = att.previewUrl;
          img.alt = att.name;
          row.appendChild(img);
        } else {
          const tag = document.createElement('span');
          tag.className = 'tool-tag';
          tag.textContent = '📎 ' + att.name;
          row.appendChild(tag);
        }
      }
      content.appendChild(row);
    }
    const textEl = document.createElement('div');
    textEl.className = 'line-text';
    if (opts.streaming) {
      // Oqim paytida — oddiy matn (markdown yakuniy xabarda chiziladi).
      textEl.textContent = text;
    } else {
      textEl.innerHTML = renderMarkdown(text);
      highlightCode(textEl);
      attachCodeCopyButtons(textEl);
    }
    content.appendChild(textEl);

    // Oqimdagi javobda nusxa tugmasi yo'q — u yakuniy matn kelganda
    // (`finalizeStream`) qo'shiladi.
    if (!opts.streaming) appendMeta(wrap, content, role, opts);

    wrap.appendChild(marker);
    wrap.appendChild(content);
    renderTarget().appendChild(wrap);
    if (opts.status) setLineStatus(wrap, opts.status);
    scrollToBottom();
    return content;
  }

  // Pastki qator: nusxa tugmasi (+ foydalanuvchi xabarida holat belgisi).
  function appendMeta(wrap, content, role, opts) {
    // Assistant bo'laklari ostida nusxa tugmasi yo'q — bitta tugma navbat
    // oxirida (`addTurnCopy`). Foydalanuvchi xabarida o'zgarishsiz.
    if (role !== 'user') return;
    const meta = document.createElement('div');
    meta.className = 'msg-meta';
    meta.appendChild(makeCopyBtn(() => rawTextOf.get(wrap) || ''));
    if (role === 'user' && opts && opts.msgId) {
      // Katta (rasmli) xabar brauzerdan chiqib ketguncha ko'rinadi.
      const up = document.createElement('span');
      up.className = 'msg-upload';
      up.textContent = 'yuklanmoqda…';
      meta.appendChild(up);
      const st = document.createElement('span');
      st.className = 'msg-status';
      meta.appendChild(st);
    }
    content.appendChild(meta);
  }

  // Navbat (turn) oxirida bitta "Javobni nusxalash": shu navbatdagi barcha
  // assistant matnini birlashtiradi. Orqaga qarab: oxirgi foydalanuvchi
  // xabari yoki oldingi navbat tugmasigacha (hali assistant topilmagan bo'lsa,
  // navbatga qo'yilgan foydalanuvchi xabarlari o'tkazib yuboriladi).
  function formatReadyIn(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return 'Tayyor';
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return `${s} soniyada tayyor`;
    const m = Math.floor(s / 60);
    return `${m} daq ${s % 60} soniyada tayyor`;
  }

  function addTurnCopy(durationMs) {
    const kids = Array.from(renderTarget().children);
    const texts = [];
    let last = null;
    for (let i = kids.length - 1; i >= 0; i--) {
      const el = kids[i];
      if (el.classList.contains('turn-actions')) break;
      if (el.classList.contains('line')) {
        if (el.classList.contains('assistant')) {
          if (!last) last = el;
          texts.unshift(rawTextOf.get(el) || '');
        } else if (el.classList.contains('user') && last) break;
      }
    }
    const text = texts.filter(Boolean).join('\n\n');
    if (!last || !text) return;
    const row = document.createElement('div');
    row.className = 'turn-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'turn-copy';
    btn.innerHTML = COPY_SVG + '<span class="turn-copy-label">Javobni nusxalash</span>';
    const label = btn.querySelector('.turn-copy-label');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyText(text, btn);
      label.textContent = 'Nusxalandi';
      setTimeout(() => { label.textContent = 'Javobni nusxalash'; }, 1400);
    });
    row.appendChild(btn);
    // "N soniyada tayyor" — faqat Havo mavzusida ko'rinadi (CSS). Davomiylik
    // serverning `result` voqeasidan; bo'lmasa oddiy "Tayyor".
    const meta = document.createElement('span');
    meta.className = 'turn-meta';
    meta.textContent = formatReadyIn(durationMs);
    row.appendChild(meta);
    last.after(row);
  }

  // ---------------- xabar holati: 🕓 → ✓ → ✓✓ / ⚠️ ----------------
  //   sending   — yuborilmoqda (serverdan tasdiq kutilmoqda)
  //   acked     — serverga yetdi (`chat_ack` yoki `user_message` keldi)
  //   delivered — Claude jarayoni oldi (`user_delivered`) VA navbatda emas
  //   failed    — 2 marta qayta urinishdan keyin ham tasdiq kelmadi
  // Holat hech qachon pasaymaydi (masalan kech kelgan ack ✓✓ ni ✓ ga
  // tushirmaydi) — faqat "failed" qo'lda qayta yuborishda "sending"ga qaytadi.
  const STATUS_RANK = { sending: 1, failed: 1, acked: 2, delivered: 3 };

  function findLine(msgId) {
    if (!msgId) return null;
    return renderTarget().querySelector(`.line[data-msg-id="${CSS.escape(msgId)}"]`);
  }

  function setLineStatus(line, status, force) {
    if (!line) return;
    const el = line.querySelector('.msg-status');
    if (!el) return;
    const cur = line.dataset.status;
    if (!force && cur && STATUS_RANK[cur] > STATUS_RANK[status]) return;
    line.dataset.status = status;
    el.className = `msg-status ${status}`;
    el.textContent = '';
    if (status === 'sending') {
      el.textContent = '🕓';
      el.title = 'Yuborilmoqda…';
    } else if (status === 'acked') {
      el.textContent = '✓';
      el.title = 'Serverga yetdi';
    } else if (status === 'delivered') {
      el.textContent = '✓✓';
      el.title = 'Claude oldi';
    } else if (status === 'failed') {
      el.title = '';
      const entry = App.outbox.get(line.dataset.msgId);
      const label = document.createElement('span');
      label.textContent = entry && entry.needsImages ? '⚠️ Rasm qayta biriktirilsin' : '⚠️ Yetmadi';
      el.appendChild(label);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'msg-retry';
      retry.textContent = entry && entry.needsImages ? 'Matnni yuborish' : 'Qayta yuborish';
      retry.addEventListener('click', () => App.retryOutgoing(line.dataset.msgId));
      el.appendChild(retry);
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'msg-retry msg-drop';
      drop.textContent = '✕';
      drop.title = 'Bekor qilish';
      drop.addEventListener('click', () => App.dropOutgoing(line.dataset.msgId));
      el.appendChild(drop);
    }
  }

  // ✓✓ faqat ikkala shart bajarilganda: server "Claude oldi" dedi VA xabar
  // klientdagi "navbatda" holatidan chiqqan (server SDK'ga xabarni joriy
  // navbat tugashini kutmasdan uzatadi — `sessionManager.js`ga qara).
  function maybeDelivered(line) {
    if (line && line.dataset.delivered === '1' && !line.classList.contains('queued')) {
      setLineStatus(line, 'delivered');
    }
  }

  function addSystemNote(text) {
    const el = document.createElement('div');
    el.className = 'system-note';
    el.textContent = text;
    renderTarget().appendChild(el);
    scrollToBottom();
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'K';
    return (bytes / 1024 / 1024).toFixed(1) + 'M';
  }

  Object.assign(App, { rawTextOf, addBubble, appendMeta, addTurnCopy, findLine, setLineStatus, maybeDelivered, addSystemNote, formatSize });
})();
