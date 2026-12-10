(() => {
  // Ustma-ust oynalar steki va dialoglar `ui-core.js`da (`window.RW`) —
  // "orqaga" tugmasi / Escape boshqaruvi shu yerdan keladi.
  const { openOverlay, requestCloseOverlay, hasOverlay, confirmDialog, promptDialog } = window.RW;

  // Keng ekran (≥1200px): drawer doimiy yon panelga aylanadi (style.css'dagi
  // shu chegara bilan bir xil). Telefonda drawer avvalgidek ochilib-yopiladi.
  const wideMq = window.matchMedia('(min-width: 1200px)');
  const isWide = () => wideMq.matches;

  const messagesEl = document.getElementById('messages');
  const jumpBottomBtn = document.getElementById('jumpBottomBtn');
  const enterModeBtn = document.getElementById('enterModeBtn');
  const projectSwitcher = document.getElementById('projectSwitcher');
  const searchBtn = document.getElementById('searchBtn');
  const searchBar = document.getElementById('searchBar');
  const searchInput = document.getElementById('searchInput');
  const searchCount = document.getElementById('searchCount');
  const searchPrev = document.getElementById('searchPrev');
  const searchNext = document.getElementById('searchNext');
  const searchClose = document.getElementById('searchClose');
  const panelStatus = document.getElementById('panelStatus');
  const statusBody = document.getElementById('statusBody');
  const statusRefreshBtn = document.getElementById('statusRefreshBtn');
  const emergencyBox = document.getElementById('emergencyBox');
  const unbanForm = document.getElementById('unbanForm');
  const unbanIpInput = document.getElementById('unbanIp');
  const allowSshBtn = document.getElementById('allowSshBtn');
  const bannedList = document.getElementById('bannedList');
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsSheet = document.getElementById('settingsSheet');
  const settingsOverlay = document.getElementById('settingsOverlay');
  const settingsCloseBtn = document.getElementById('settingsCloseBtn');
  const themeValue = document.getElementById('themeValue');
  const notifyValue = document.getElementById('notifyValue');
  const notifyGroup = document.getElementById('notifyGroup');
  const accountsValue = document.getElementById('accountsValue');
  const telegramValue = document.getElementById('telegramValue');
  const form = document.getElementById('composer');
  const input = document.getElementById('input');
  const sendBtn = document.getElementById('sendBtn');
  const stopBtn = document.getElementById('stopBtn');
  const statusDot = document.getElementById('statusDot');
  const cwdLabel = document.getElementById('cwdLabel');
  const logoutBtn = document.getElementById('logoutBtn');
  const clearChatBtn = document.getElementById('clearChatBtn');
  const modeBtn = document.getElementById('modeBtn');

  const themeBtn = document.getElementById('themeBtn');
  const notifyBtn = document.getElementById('notifyBtn');
  const filesBtn = document.getElementById('filesBtn');
  const filesBadge = document.getElementById('filesBadge');
  const drawer = document.getElementById('drawer');
  const drawerOverlay = document.getElementById('drawerOverlay');
  const drawerCloseBtn = document.getElementById('drawerCloseBtn');
  const drawerTabs = document.querySelectorAll('.drawer-tab');
  const panelProjects = document.getElementById('panelProjects');
  const panelFiles = document.getElementById('panelFiles');
  const panelBots = document.getElementById('panelBots');
  const botListEl = document.getElementById('botList');
  const pm2StatusBadge = document.getElementById('pm2StatusBadge');
  const rateLimitStats = document.getElementById('rateLimitStats');
  const rateLimitRefreshBtn = document.getElementById('rateLimitRefreshBtn');
  const addProjectBtn = document.getElementById('addProjectBtn');
  const limitBadge = document.getElementById('limitBadge');
  const projectListEl = document.getElementById('projectList');
  const fileBreadcrumbEl = document.getElementById('fileBreadcrumb');
  const gotoRootBtn = document.getElementById('gotoRootBtn');
  const fileTreeEl = document.getElementById('fileTree');
  const newFolderToggle = document.getElementById('newFolderToggle');
  const createFolderForm = document.getElementById('createFolderForm');
  const newFolderNameInput = document.getElementById('newFolderName');
  const uploadFileBtn = document.getElementById('uploadFileBtn');
  const uploadFileInput = document.getElementById('uploadFileInput');
  const uploadStatus = document.getElementById('uploadStatus');
  const fileDownloadBtn = document.getElementById('fileDownloadBtn');
  const fileViewerOverlay = document.getElementById('fileViewerOverlay');
  const fileViewer = document.getElementById('fileViewer');
  const fileViewerName = document.getElementById('fileViewerName');
  const fileViewerContent = document.getElementById('fileViewerContent');
  const fileViewerEditor = document.getElementById('fileViewerEditor');
  const fileEditBtn = document.getElementById('fileEditBtn');
  const fileSaveBtn = document.getElementById('fileSaveBtn');
  const fileViewerCloseBtn = document.getElementById('fileViewerCloseBtn');
  const attachmentRow = document.getElementById('attachmentRow');
  const composerFileInput = document.getElementById('composerFileInput');

  let ws = null;
  let botPollTimer = null;
  let statusPollTimer = null;
  let activeProjectPm2Name = null;
  // Files/images picked in the composer, waiting to go out with the next
  // sent message. Images are inlined as base64 (Claude vision); other files
  // are uploaded into the active project as soon as they're picked, so only
  // their name needs to travel with the chat message.
  let pendingAttachments = [];
  let busy = false;
  let reconnectDelay = 1000;
  let typingEl = null;
  let projectsList = [];
  let activeProjectId = null;
  let currentDir = '.';
  // Non-null while browsing an absolute path outside the active loyiha/project
  // (e.g. via gotoRootBtn's "/root'ga o'tish"). Kept independent of
  // activeProjectId so jumping there never sends switch_project (Claude's
  // active conversation/session stays untouched).
  let browseRoot = null;
  let lastCwd = '';
  let isSwitching = false;
  let prevPending = new Map();
  let currentFilePath = null;
  let currentFileEditable = false;

  // ---------------- skroll boshqaruvi ----------------
  // Avval `scrollToBottom()` har bir xabarda SHARTSIZ chaqirilardi: Claude
  // yozayotganda yuqoriga chiqib biror narsani o'qimoqchi bo'lsangiz, keyingi
  // blok sizni pastga tortib tushirardi. Endi avtomatik skroll faqat
  // foydalanuvchi allaqachon pastda bo'lsa ishlaydi; aks holda pastda "↓"
  // tugmasi paydo bo'ladi.
  const STICK_THRESHOLD_PX = 80;
  let stickToBottom = true;

  // ---------------- chizish maqsadi (tarix uchun DocumentFragment) ----------------
  // Tarix qayta chizilayotganda (`session_state`, "oldingi xabarlar") barcha
  // `add*` funksiyalari ekranga emas, DocumentFragment'ga yozadi — DOM bir
  // marta yangilanadi. Avval 500 tagacha voqea birma-bir qo'shilib, har
  // birida `scrollToBottom()` `scrollHeight`ni o'qirdi (majburiy layout) —
  // telefonda sahifa bir necha soniya qotardi.
  let fragmentTarget = null;
  let replaying = false;
  function renderTarget() { return fragmentTarget || messagesEl; }

  function distanceFromBottom() {
    return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
  }

  function updateJumpButton() {
    if (!jumpBottomBtn) return;
    jumpBottomBtn.classList.toggle('hidden', stickToBottom);
  }

  messagesEl.addEventListener('scroll', () => {
    stickToBottom = distanceFromBottom() < STICK_THRESHOLD_PX;
    if (stickToBottom) jumpBottomBtn.classList.remove('unread');
    updateJumpButton();
  });

  // `force` — foydalanuvchining o'z amali (xabar yuborish, loyiha almashish,
  // tarixni qayta chizish) uchun: bunda skroll har doim pastga tushadi.
  function scrollToBottom(force) {
    // Tarix chizilayotganda chaqirilmaydi — oxirida bir marta.
    if (replaying) return;
    if (force) {
      stickToBottom = true;
      jumpBottomBtn.classList.remove('unread');
    }
    if (!stickToBottom) {
      // Pastda emasmiz — yangi xabar kelganini "↓" tugmasida belgilaymiz.
      jumpBottomBtn.classList.add('unread');
      updateJumpButton();
      return;
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
    updateJumpButton();
  }

  if (jumpBottomBtn) {
    jumpBottomBtn.addEventListener('click', () => {
      messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
      stickToBottom = true;
      jumpBottomBtn.classList.remove('unread');
      updateJumpButton();
    });
  }

  // ---------------- nusxa olish ----------------
  // Telefonda `<pre>` ichidan matn belgilash juda noqulay, holbuki Claude
  // bergan buyruqni nusxalash — bu ilovadagi eng tez-tez qilinadigan
  // amallardan biri.
  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Eski brauzer yoki ruxsat berilmagan holat uchun zaxira usul.
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* qo'lda nusxalash qoladi */ }
      ta.remove();
    }
    if (btn) {
      btn.classList.add('copied');
      btn.setAttribute('aria-label', 'Nusxalandi');
      setTimeout(() => {
        btn.classList.remove('copied');
        btn.setAttribute('aria-label', 'Nusxa olish');
      }, 1400);
    }
  }

  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"/></svg>'
    + '<svg class="copy-done" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  function makeCopyBtn(getText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-btn';
    btn.setAttribute('aria-label', 'Nusxa olish');
    btn.title = 'Nusxa olish';
    btn.innerHTML = COPY_SVG;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyText(getText(), btn);
    });
    return btn;
  }

  // ```lang bloklariga highlight.js (fayl ko'rish oynasidagi kabi). FAQAT
  // yakuniy render'da chaqiriladi — oqim paytida matn oddiy qoladi. Til
  // aniq ko'rsatilmagan yoki hljs bilmaydigan bo'lsa blok o'zgarmaydi.
  function highlightCode(container) {
    if (!window.hljs) return;
    for (const code of container.querySelectorAll('pre > code[data-lang]')) {
      if (code.classList.contains('hljs')) continue;
      const lang = code.dataset.lang.toLowerCase();
      if (!window.hljs.getLanguage(lang)) continue;
      try {
        const out = window.hljs.highlight(code.textContent, { language: lang, ignoreIllegals: true });
        code.innerHTML = out.value;
        code.classList.add('hljs', `language-${lang}`);
      } catch { /* oddiy matn qoladi */ }
    }
  }
  // highlight.js `defer` bilan yuklanadi — tarix undan oldin chizilgan bo'lsa, yuklangach qayta o'tiladi.
  window.addEventListener('load', () => highlightCode(document));

  // Xabar ichidagi har bir kod blokiga nusxa tugmasini qo'shadi.
  function attachCodeCopyButtons(container) {
    for (const pre of container.querySelectorAll('pre')) {
      if (pre.querySelector('.copy-btn')) continue;
      pre.classList.add('has-copy');
      pre.appendChild(makeCopyBtn(() => pre.querySelector('code')?.textContent || pre.textContent));
    }
  }

  // ⚠️ Qo'shtirnoqlar ham escape qilinadi. Avval faqat `& < >` almashtirilardi,
  // lekin funksiya ba'zi joyda ATRIBUT ichida ishlatilardi (masalan
  // `alt="${escapeHtml(att.name)}"`) — u yerda `"` atributdan chiqib ketib
  // XSS'ga yo'l ochardi. Matn konteksti uchun mo'ljallangan funksiyani atribut
  // kontekstida ishlatish — sinf darajasidagi xato, shuning uchun funksiyaning
  // o'zi ham to'liq qilindi.
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Minimal markdown: kod bloklari, inline kod, qalin, kursiv, sarlavhalar,
  // ro'yxatlar, xatboshi.
  //
  // Sarlavha (`## ...`) va ro'yxat (`- ...`) qo'llab-quvvatlanmagani uchun
  // Claude javoblarining katta qismi xom markdown bo'lib ko'rinardi; izohda
  // esa "italic" deyilgan bo'lsa-da, u ham amalga oshirilmagan edi.
  function renderInline(seg) {
    return seg
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      // Kursiv — `**qalin**`dan keyin qo'llanadi, shunda ular to'qnashmaydi.
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  }

  // ---- GFM jadval: | a | b |  va  |---|---| qatori ----
  const TABLE_SEP_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  const isTableSep = (line) => line.includes('|') && TABLE_SEP_RE.test(line);
  const isTableRow = (line) => line.includes('|');

  // Qatorni kataklarga ajratadi: chetdagi `|` olib tashlanadi, `\|` — oddiy belgi.
  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
      else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  function renderTable(head, aligns, rows) {
    const n = head.length;
    const cls = (i) => (aligns[i] ? ` class="al-${aligns[i]}"` : '');
    let html = '<div class="table-wrap"><table><thead><tr>';
    for (let i = 0; i < n; i++) html += `<th${cls(i)}>${renderInline(head[i])}</th>`;
    html += '</tr></thead><tbody>';
    for (const r of rows) {
      html += '<tr>';
      for (let i = 0; i < n; i++) html += `<td${cls(i)}>${renderInline(r[i] || '')}</td>`;
      html += '</tr>';
    }
    return html + '</tbody></table></div>';
  }

  // Bitta blokni (kod bloklari orasidagi matnni) HTML'ga aylantiradi.
  function renderBlock(text) {
    const lines = text.split('\n');
    let html = '';
    let listOpen = false;
    let paragraph = [];

    const flushParagraph = () => {
      if (!paragraph.length) return;
      html += `<p>${renderInline(paragraph.join('<br>'))}</p>`;
      paragraph = [];
    };
    const closeList = () => {
      if (listOpen) { html += '</ul>'; listOpen = false; }
    };

    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (li + 1 < lines.length && isTableRow(line) && isTableSep(lines[li + 1])) {
        flushParagraph(); closeList();
        const head = splitTableRow(line);
        const aligns = splitTableRow(lines[li + 1]).map((c) => {
          const l = c.startsWith(':');
          const r = c.endsWith(':');
          return l && r ? 'c' : (r ? 'r' : '');
        });
        const rows = [];
        let j = li + 2;
        while (j < lines.length && lines[j].trim() && isTableRow(lines[j])) { rows.push(splitTableRow(lines[j])); j++; }
        html += renderTable(head, aligns, rows);
        li = j - 1;
        continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
      if (heading) {
        flushParagraph(); closeList();
        const level = Math.min(6, heading[1].length + 2); // ## -> h4, kichikroq ko'rinsin
        html += `<h${level}>${renderInline(heading[2])}</h${level}>`;
      } else if (bullet) {
        flushParagraph();
        if (!listOpen) { html += '<ul>'; listOpen = true; }
        html += `<li>${renderInline(bullet[1])}</li>`;
      } else if (!line.trim()) {
        flushParagraph(); closeList();
      } else {
        closeList();
        paragraph.push(line);
      }
    }
    flushParagraph();
    closeList();
    return html;
  }

  function renderMarkdown(raw) {
    const text = escapeHtml(raw);
    const parts = text.split(/```([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        let block = parts[i];
        let lang = '';
        const firstLine = block.split('\n')[0];
        if (firstLine && !firstLine.includes(' ') && firstLine.length < 20) {
          lang = firstLine;
          block = block.slice(firstLine.length + 1);
        }
        const langAttr = /^[\w+#.-]+$/.test(lang) ? ` data-lang="${lang}"` : '';
        html += `<pre><code${langAttr}>${block}</code></pre>`;
      } else {
        html += renderBlock(parts[i]);
      }
    }
    return html;
  }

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
  function addTurnCopy() {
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
      const entry = outbox.get(line.dataset.msgId);
      const label = document.createElement('span');
      label.textContent = entry && entry.needsImages ? '⚠️ Rasm qayta biriktirilsin' : '⚠️ Yetmadi';
      el.appendChild(label);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'msg-retry';
      retry.textContent = entry && entry.needsImages ? 'Matnni yuborish' : 'Qayta yuborish';
      retry.addEventListener('click', () => retryOutgoing(line.dataset.msgId));
      el.appendChild(retry);
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'msg-retry msg-drop';
      drop.textContent = '✕';
      drop.title = 'Bekor qilish';
      drop.addEventListener('click', () => dropOutgoing(line.dataset.msgId));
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

  const TOOL_TAGS = {
    Read: 'READ', Write: 'WRITE', Edit: 'EDIT', Bash: 'BASH', PowerShell: 'PS', Grep: 'GREP',
    Glob: 'GLOB', WebFetch: 'WEB', WebSearch: 'SEARCH', Task: 'TASK', TodoWrite: 'TODO',
    mcp__telegram__send_to_telegram: 'TELEGRAM', Skill: 'SKILL',
  };

  // Tool kartochkasining sarlavhasi.
  //
  // ⚠️ Bash uchun avval `description || command` edi — ya'ni Claude izoh
  // bermasa XOM BUYRUQ sarlavhaga tushardi. Qisqa buyruq uchun bu yaxshi
  // ("pm2 restart poster-01 ..." — o'qiladi), lekin ko'p qatorli skript
  // (python heredoc, uzun quvur) bitta qatorga siqilib, o'qib bo'lmaydigan
  // belgi devoriga aylanardi.
  //
  // Endi tartib: Claude'ning izohi -> qisqa bir qatorli buyruq -> oddiy
  // o'zbekcha tavsif (`explainBash`). Xom kod hech qachon sarlavhaga
  // tushmaydi — u kartochka ichida "buyruq" bo'limida ochiladi.
  const INLINE_CMD_MAX = 60;

  function bashLabel(input) {
    if (input.description) return input.description;
    const cmd = (input.command || '').trim();
    if (!cmd) return "Terminal buyrug'i";
    if (!cmd.includes('\n') && cmd.length <= INLINE_CMD_MAX) return cmd;
    return explainBash(cmd).title;
  }

  function toolSummary(name, input) {
    input = input || {};
    if (name === 'Bash' || name === 'PowerShell') return bashLabel(input);
    if (name === 'Read' || name === 'Write' || name === 'Edit') return input.file_path || '';
    if (name === 'Grep') return input.pattern || '';
    if (name === 'Glob') return input.pattern || '';
    if (name === 'WebFetch' || name === 'WebSearch') return input.url || input.query || '';
    if (name === 'mcp__telegram__send_to_telegram') return input.filePath || (input.text || '').slice(0, 80);
    // Skill tooli: `{skill, args?}` (eski CLI'larda `command`).
    if (name === 'Skill') {
      const skillName = String(input.skill || input.command || input.name || '').replace(/^\/+/, '');
      return `Skill: ${skillName}${input.args ? ` ${String(input.args).slice(0, 80)}` : ''}`;
    }
    try { return JSON.stringify(input).slice(0, 200); } catch { return ''; }
  }

  function addToolCard(id, name, input) {
    input = input || {};
    const card = document.createElement('div');
    card.className = 'tool-card';
    card.dataset.toolId = id;
    const tag = TOOL_TAGS[name] || name.toUpperCase();
    const summary = toolSummary(name, input);
    card.innerHTML = `<div class="tool-head"><span class="tool-tag">[${escapeHtml(tag)}]</span><span class="tool-summary"></span><span class="tool-status"></span><span class="tool-actions"></span></div>`;
    const head = card.querySelector('.tool-head');
    // "buyruq / natija / nusxa" tugmalari .tool-actions ichida: kompyuterda
    // avvalgidek sarlavha qatorida, telefonda esa kartochka bosilganda ochiladi.
    const actions = card.querySelector('.tool-actions');
    head.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      card.classList.toggle('open');
    });
    card.querySelector('.tool-summary').textContent = summary;

    // Xom buyruq sarlavhada ko'rinmaydi, lekin kerak bo'lganda ochiladi.
    // Sarlavhada u ko'rsatilganda (qisqa, bir qatorli) takrorlash shart emas.
    const rawCmd = (name === 'Bash' || name === 'PowerShell') ? (input.command || '').trim() : '';
    if (rawCmd && rawCmd !== summary) {
      const cmdToggle = document.createElement('button');
      cmdToggle.type = 'button';
      cmdToggle.className = 'tool-toggle';
      cmdToggle.textContent = 'buyruq';
      cmdToggle.setAttribute('aria-expanded', 'false');

      const cmdWrap = document.createElement('div');
      cmdWrap.className = 'tool-output tool-cmd hidden';
      const pre = document.createElement('pre');
      pre.textContent = rawCmd;
      cmdWrap.appendChild(pre);
      cmdWrap.appendChild(makeCopyBtn(() => rawCmd));

      cmdToggle.addEventListener('click', () => {
        const willShow = cmdWrap.classList.contains('hidden');
        cmdWrap.classList.toggle('hidden', !willShow);
        cmdToggle.setAttribute('aria-expanded', String(willShow));
        cmdToggle.classList.toggle('open', willShow);
      });
      actions.appendChild(cmdToggle);
      card.appendChild(cmdWrap);
    }

    // Nusxa olish — xom buyruq bo'lsa o'sha, aks holda sarlavha.
    if (rawCmd || summary) actions.appendChild(makeCopyBtn(() => rawCmd || summary));
    renderTarget().appendChild(card);
    scrollToBottom();
    return card;
  }

  // Tool natijasi kelganda kartochkani belgilaydi VA chiqish bo'lsa uni
  // ochib-yopiladigan blok sifatida qo'shadi. Avval bu yerda faqat ✓/✗
  // qo'yilardi — xom chiqish klientga umuman kelmasdi.
  function markToolResult(id, isError, output, truncated, fullLength) {
    const card = renderTarget().querySelector(`.tool-card[data-tool-id="${CSS.escape(id)}"]`);
    if (!card) return;
    card.classList.add(isError ? 'error' : 'ok');
    const statusEl = card.querySelector('.tool-status');
    if (statusEl) statusEl.textContent = isError ? '✗' : '✓';
    // ⚠️ `.tool-result` bo'yicha tekshiramiz, `.tool-output` bo'yicha emas:
    // buyruq bloki ham `.tool-output` uslubini ishlatadi va umumiy tekshiruv
    // natija blokini qo'shishga to'sqinlik qilardi.
    if (!output || card.querySelector('.tool-output.tool-result')) return;

    card.classList.add('expandable');
    const actions = card.querySelector('.tool-actions');

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'tool-toggle';
    const lineCount = output.split('\n').length;
    toggle.textContent = `natija (${lineCount} qator)`;
    toggle.setAttribute('aria-expanded', 'false');

    const outWrap = document.createElement('div');
    outWrap.className = 'tool-output tool-result hidden';
    const pre = document.createElement('pre');
    pre.textContent = output;
    outWrap.appendChild(pre);
    if (truncated) {
      const note = document.createElement('div');
      note.className = 'tool-output-note';
      note.textContent = fullLength
        ? `Chiqish qisqartirildi (to'liq hajmi ${fullLength.toLocaleString('uz-UZ')} belgi)`
        : 'Chiqish qisqartirildi';
      outWrap.appendChild(note);
    }
    outWrap.appendChild(makeCopyBtn(() => output));

    toggle.addEventListener('click', () => {
      const willShow = outWrap.classList.contains('hidden');
      outWrap.classList.toggle('hidden', !willShow);
      toggle.setAttribute('aria-expanded', String(willShow));
      toggle.classList.toggle('open', willShow);
      if (willShow) scrollToBottom();
    });

    actions.appendChild(toggle);
    card.appendChild(outWrap);
  }

  // Ruxsat so'rovini texnik bo'lmagan odam ham tushunadigan qisqa jumlaga
  // aylantiradi. Xom `input` pastda "texnik tafsilot" sifatida baribir
  // ko'rinadi (pcmd-full) — bu shunchaki birinchi qatorni tushunarli qiladi.
  function describeToolCall(name, input) {
    input = input || {};
    switch (name) {
      case 'Bash':
      case 'PowerShell':
        // ⚠️ Avval bu yerda XOM BUYRUQ qaytarilardi
        // ("Terminal buyrug'i ishga tushiriladi: cd /x && git log --oneline...").
        // Dasturlashni bilmaydigan odam uchun bu hech narsa anglatmasdi, va
        // eng yomoni — kartochkaning eng ko'zga tashlanadigan joyini
        // egallardi, Claude'ning o'z tushuntirishi esa pastda, mayda
        // shriftda qolardi. Endi tushuntirish `explainBash()`dan keladi,
        // xom buyruq esa "texnik tafsilot" ostiga tushadi.
        return explainBash(input.command || '').title;
      case 'Edit': {
        const fname = (input.file_path || '').split(/[\\/]/).pop() || input.file_path || 'fayl';
        return `"${fname}" faylida o'zgartirish kiritiladi`;
      }
      case 'Write': {
        const fname = (input.file_path || '').split(/[\\/]/).pop() || input.file_path || 'fayl';
        return `"${fname}" fayli yaratiladi/qayta yoziladi`;
      }
      case 'NotebookEdit':
        return `"${input.notebook_path || 'notebook'}" tahrirlanadi`;
      case 'WebFetch':
        return `Veb-sahifa ochiladi: ${input.url || ''}`;
      case 'WebSearch':
        return `Internetdan qidiriladi: ${input.query || ''}`;
      case 'mcp__telegram__send_to_telegram':
        return input.filePath
          ? `Telegram orqali adminga fayl yuboriladi: "${input.filePath}"`
          : "Telegram orqali adminga xabar yuboriladi";
      default:
        return null;
    }
  }

  // `explainBash` va `RISK_LABEL` — `bash-explain.js` modulida
  // (DOM'ga bog'liq emas, shuning uchun test bilan qoplangan:
  // `test/bashExplain.test.js`).
  const { explainBash, RISK_LABEL } = window.RW;

  // Oddiy, kutubxonasiz qatorma-qator diff (Edit tool uchun old_string/
  // new_string). Katta o'zgarishlarda to'liq algoritm emas — faqat
  // qaysi qatorlar olib tashlangan/qo'shilganini vizual ko'rsatadi.
  function renderLineDiff(oldStr, newStr) {
    const oldLines = String(oldStr || '').split('\n');
    const newLines = String(newStr || '').split('\n');
    const wrap = document.createElement('div');
    wrap.className = 'diff-view';
    for (const line of oldLines) {
      const row = document.createElement('div');
      row.className = 'diff-line diff-del';
      row.textContent = '- ' + line;
      wrap.appendChild(row);
    }
    for (const line of newLines) {
      const row = document.createElement('div');
      row.className = 'diff-line diff-add';
      row.textContent = '+ ' + line;
      wrap.appendChild(row);
    }
    return wrap;
  }

  // Ruxsat kartochkasi — dasturlashni bilmaydigan odam uchun qayta qurildi.
  //
  // Avvalgi tartib teskari edi: eng ko'zga tashlanadigan qatorda XOM BUYRUQ
  // turardi (`cd /x && git log --oneline -10 2>/dev/null; echo "==="...`),
  // Claude'ning o'z tushuntirishi esa pastda, mayda mono shriftda qolardi.
  // Natijada "nimaga ruxsat berayotganimni bilmay qoldim" degan holat.
  //
  // Yangi tartib:
  //   1) xavf darajasi (rangli yorliq) — "faqat o'qiydi" / "xavfli" ...
  //   2) oddiy o'zbekcha tushuntirish  — `explainBash()`dan
  //   3) Claude nima demoqchi bo'lgani — tool'ning o'z `description`i
  //   4) xom buyruq — yopiq holda, "texnik tafsilot" ostida
  function addPermissionCard(reqId, name, input) {
    input = input || {};
    const card = document.createElement('div');
    const isBash = name === 'Bash' || name === 'PowerShell';
    const rawCommand = isBash ? (input.command || '') : (toolSummary(name, input) || '');
    const explained = isBash ? explainBash(rawCommand) : { risk: null, title: describeToolCall(name, input) };
    // Fayl yozish/tahrirlash uchun xavf darajasini o'zimiz belgilaymiz.
    const risk = explained.risk
      || (name === 'Write' || name === 'Edit' || name === 'NotebookEdit' || name === 'mcp__telegram__send_to_telegram' ? 'write' : 'unknown');
    card.className = `permission-card risk-${risk}`;

    card.innerHTML = `
      <div class="ptitle">ruxsat kerak <span class="ptag">[${escapeHtml(name)}]</span></div>
      <div class="prisk"><span class="prisk-dot"></span><span class="prisk-text"></span></div>
      <div class="pfriendly"></div>
      <div class="pintent hidden"><span class="pintent-label">Claude nima qilmoqchi:</span> <span class="pintent-text"></span></div>
      <button type="button" class="pcmd-toggle">texnik tafsilot</button>
      <div class="pcmd-full hidden"><pre><code></code></pre></div>
      <div class="permission-diff-slot"></div>
      <div class="permission-actions">
        <button class="allow">Ruxsat berish</button>
        <button class="deny">Rad etish</button>
      </div>`;

    card.querySelector('.prisk-text').textContent = RISK_LABEL[risk] || RISK_LABEL.unknown;
    card.querySelector('.pfriendly').textContent = explained.title || 'Amal bajariladi';

    // Claude o'z `description`ini bergan bo'lsa uni ham ko'rsatamiz — u
    // ko'pincha kontekstni aniqroq aytadi ("Show git log of rootweb").
    if (isBash && input.description) {
      const intent = card.querySelector('.pintent');
      intent.classList.remove('hidden');
      intent.querySelector('.pintent-text').textContent = input.description;
    }

    // Xom buyruq — yopiq holda. Nusxa olish tugmasi ham shu yerda.
    const full = card.querySelector('.pcmd-full');
    const toggle = card.querySelector('.pcmd-toggle');
    if (rawCommand) {
      full.querySelector('code').textContent = rawCommand.slice(0, 4000);
      full.appendChild(makeCopyBtn(() => rawCommand));
      toggle.addEventListener('click', () => {
        const willShow = full.classList.contains('hidden');
        full.classList.toggle('hidden', !willShow);
        toggle.textContent = willShow ? 'yashirish' : 'texnik tafsilot';
        toggle.classList.toggle('open', willShow);
      });
    } else {
      toggle.remove();
      full.remove();
    }

    if (name === 'Edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string') {
      card.querySelector('.permission-diff-slot').appendChild(renderLineDiff(input.old_string, input.new_string));
    }

    const respond = (approve) => {
      send({ type: 'permission', id: reqId, approve });
      const resolved = document.createElement('div');
      resolved.className = 'permission-resolved ' + (approve ? 'ok' : 'deny');
      resolved.innerHTML = `<span class="permission-resolved-icon">${approve ? '✓' : '✗'}</span><span class="tool-tag">[${escapeHtml(name)}]</span><span class="permission-resolved-text"></span>`;
      resolved.querySelector('.permission-resolved-text').textContent = explained.title || rawCommand.slice(0, 70);
      card.replaceWith(resolved);
    };
    card.querySelector('.allow').addEventListener('click', () => respond(true));
    card.querySelector('.deny').addEventListener('click', () => respond(false));
    renderTarget().appendChild(card);
    scrollToBottom();
  }

  // Claude's AskUserQuestion tool: 1-4 questions, each with 2-4 clickable
  // options plus an always-available free-text "Boshqa" fallback. The tool
  // call only resolves once every question in the batch has an answer.
  function addQuestionCard(reqId, questions) {
    const card = document.createElement('div');
    card.className = 'permission-card question-card';
    const answers = {};

    function trySubmit() {
      if (Object.keys(answers).length < questions.length) return;
      send({ type: 'question_answer', id: reqId, answers });
      const resolved = document.createElement('div');
      resolved.className = 'permission-resolved ok';
      resolved.innerHTML = '<span class="permission-resolved-icon">✓</span><span class="tool-tag">[Savol]</span><span class="permission-resolved-text"></span>';
      resolved.querySelector('.permission-resolved-text').textContent = Object.values(answers).join(' · ');
      card.replaceWith(resolved);
    }

    for (const q of questions) {
      const block = document.createElement('div');
      block.className = 'question-block';
      block.innerHTML = `<div class="ptitle"><span class="ptag"></span></div><div class="question-text"></div><div class="question-options"></div><div class="question-other-row"><input type="text" placeholder="Boshqa..."><button type="button"></button></div>`;
      block.querySelector('.ptag').textContent = q.header || '';
      block.querySelector('.question-text').textContent = q.question || '';
      const optsWrap = block.querySelector('.question-options');
      const otherInput = block.querySelector('.question-other-row input');
      const otherBtn = block.querySelector('.question-other-row button');
      otherBtn.textContent = q.multiSelect ? 'Tasdiqlash' : '→';
      const buttons = [];

      function lockQuestion() {
        buttons.forEach((b) => { b.disabled = true; });
        otherInput.disabled = true;
        otherBtn.disabled = true;
      }

      for (const opt of (q.options || [])) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'question-option';
        btn.innerHTML = '<span class="question-option-label"></span><span class="question-option-desc"></span>';
        btn.querySelector('.question-option-label').textContent = opt.label;
        btn.querySelector('.question-option-desc').textContent = opt.description || '';
        btn.addEventListener('click', () => {
          if (q.multiSelect) {
            btn.classList.toggle('selected');
            return;
          }
          btn.classList.add('selected');
          answers[q.question] = opt.label;
          lockQuestion();
          trySubmit();
        });
        buttons.push(btn);
        optsWrap.appendChild(btn);
      }

      const confirmQuestion = () => {
        const otherText = otherInput.value.trim();
        if (q.multiSelect) {
          const picked = buttons.filter((b) => b.classList.contains('selected'))
            .map((b) => b.querySelector('.question-option-label').textContent);
          if (otherText) picked.push(otherText);
          if (!picked.length) return;
          answers[q.question] = picked.join(', ');
        } else {
          if (!otherText) return;
          answers[q.question] = otherText;
        }
        lockQuestion();
        trySubmit();
      };
      otherBtn.addEventListener('click', confirmQuestion);
      otherInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); confirmQuestion(); }
      });

      card.appendChild(block);
    }

    renderTarget().appendChild(card);
    scrollToBottom();
  }

  // ---------------- faollik ko'rsatkichi ----------------
  // "generating" yonida "oxirgi faollik: Ns oldin" — serverdan har qanday
  // mazmunli voqea kelganda nolga tushadi. 60s'dan oshsa sariq: bu "Claude
  // jim, lekin hali ishlayapti (uzoq buyruq)" yoki "nimadir qotdi" degan
  // signal — foydalanuvchi endi ko'r-ko'rona kutmaydi.
  const ACTIVITY_STALE_SEC = 60;
  // Bular Claude'ning ishi haqida hech narsa demaydi — hisobga olinmaydi.
  const NON_ACTIVITY_EVENTS = new Set(['pong', 'chat_ack', 'rate_limit_data', 'rx', 'commands']);
  let lastActivityAt = Date.now();

  function formatAgo(sec) {
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    return `${m} daq ${sec % 60}s`;
  }

  function updateActivityLabel() {
    if (!typingEl) return;
    const label = typingEl.querySelector('.activity');
    if (!label) return;
    const sec = Math.max(0, Math.floor((Date.now() - lastActivityAt) / 1000));
    label.textContent = `oxirgi faollik: ${formatAgo(sec)} oldin`;
    typingEl.classList.toggle('stale', sec >= ACTIVITY_STALE_SEC);
  }
  setInterval(updateActivityLabel, 1000);

  function showTyping() {
    // Tarix chizilayotganda indikator fragment'dan OLDIN ekranga tushib,
    // tepada qolib ketardi — `session_state` oxirida `setBusy` o'zi ko'rsatadi.
    if (replaying) return;
    if (typingEl) return;
    typingEl = document.createElement('div');
    typingEl.className = 'typing';
    typingEl.innerHTML = '<span class="dim">generating</span><span class="cursor-blink">▋</span><span class="activity"></span>';
    messagesEl.appendChild(typingEl);
    updateActivityLabel();
    scrollToBottom();
  }

  function hideTyping() {
    if (typingEl) { typingEl.remove(); typingEl = null; }
  }

  // ---------------- streaming (javob bo'laklab chiqadi) ----------------
  //
  // Server `assistant_delta {mid, idx, text}` bo'laklarini yuboradi (tarixga
  // yozilmaydi), oxirida yakuniy `assistant {mid, text}` keladi (tarixga
  // yoziladi). Bo'laklar `mid`+`idx` bo'yicha bitta pufakchaga yig'iladi;
  // yakuniy xabar shu pufakchani markdown bilan QAYTA chizadi — yangi
  // pufakcha ochilmaydi, dublikat bo'lmaydi.
  //
  // Ekran har bo'lakda emas, `requestAnimationFrame` bilan ko'pi bilan
  // ~60ms'da bir yangilanadi — Claude sekundiga o'nlab bo'lak yuboradi va
  // har birida layout qilish telefonni qotirardi.
  const STREAM_FLUSH_MS = 60;
  const streamBubbles = []; // { key, mid, line, textEl, text, dirty }
  // Yakunlangan oqimlar — kech kelgan bo'lak yangi pufakcha ochmasin.
  const finishedStreams = new Set();
  let streamFlushScheduled = false;
  let lastStreamFlushAt = 0;

  function streamKey(mid, idx) { return `${mid || ''}:${idx == null ? '' : idx}`; }

  function onAssistantDelta(msg) {
    const key = streamKey(msg.mid, msg.idx);
    if (finishedStreams.has(key)) return;
    let sb = streamBubbles.find((b) => b.key === key);
    if (!sb) {
      hideTyping();
      const content = addBubble('assistant', '', null, { streaming: true });
      const line = content.closest('.line');
      line.classList.add('streaming');
      sb = { key, mid: msg.mid || null, line, textEl: content.querySelector('.line-text'), text: '', dirty: false };
      streamBubbles.push(sb);
      showTypingAtEnd();
    }
    sb.text += msg.text || '';
    sb.dirty = true;
    scheduleStreamFlush();
  }

  function scheduleStreamFlush() {
    if (streamFlushScheduled) return;
    streamFlushScheduled = true;
    const wait = Math.max(0, STREAM_FLUSH_MS - (performance.now() - lastStreamFlushAt));
    setTimeout(() => requestAnimationFrame(flushStream), wait);
  }

  function flushStream() {
    streamFlushScheduled = false;
    lastStreamFlushAt = performance.now();
    let changed = false;
    for (const sb of streamBubbles) {
      if (!sb.dirty) continue;
      sb.textEl.textContent = sb.text;
      rawTextOf.set(sb.line, sb.text);
      sb.dirty = false;
      changed = true;
    }
    if (changed) scrollToBottom();
  }

  // Oqimdagi pufakchani yakuniy matn bilan markdown qilib qayta chizadi va
  // nusxa tugmasini qo'shadi.
  function finalizeStream(sb, finalText) {
    const text = finalText != null ? finalText : sb.text;
    sb.textEl.innerHTML = renderMarkdown(text);
    highlightCode(sb.textEl);
    attachCodeCopyButtons(sb.textEl);
    rawTextOf.set(sb.line, text);
    sb.line.classList.remove('streaming');
    appendMeta(sb.line, sb.line.querySelector('.line-content'), 'assistant');
    const i = streamBubbles.indexOf(sb);
    if (i >= 0) streamBubbles.splice(i, 1);
    finishedStreams.add(sb.key);
    if (finishedStreams.size > 200) finishedStreams.delete(finishedStreams.values().next().value);
  }

  // Yakuniy `assistant` xabari: shu `mid`ning eng eski ochiq pufakchasini
  // yakunlaydi. Mos pufakcha bo'lmasa (eski server, tarix, oqim boshi
  // o'tkazib yuborilgan) — `false`, chaqiruvchi oddiy pufakcha ochadi.
  function finalizeStreamFor(msg) {
    if (!msg.mid) return false;
    const sb = streamBubbles.find((b) => b.mid === msg.mid);
    if (!sb) return false;
    finalizeStream(sb, msg.text);
    return true;
  }

  // Navbat tugadi/xato/uzilish — yakuniy xabari kelmagan pufakchalar
  // to'plangan matn bilan yopiladi (ekranda yarim holatda qotib qolmasin).
  function finalizeAllStreams() {
    for (const sb of [...streamBubbles]) finalizeStream(sb, null);
  }

  // Avval assistant/tool voqeasida indikator butunlay olib tashlanardi va
  // navbat tugaguncha qaytib chiqmasdi — ya'ni aynan Claude uzoq jim
  // qolgan paytda ekranda hech qanday "ishlayapti" belgisi bo'lmasdi.
  // Endi band bo'lsa indikator har doim eng pastga ko'chiriladi.
  function showTypingAtEnd() {
    if (!busy) return;
    if (typingEl && typingEl !== messagesEl.lastElementChild) hideTyping();
    showTyping();
  }

  function setBusy(v) {
    busy = v;
    // Yuborish tugmasi band holatda ham KO'RINADI. Avval u yashirilardi va
    // `submit` handleri ham `if (busy) return` bilan to'sib turardi — ya'ni
    // Claude ishlayotganda unga qo'shimcha ko'rsatma yozib bo'lmasdi.
    // Terminaldagi Claude Code'da esa bu mumkin: yozgan xabaringiz navbatga
    // tushadi va joriy navbat tugagach uzatiladi. Server tomonida navbat
    // (`messageQueue`) allaqachon bor edi — faqat interfeys to'sib turardi.
    sendBtn.style.display = 'flex';
    stopBtn.style.display = v ? 'flex' : 'none';
    input.placeholder = v ? "Qo'shimcha ko'rsatma yozing (navbatga tushadi)..." : 'Xabar yozing...';
    statusDot.className = 'status-dot ' + (v ? 'working' : (ws && ws.readyState === 1 ? 'connected' : ''));
    if (v) showTyping(); else hideTyping();
    reflectActiveBusy(v);
  }

  // Faol loyihaning "band" belgisi (yon panel / drawer) darhol o'zgarsin —
  // server ro'yxati (`/api/projects`) keyingi yangilanishda tasdiqlaydi.
  function reflectActiveBusy(v) {
    const p = projectsList.find((x) => x.id === activeProjectId);
    if (!p || !!p.busy === !!v) return;
    p.busy = !!v;
    // Keyingi server javobi (farq qilsa ham, qilmasa ham) qayta chizilsin.
    lastProjectsSignature = '';
    renderProjectList();
  }

  // `true`/`false` qaytaradi — chaqiruvchi ulanish yo'qligini bilib,
  // xabarni yo'qotmasdan navbatga qo'ya olishi uchun (pastga qarang).
  function send(obj) {
    if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; }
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
  let sessionProjectId = null;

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
    const sock = ws;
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
      if (outbox.get(entry.id) !== entry || entry.status !== 'sending' || ws !== sock) {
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
    forceReconnect();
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
    if (busy && line && !line.classList.contains('queued')) markQueued(line.querySelector('.line-content'), id);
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
      if (entry.status === 'sending' && entry.sentSock && entry.sentSock === ws) {
        // Shu ulanish orqali allaqachon yuborilgan va hali kutilmoqda —
        // faqat holatini qayta ko'rsatamiz.
        setLineStatus(findLine(entry.id), 'sending', true);
        resent = true;
      } else if (entry.status !== 'failed') {
        if (busy) markQueued(findLine(entry.id).querySelector('.line-content'), entry.id);
        sendOutgoing(entry);
        resent = true;
      }
    }
    persistOutbox();
    return resent;
  }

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
    if (!ws || ws.readyState !== 1) return;
    if (pongTimer) return; // allaqachon javob kutilmoqda
    // Katta xabar (rasm) yuklanayotgan bo'lsa ping uning ORTIDA navbatda
    // turadi va pong 8s ichida qaytmaydi — yuklash noto'g'ri uzilardi.
    // Bu paytda ulanish tirikligini `watchUpload` (bufferedAmount
    // kamayishi) kuzatadi.
    if (ws.bufferedAmount > 0) return;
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
    const old = ws;
    ws = null;
    if (old) { try { old.close(); } catch { /* noop */ } }
    statusDot.className = 'status-dot';
    connect();
  }

  function onBackToLife() {
    if (!ws || ws.readyState === 2 || ws.readyState === 3) {
      forceReconnect();
    } else if (ws.readyState === 1) {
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
    ws = sock;

    sock.addEventListener('open', () => {
      if (ws !== sock) return;
      reconnectDelay = 1000;
      statusDot.className = 'status-dot connected';
      // ⚠️ Avval YO'Q edi: server HAR BIR yangi ulanishda (shu jumladan
      // qayta ulanishda) avtomatik "eng oxirgi ishlatilgan loyiha"ga
      // ulardi (`index.js`dagi `attachToProject(projects.list()[0])`) —
      // siz qaysi chatda turgan bo'lsangiz ham emas. Natijada tarmoq
      // uzilib-qayta ulanganda chat sababsiz BOSHQA loyihaga sakrab
      // o'tardi. Endi qayta ulanishda (`activeProjectId` allaqachon
      // ma'lum bo'lsa) darhol o'sha loyihaga qaytib so'raymiz.
      if (activeProjectId) send({ type: 'switch_project', id: activeProjectId });
      // Yuborilmay qolgan xabarlar bu yerda EMAS, `session_state` kelganda
      // qayta yuboriladi (`replayOutbox`): shunda ular to'g'ri loyihaga va
      // ekrandagi tarix bilan solishtirilgan holda ketadi.
    });

    sock.addEventListener('close', () => {
      // Eskirgan soket (forceReconnect allaqachon yangisini ochgan) —
      // ikkinchi qayta ulanishni rejalashtirmaymiz.
      if (ws !== sock) return;
      statusDot.className = 'status-dot';
      clearTimeout(pongTimer);
      pongTimer = null;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 1.6, 15000);
    });

    sock.addEventListener('error', () => { try { sock.close(); } catch { /* noop */ } });

    sock.addEventListener('message', (ev) => {
      if (ws !== sock) return;
      // Istalgan server xabari — ulanish tirik.
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!NON_ACTIVITY_EVENTS.has(msg.type)) lastActivityAt = Date.now();
      handleMessage(msg);
      if (PROJECT_STATE_EVENTS.has(msg.type)) scheduleProjectsRefresh();
    });
  }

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
    const prevTarget = fragmentTarget;
    const prevReplaying = replaying;
    fragmentTarget = frag;
    replaying = true;
    try {
      for (const evt of events) handleMessage(evt, true);
    } finally {
      fragmentTarget = prevTarget;
      replaying = prevReplaying;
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
        lastCwd = msg.cwd || '';
        renderCwdLabel(lastCwd);
        setSlashCommands(msg.commands);
        syncActiveProjectFromCwd(msg.cwd);
        setActiveMode(msg.permissionMode || 'default');
        activeProjectPm2Name = msg.pm2Name || null;
        if (activeProjectPm2Name) loadBotList(); else pm2StatusBadge.classList.add('hidden');
        messagesEl.innerHTML = '';
        // DOM tozalandi — navbat kuzatuvi ham nolga tushadi, aks holda
        // mavjud bo'lmagan elementlarga ishora qilib qolardi.
        queuedIds.length = 0;
        streamBubbles.length = 0;
        hideTyping();
        if (msg.projectId) sessionProjectId = msg.projectId;
        lastActivityAt = Date.now() - (Number(msg.lastActivityAgoMs) || 0);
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
        if (replayOutbox(sessionProjectId, historyIds)) setBusy(true);
        // Tarix qayta chizilgandan keyin har doim pastga tushamiz — bu
        // foydalanuvchining o'z amali (ulanish/loyiha almashish) natijasi.
        scrollToBottom(true);
        if (isSwitching) {
          addSystemNote("Loyiha almashtirildi: " + (msg.cwd || ''));
          isSwitching = false;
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
          notify('Ruxsat kerak', `[${msg.name}] ${toolSummary(msg.name, msg.input)}`.slice(0, 140));
        }
        break;
      case 'question_request':
        hideTyping();
        addQuestionCard(msg.id, msg.questions || []);
        if (!isReplay && document.hidden) {
          const first = (msg.questions && msg.questions[0]) || {};
          notify('Savol bor', first.question || 'Javob kerak');
        }
        break;
      // Tarixdagi eski holat voqealari joriy holatni buzmasin: rejim va
      // "band" holati `session_state`da aniq keladi. Bu ayniqsa "oldingi
      // xabarlarni ko'rsatish"da muhim — u Claude ishlayotgan paytda ham
      // bosilishi mumkin.
      case 'permission_mode':
        if (!isReplay) setActiveMode(msg.mode);
        break;
      case 'busy':
        if (!isReplay) setBusy(!!msg.value);
        break;
      // "/" menyusi ro'yxati yangilandi (sessiya ochilgach yoki init kelgach).
      case 'commands':
        setSlashCommands(msg.commands);
        break;
      case 'result': {
        if (isReplay) {
          if (msg.isError) addSystemNote('⚠️ ' + (msg.message || 'Xatolik yuz berdi'));
          addTurnCopy();
          break;
        }
        finalizeAllStreams();
        addTurnCopy();
        // Bitta navbat tugadi. Navbatda kutayotgan xabar bo'lsa — endi
        // uning navbati keldi, ya'ni ish DAVOM etadi va "band" holatini
        // saqlab qolamiz. Aks holda ish tugadi.
        const stillWorking = releaseOldestQueued();
        setBusy(stillWorking);
        if (msg.isError) addSystemNote('⚠️ ' + (msg.message || 'Xatolik yuz berdi'));
        if (!isReplay && document.hidden && !stillWorking) {
          notify('Claude tugatdi', msg.isError ? (msg.message || 'Xatolik yuz berdi') : 'Vazifa yakunlandi');
        }
        break;
      }
      case 'rate_limit_data':
        rateLimitState = msg.data;
        rateLimitLoaded = true;
        // Limit endi sozlamalar panelida ko'rsatiladi (drawer'dagi tabda emas)
        if (settingsSheet.classList.contains('open')) renderRateLimits();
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
    if (!text && pendingAttachments.length === 0) return;
    if (pendingAttachments.some((a) => a.uploading)) {
      addSystemNote('⚠️ Fayl hali yuklanmoqda, kuting...');
      return;
    }
    const images = pendingAttachments.filter((a) => a.kind === 'image');
    const fileNames = pendingAttachments.filter((a) => a.kind === 'file').map((a) => a.uploadedName);
    let outgoingText = text;
    if (fileNames.length) {
      outgoingText += (text ? '\n\n' : '') + `[Ilova qilingan fayllar: ${fileNames.join(', ')}]`;
    }

    const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const content = addBubble('user', text || '(ilova)', pendingAttachments, { msgId, status: 'sending', raw: outgoingText });
    // Band bo'lsa xabar darhol uzatilmaydi — buni ochiq ko'rsatamiz, aks
    // holda foydalanuvchi "yubordimmi yo'qmi?" deb qoladi.
    if (busy) markQueued(content, msgId);
    scrollToBottom(true); // o'z xabaringizni yuborganda har doim pastga
    const payload = { type: 'chat', id: msgId, text: outgoingText, images: images.map((a) => ({ mediaType: a.mediaType, data: a.data })) };
    // Xabar serverdan `chat_ack` olmaguncha outbox'da (va localStorage'da)
    // turadi: zombi ulanish, qayta ulanish va F5 dan omon qoladi.
    const entry = {
      id: msgId,
      projectId: sessionProjectId,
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
    pendingAttachments = [];
    renderAttachments();
    setBusy(true);
  });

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
      cyclePermissionMode();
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
    openPillMenu(enterModeBtn, [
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

  // ---------------- mavzu (tizim / claude / qora / yorug') ----------------
  // "tizim" varianti qo'shildi: telefon kechqurun avtomatik qorong'i rejimga
  // o'tsa, ilova ham o'tadi. Avval faqat 3 ta qo'lda tanlanadigan mavzu bor
  // edi va `prefers-color-scheme` umuman ishlatilmasdi.
  const THEME_ORDER = ['system', 'claude', 'black', 'light'];
  const THEME_LABEL = { system: 'Tizim', claude: 'Claude', black: "Qora", light: "Yorug'" };
  const THEME_COLOR = { claude: '#262624', black: '#050505', light: '#faf9f5' };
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
  let rateLimitState = null;
  let rateLimitLoaded = false;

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
    if (!rateLimitLoaded) {
      rateLimitStats.innerHTML = '<div class="empty-hint">Yuklanmoqda…</div>';
      return;
    }
    if (!rateLimitState || !rateLimitState.rate_limits_available) {
      rateLimitStats.innerHTML = '<div class="empty-hint">Bu hisob turi uchun limit ma\'lumoti mavjud emas.</div>';
      return;
    }
    const rl = rateLimitState.rate_limits || {};
    const plan = rateLimitState.subscription_type ? rateLimitState.subscription_type.toUpperCase() : '';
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
      loadBotList();
      startBotPolling();
    } else if (activeTab && activeTab.dataset.tab === 'status') {
      loadStatus();
      startStatusPolling();
    }
  }

  // Haqiqiy yopish — faqat `popstate` orqali chaqiriladi.
  function doCloseDrawer() {
    drawer.classList.remove('open');
    drawerOverlay.classList.remove('show');
    setTimeout(() => drawerOverlay.classList.add('hidden'), 180);
    // Keng ekranda panel ko'rinishda qoladi — uning tablari yangilanib tursin.
    if (!isWide()) {
      stopBotPolling();
      stopStatusPolling();
    }
  }

  function closeDrawer() {
    requestCloseOverlay('drawer');
  }

  filesBtn.addEventListener('click', () => {
    openDrawer();
    fetchProjects();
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
      else { openDrawer(); fetchProjects(); }
    }
  });

  // ---------------- composer attachments (rasm / fayl biriktirish) ----------------

  const attachBtn = document.getElementById('attachBtn');
  attachBtn.addEventListener('click', () => composerFileInput.click());

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("fayl o'qilmadi"));
      reader.readAsDataURL(file);
    });
  }

  function renderAttachments() {
    attachmentRow.classList.toggle('hidden', pendingAttachments.length === 0);
    attachmentRow.innerHTML = '';
    for (const att of pendingAttachments) {
      const chip = document.createElement('div');
      chip.className = `attachment-chip ${att.kind}${att.uploading ? ' uploading' : ''}`;
      if (att.kind === 'image') {
        // Rasm DOM API bilan yasaladi, satr sifatida emas: avval fayl nomi
        // `alt="..."` atributiga escape'siz (qo'shtirnoqsiz) qo'yilardi va
        // `x" onerror="..."` nomli fayl kod ishga tushirardi.
        const img = document.createElement('img');
        img.src = att.previewUrl;
        img.alt = att.name;
        chip.appendChild(img);
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'attachment-remove';
        rm.setAttribute('aria-label', "O'chirish");
        rm.innerHTML = '&times;';
        chip.appendChild(rm);
      } else {
        chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg><span class="attachment-file-name"></span><button type="button" class="attachment-remove" aria-label="O'chirish">&times;</button>`;
        chip.querySelector('.attachment-file-name').textContent = att.uploading ? `${att.name}…` : att.name;
      }
      chip.querySelector('.attachment-remove').addEventListener('click', () => {
        pendingAttachments = pendingAttachments.filter((a) => a.id !== att.id);
        renderAttachments();
      });
      attachmentRow.appendChild(chip);
    }
  }

  async function addImageAttachment(file) {
    if (file.size > 5 * 1024 * 1024) {
      addSystemNote(`⚠️ "${file.name}" juda katta (rasm 5MB dan oshmasin)`);
      return;
    }
    const dataUrl = await readFileAsDataUrl(file);
    pendingAttachments.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: 'image',
      name: file.name,
      mediaType: file.type || 'image/png',
      data: dataUrl.slice(dataUrl.indexOf(',') + 1),
      previewUrl: dataUrl,
    });
    renderAttachments();
  }

  async function addFileAttachment(file) {
    if (!activeProjectId) {
      addSystemNote('⚠️ Avval loyiha yuklanishini kuting');
      return;
    }
    const att = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: 'file',
      name: file.name,
      uploading: true,
    };
    pendingAttachments.push(att);
    renderAttachments();
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/files/upload?projectId=${encodeURIComponent(activeProjectId)}&dir=.`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Yuklashda xatolik');
      att.uploading = false;
      att.uploadedName = data.name;
    } catch (err) {
      pendingAttachments = pendingAttachments.filter((a) => a.id !== att.id);
      addSystemNote(`⚠️ "${file.name}" yuklanmadi: ${err.message}`);
    }
    renderAttachments();
  }

  composerFileInput.addEventListener('change', async () => {
    const files = Array.from(composerFileInput.files || []);
    composerFileInput.value = '';
    for (const file of files) {
      if (file.type.startsWith('image/')) await addImageAttachment(file);
      else await addFileAttachment(file);
    }
  });

  // Ctrl+V bilan rasm/fayl joylash — faqat clipboard'da haqiqiy fayl bo'lsa
  // ushlab qolinadi, oddiy matn joylash odatdagidek ishlayveradi.
  input.addEventListener('paste', (e) => {
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
    const fileItems = items.filter((it) => it.kind === 'file');
    if (!fileItems.length) return;
    e.preventDefault();
    for (const it of fileItems) {
      const file = it.getAsFile();
      if (!file) continue;
      if (file.type.startsWith('image/')) addImageAttachment(file);
      else addFileAttachment(file);
    }
  });

  const MODE_ORDER = ['default', 'plan', 'acceptEdits'];
  const MODE_LABEL = { default: "Ruxsat: so'raydi", plan: 'Reja', acceptEdits: 'Ruxsat: avto' };
  const MODE_INFO = {
    default: "Har bir fayl o'zgarishi va buyruq oldidan ruxsat so'raydi",
    acceptEdits: "Fayl yozish so'rovsiz; xavfli buyruqlar baribir ruxsat so'raydi",
    plan: "Faqat reja tuzadi, hech narsani o'zgartirmaydi",
  };

  // Pill tugmalari uchun qisqa tushuntirishli menyu (tugma tepasida ochiladi).
  let pillMenuEl = null;
  function closePillMenu() {
    if (!pillMenuEl) return;
    pillMenuEl.remove();
    pillMenuEl = null;
    document.removeEventListener('pointerdown', onPillMenuOutside, true);
    document.removeEventListener('keydown', onPillMenuKey, true);
  }
  function onPillMenuOutside(e) {
    if (pillMenuEl && !pillMenuEl.contains(e.target) && !e.target.closest('.mode-pill')) closePillMenu();
  }
  function onPillMenuKey(e) { if (e.key === 'Escape') closePillMenu(); }
  function openPillMenu(anchor, items, current, onPick) {
    const same = pillMenuEl && pillMenuEl.dataset.anchor === anchor.id;
    closePillMenu();
    if (same) return;
    const menu = document.createElement('div');
    menu.className = 'pill-menu';
    menu.setAttribute('role', 'menu');
    menu.dataset.anchor = anchor.id;
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill-menu-item' + (it.value === current ? ' active' : '');
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(it.value === current));
      b.dataset.value = it.value;
      const t = document.createElement('span');
      t.className = 'pill-menu-title';
      t.textContent = it.label;
      const d = document.createElement('span');
      d.className = 'pill-menu-desc';
      d.textContent = it.desc;
      b.appendChild(t);
      b.appendChild(d);
      b.addEventListener('click', () => { closePillMenu(); onPick(it.value); });
      menu.appendChild(b);
    }
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
    menu.style.bottom = (window.innerHeight - r.top + 6) + 'px';
    pillMenuEl = menu;
    document.addEventListener('pointerdown', onPillMenuOutside, true);
    document.addEventListener('keydown', onPillMenuKey, true);
  }

  function setActiveMode(mode) {
    modeBtn.dataset.mode = mode;
    modeBtn.textContent = MODE_LABEL[mode] || mode;
    const info = MODE_INFO[mode] ? ` — ${MODE_INFO[mode]}` : '';
    modeBtn.title = `Ruxsat rejimi: ${MODE_LABEL[mode] || mode}${info}. Bosib tanlang (Shift+Tab — keyingisi)`;
  }
  function cyclePermissionMode() {
    const idx = MODE_ORDER.indexOf(modeBtn.dataset.mode);
    const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
    send({ type: 'set_permission_mode', mode: next });
  }
  modeBtn.addEventListener('click', () => {
    openPillMenu(modeBtn, [
      { value: 'default', label: MODE_LABEL.default, desc: MODE_INFO.default },
      { value: 'acceptEdits', label: MODE_LABEL.acceptEdits, desc: MODE_INFO.acceptEdits },
      { value: 'plan', label: MODE_LABEL.plan, desc: MODE_INFO.plan },
    ], modeBtn.dataset.mode, (mode) => send({ type: 'set_permission_mode', mode }));
  });

  drawerTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      drawerTabs.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      panelProjects.classList.toggle('hidden', tab !== 'projects');
      panelFiles.classList.toggle('hidden', tab !== 'files');
      panelBots.classList.toggle('hidden', tab !== 'bots');
      if (panelStatus) panelStatus.classList.toggle('hidden', tab !== 'status');
      if (tab === 'files') { currentDir = '.'; loadFiles(); }
      if (tab === 'bots') { loadBotList(); startBotPolling(); } else { stopBotPolling(); }
      // VPS holati Claude'siz, to'g'ridan-to'g'ri o'qiladi (0 token) — shuning
      // uchun "botlar" tabidagi kabi faqat shu tab ko'rinib turganda avtomatik
      // yangilanadi (ortiqcha so'rov/yuklama bermasin uchun tab yopilganda
      // to'xtaydi).
      if (tab === 'status') { loadStatus(); startStatusPolling(); } else { stopStatusPolling(); }
    });
  });

  // Ro'yxatning ko'rinishga ta'sir qiluvchi "barmoq izi". Har 5 soniyada
  // kelayotgan bir xil javob uchun DOM'ni qayta qurmaslik uchun ishlatiladi —
  // avval drawer ochiq turganda ham ro'yxat har 5 soniyada butunlay
  // qayta yaratilardi (bosish paytida element almashib ketishi mumkin edi).
  let lastProjectsSignature = '';

  async function fetchProjects() {
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      projectsList = data.projects || [];
      // session_state ro'yxatdan oldin kelgan bo'lsa, faol loyiha o'shanda
      // topilmagan — endi cwd bo'yicha aniqlanadi (aks holda ajratilmay qolardi).
      if (!activeProjectId && lastCwd) {
        const match = projectsList.find((p) => p.path === lastCwd);
        if (match) activeProjectId = match.id;
      }
      const signature = JSON.stringify(projectsList.map((p) => [p.id, p.label, p.path, p.busy, p.pending]))
        + `|${activeProjectId}`;
      if (signature !== lastProjectsSignature) {
        lastProjectsSignature = signature;
        renderProjectList();
      }
      updateStatusBadges();
      // Loyiha nomi ro'yxat kelgach aniqlanadi (session_state undan oldin kelishi mumkin).
      renderCwdLabel(lastCwd);
    } catch { /* offline - leave list as-is */ }
  }

  function updateStatusBadges() {
    let anyPending = false;
    let anyBusy = false;
    for (const p of projectsList) {
      const wasPending = prevPending.get(p.id) || 0;
      if (p.pending > wasPending && p.id !== activeProjectId) {
        notify(`${p.label}: ruxsat kerak`, p.path, () => {
          if (p.id !== activeProjectId) selectProject(p);
        });
      }
      prevPending.set(p.id, p.pending || 0);
      if (p.pending > 0) anyPending = true;
      else if (p.busy) anyBusy = true;
    }
    filesBadge.classList.toggle('hidden', !anyPending && !anyBusy);
    filesBadge.classList.toggle('pending', anyPending);
  }

  async function deleteProject(p) {
    const ok = await confirmDialog({
      title: `"${p.label}" loyihasini o'chirish`,
      message: "Fayllar va PM2'dagi tegishli bot/xizmat O'ZGARMAYDI — faqat shu ro'yxatdan va chat tarixi o'chadi.",
      confirmText: "Ro'yxatdan o'chirish",
      danger: true,
    });
    if (!ok) return;
    await fetch(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    fetchProjects();
  }

  function renderProjectList() {
    projectListEl.innerHTML = '';
    if (!projectsList.length) {
      projectListEl.innerHTML = '<div class="empty-hint">Hali loyiha qo\'shilmagan.</div>';
      return;
    }
    for (const p of projectsList) {
      const row = document.createElement('div');
      row.className = 'project-row' + (p.id === activeProjectId ? ' active' : '');
      // Ixcham qator: nomi + kichik holat belgisi. To'liq yo'l faqat hover'da (title).
      row.title = p.path;
      const info = document.createElement('div');
      info.className = 'project-info';
      const badge = p.pending > 0
        ? '<span class="row-badge pending" title="ruxsat kutilmoqda">ruxsat!</span>'
        : (p.busy ? '<span class="row-badge busy" title="ish bajarilmoqda">band</span>' : '');
      info.innerHTML = `<div class="project-label"><span class="project-label-text"></span>${badge}</div>`;
      info.querySelector('.project-label-text').textContent = p.label;
      let longPressed = false;
      info.addEventListener('click', () => {
        if (longPressed) { longPressed = false; return; }
        selectProject(p);
      });
      // O'chirish: kompyuterda qator ustiga kelganda (axlat), telefonda ⋯ tugmasi
      // yoki qatorni uzoq bosish. Hammasi bitta tasdiqlash dialogiga olib boradi.
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn project-del';
      delBtn.title = "O'chirish";
      delBtn.setAttribute('aria-label', "O'chirish");
      delBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12"/><path d="M10 11v6M14 11v6"/></svg>';
      delBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteProject(p); });
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'icon-btn project-more';
      moreBtn.title = 'Boshqa amallar';
      moreBtn.setAttribute('aria-label', 'Boshqa amallar');
      moreBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></svg>';
      moreBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteProject(p); });
      let pressTimer = null;
      const clearPress = () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } };
      row.addEventListener('touchstart', () => {
        clearPress();
        pressTimer = setTimeout(() => { pressTimer = null; longPressed = true; deleteProject(p); }, 600);
      }, { passive: true });
      row.addEventListener('touchmove', clearPress, { passive: true });
      row.addEventListener('touchend', clearPress);
      row.addEventListener('touchcancel', clearPress);
      row.addEventListener('contextmenu', (e) => { if (window.matchMedia('(pointer: coarse)').matches) e.preventDefault(); });
      row.appendChild(info);
      row.appendChild(delBtn);
      row.appendChild(moreBtn);
      projectListEl.appendChild(row);
    }
  }

  function selectProject(p) {
    const sameProject = p.id === activeProjectId;
    if (sameProject && !browseRoot) { closeDrawer(); return; }
    browseRoot = null;
    activeProjectId = p.id;
    if (sameProject) {
      // Loyihaning o'zi allaqachon faol, faqat boshqa (browseRoot) yo'ldan
      // qaytilyapti — switch_project shart emas, shunchaki fayllar
      // ko'rinishini qayta yuklash yetarli.
      currentDir = '.';
      loadFiles();
    } else {
      isSwitching = true;
      send({ type: 'switch_project', id: p.id });
    }
    renderProjectList();
    closeDrawer();
  }

  // Topbar'da yo'l emas, loyiha NOMI (telefonda joy kam). To'liq yo'l —
  // `title` va `data-cwd`da (sinovlar ham shundan o'qiydi).
  function renderCwdLabel(cwd) {
    const match = cwd ? projectsList.find((p) => p.path === cwd) : null;
    const base = cwd ? (cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd) : '—';
    const name = (match && match.label) || base;
    if (cwdLabel.textContent !== name) cwdLabel.textContent = name;
    cwdLabel.dataset.cwd = cwd || '';
    cwdLabel.title = cwd ? `${cwd} — loyihani almashtirish` : 'Loyihani almashtirish';
  }

  // Joriy loyihaning "band"/"ruxsat!" holati o'zgarganda yon paneldagi
  // belgilar 10s poll'ni kutmasin.
  const PROJECT_STATE_EVENTS = new Set(['user_message', 'busy', 'permission_request', 'question_request', 'tool_result', 'result']);
  let projectsRefreshTimer = null;
  function scheduleProjectsRefresh() {
    if (projectsRefreshTimer) return;
    projectsRefreshTimer = setTimeout(() => { projectsRefreshTimer = null; fetchProjects(); }, 400);
  }

  function syncActiveProjectFromCwd(cwd) {
    const match = projectsList.find((p) => p.path === cwd);
    if (match) {
      activeProjectId = match.id;
      renderProjectList();
    }
  }

  // "+ Loyiha" — bitta tugma, ma'lumotlar ui-core dialogida (avvalgi
  // yo'l maydoni, kontekst/PM2 va "yangi papka" formalari shu yerga ko'chdi).
  async function openAddProjectDialog() {
    let parentGuess = '';
    if (lastCwd) {
      const idx = Math.max(lastCwd.lastIndexOf('\\'), lastCwd.lastIndexOf('/'));
      if (idx > 0) parentGuess = lastCwd.slice(0, idx);
    }
    const v = await window.RW.formDialog({
      title: 'Yangi loyiha',
      confirmText: "Qo'shish",
      fields: [
        { name: 'mode', label: 'Turi', type: 'select', options: [
          { value: 'existing', label: "Mavjud papkani qo'shish" },
          { value: 'new', label: 'Yangi papka yaratish' },
        ] },
        { name: 'path', label: "Papka yo'li", placeholder: "mavjud papka yo'li", required: true, showIf: (x) => x.mode === 'existing' },
        { name: 'parent', label: 'Ota papka', placeholder: 'masalan /home/user/loyihalar', value: parentGuess, required: true, showIf: (x) => x.mode === 'new' },
        { name: 'name', label: 'Yangi papka nomi', placeholder: 'yangi papka nomi', required: true, showIf: (x) => x.mode === 'new' },
        { name: 'description', label: 'Kontekst (ixtiyoriy)', type: 'textarea', placeholder: 'Loyiha haqida qisqa kontekst — Claude suhbat boshida avtomatik biladi' },
        { name: 'pm2Name', label: 'PM2 process nomi (ixtiyoriy)', placeholder: 'masalan poster-02 (botlar panelida bog\'lash uchun)' },
      ],
    });
    if (!v) return;
    const isNew = v.mode === 'new';
    try {
      const res = await fetch(isNew ? '/api/projects/create' : '/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew
          ? { parent: v.parent, name: v.name, description: v.description || '', pm2Name: v.pm2Name || '' }
          : { path: v.path, description: v.description || '', pm2Name: v.pm2Name || '' }),
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Xatolik')); return; }
      await fetchProjects();
      selectProject(data.project);
    } catch {
      addSystemNote('⚠️ Serverga ulanib bo\'lmadi');
    }
  }
  addProjectBtn.addEventListener('click', openAddProjectDialog);

  gotoRootBtn.addEventListener('click', () => {
    browseRoot = '/root';
    currentDir = '.';
    loadFiles();
  });

  newFolderToggle.addEventListener('click', () => {
    createFolderForm.classList.toggle('hidden');
    if (!createFolderForm.classList.contains('hidden')) newFolderNameInput.focus();
  });

  createFolderForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = newFolderNameInput.value.trim();
    if (!name || (!activeProjectId && !browseRoot)) return;
    try {
      const res = await fetch(`/api/files/mkdir?${browseQuery()}&dir=${encodeURIComponent(currentDir)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Xatolik')); return; }
      newFolderNameInput.value = '';
      createFolderForm.classList.add('hidden');
      loadFiles();
    } catch {
      addSystemNote('⚠️ Serverga ulanib bo\'lmadi');
    }
  });

  uploadFileBtn.addEventListener('click', () => {
    if (!activeProjectId && !browseRoot) { addSystemNote('⚠️ Avval loyiha tanlang'); return; }
    uploadFileInput.click();
  });

  uploadFileInput.addEventListener('change', async () => {
    const file = uploadFileInput.files[0];
    uploadFileInput.value = '';
    if (!file || (!activeProjectId && !browseRoot)) return;
    uploadStatus.textContent = `Yuklanmoqda: ${file.name}...`;
    uploadStatus.classList.remove('hidden');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/files/upload?${browseQuery()}&dir=${encodeURIComponent(currentDir)}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Yuklashda xatolik')); }
      uploadStatus.classList.add('hidden');
      loadFiles();
    } catch {
      uploadStatus.classList.add('hidden');
      addSystemNote('⚠️ Serverga ulanib bo\'lmadi');
    }
  });

  // `projectId=` (oddiy loyiha rejimi) yoki `root=` (papka-yorliq rejimi) —
  // barcha fayl-amal so'rovlari shu orqali quriladi.
  function browseQuery() {
    return browseRoot
      ? `root=${encodeURIComponent(browseRoot)}`
      : `projectId=${encodeURIComponent(activeProjectId)}`;
  }

  async function loadFiles() {
    if (!activeProjectId && !browseRoot) {
      fileTreeEl.innerHTML = '<div class="empty-hint">Avval loyiha tanlang.</div>';
      fileBreadcrumbEl.innerHTML = '';
      return;
    }
    try {
      const res = await fetch(`/api/files?${browseQuery()}&dir=${encodeURIComponent(currentDir)}`);
      const data = await res.json();
      if (!res.ok) {
        fileTreeEl.innerHTML = `<div class="empty-hint">${escapeHtml(data.error || 'Xatolik')}</div>`;
        return;
      }
      renderBreadcrumb();
      fileTreeEl.innerHTML = '';
      if (currentDir !== '.') {
        const upRow = document.createElement('div');
        upRow.className = 'file-row file-up';
        upRow.innerHTML = '<span class="file-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg></span><span class="file-name">..</span>';
        upRow.addEventListener('click', () => {
          const parts = currentDir.split('/');
          parts.pop();
          currentDir = parts.length ? parts.join('/') : '.';
          loadFiles();
        });
        fileTreeEl.appendChild(upRow);
      }
      if (!data.entries.length) {
        const hint = document.createElement('div');
        hint.className = 'empty-hint';
        hint.textContent = "Bo'sh papka.";
        fileTreeEl.appendChild(hint);
        return;
      }
      for (const entry of data.entries) {
        const row = document.createElement('div');
        row.className = `file-row ${entry.type}`;
        const iconSvg = entry.type === 'dir'
          ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6z"/></svg>'
          : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
        row.innerHTML = `<span class="file-icon">${iconSvg}</span><span class="file-name"></span><span class="file-size"></span>`;
        row.querySelector('.file-name').textContent = entry.name;
        if (entry.type === 'file') row.querySelector('.file-size').textContent = formatSize(entry.size);
        const relPath = currentDir === '.' ? entry.name : `${currentDir}/${entry.name}`;
        if (entry.type === 'file') {
          const dl = document.createElement('a');
          dl.className = 'icon-btn file-dl';
          dl.title = 'Yuklab olish';
          dl.setAttribute('aria-label', 'Yuklab olish');
          dl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
          dl.setAttribute('download', '');
          dl.href = `/api/file/download?${browseQuery()}&file=${encodeURIComponent(relPath)}`;
          dl.addEventListener('click', (e) => e.stopPropagation());
          row.appendChild(dl);
        }
        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.className = 'icon-btn file-rename';
        renameBtn.title = "Nomini o'zgartirish";
        renameBtn.setAttribute('aria-label', "Nomini o'zgartirish");
        renameBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
        renameBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const newName = await promptDialog({
            title: 'Nomini o\'zgartirish',
            message: entry.name,
            value: entry.name,
            confirmText: 'O\'zgartirish',
          });
          if (!newName || newName === entry.name) return;
          try {
            const res2 = await fetch(`/api/file/rename?${browseQuery()}&file=${encodeURIComponent(relPath)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newName }),
            });
            const data2 = await res2.json();
            if (!res2.ok) { addSystemNote('⚠️ ' + (data2.error || "Nomini o'zgartirib bo'lmadi")); return; }
            loadFiles();
          } catch { addSystemNote("⚠️ Serverga ulanib bo'lmadi"); }
        });
        row.appendChild(renameBtn);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'icon-btn file-del';
        delBtn.title = "O'chirish";
        delBtn.setAttribute('aria-label', "O'chirish");
        delBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>';
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const ok = await confirmDialog({
            title: entry.type === 'dir' ? `"${entry.name}" papkasini o'chirish` : `"${entry.name}" faylini o'chirish`,
            message: entry.type === 'dir'
              ? "Papka VA ICHIDAGI HAMMA NARSA butunlay o'chadi. Qaytarib bo'lmaydi."
              : "Fayl butunlay o'chadi. Qaytarib bo'lmaydi.",
            confirmText: "O'chirish",
            danger: true,
          });
          if (!ok) return;
          try {
            const res2 = await fetch(`/api/file?${browseQuery()}&file=${encodeURIComponent(relPath)}`, { method: 'DELETE' });
            const data2 = await res2.json();
            if (!res2.ok) { addSystemNote('⚠️ ' + (data2.error || "O'chirilmadi")); return; }
            loadFiles();
          } catch { addSystemNote("⚠️ Serverga ulanib bo'lmadi"); }
        });
        row.appendChild(delBtn);

        row.addEventListener('click', () => {
          if (entry.type === 'dir') { currentDir = relPath; loadFiles(); }
          else openFile(relPath);
        });
        fileTreeEl.appendChild(row);
      }
    } catch {
      fileTreeEl.innerHTML = '<div class="empty-hint">Serverga ulanib bo\'lmadi</div>';
    }
  }

  function renderBreadcrumb() {
    fileBreadcrumbEl.innerHTML = '';
    const rootSeg = document.createElement('span');
    rootSeg.className = 'crumb';
    rootSeg.textContent = '/';
    rootSeg.addEventListener('click', () => { currentDir = '.'; loadFiles(); });
    fileBreadcrumbEl.appendChild(rootSeg);
    if (currentDir === '.') return;
    const parts = currentDir.split('/');
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      const pathAtClick = acc;
      fileBreadcrumbEl.appendChild(document.createTextNode(' / '));
      const seg = document.createElement('span');
      seg.className = 'crumb';
      seg.textContent = part;
      seg.addEventListener('click', () => { currentDir = pathAtClick; loadFiles(); });
      fileBreadcrumbEl.appendChild(seg);
    }
  }

  function highlightFileContent(relPath) {
    if (!window.hljs) return;
    fileViewerContent.className = 'file-viewer-content';
    try {
      const ext = (relPath.split('.').pop() || '').toLowerCase();
      const langMap = {
        js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
        py: 'python', json: 'json', sh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml', md: 'markdown',
        html: 'xml', xml: 'xml', css: 'css', sql: 'sql', php: 'php', conf: 'nginx', nginx: 'nginx', env: 'bash',
      };
      const lang = langMap[ext];
      if (lang && window.hljs.getLanguage(lang)) {
        const result = window.hljs.highlight(fileViewerContent.textContent, { language: lang });
        fileViewerContent.innerHTML = result.value;
      } else {
        window.hljs.highlightElement(fileViewerContent);
      }
    } catch { /* highlight ixtiyoriy — muvaffaqiyatsiz bo'lsa oddiy matn qoladi */ }
  }

  async function openFile(relPath) {
    stopLogStream();
    if (liveLogBtn) liveLogBtn.classList.add('hidden');
    currentFilePath = relPath;
    currentFileEditable = false;
    setFileEditMode(false);
    fileViewerName.textContent = relPath;
    fileDownloadBtn.href = `/api/file/download?${browseQuery()}&file=${encodeURIComponent(relPath)}`;
    fileViewerContent.textContent = 'Yuklanmoqda...';
    openFileViewer();
    try {
      const res = await fetch(`/api/file?${browseQuery()}&file=${encodeURIComponent(relPath)}`);
      const data = await res.json();
      if (!res.ok) fileViewerContent.textContent = data.error || 'Xatolik';
      else if (data.binary) fileViewerContent.textContent = "(Binary fayl — ko'rsatib bo'lmaydi)";
      else if (data.tooLarge) fileViewerContent.textContent = `(Fayl juda katta: ${Math.round(data.size / 1024)} KB)`;
      else {
        fileViewerContent.textContent = data.content;
        currentFileEditable = true;
        fileEditBtn.classList.remove('hidden');
        highlightFileContent(relPath);
      }
    } catch {
      fileViewerContent.textContent = "Serverga ulanib bo'lmadi";
    }
  }

  function setFileEditMode(on) {
    fileViewerContent.classList.toggle('hidden', on);
    fileViewerEditor.classList.toggle('hidden', !on);
    fileEditBtn.classList.toggle('hidden', on || !currentFileEditable);
    fileSaveBtn.classList.toggle('hidden', !on);
    if (on) {
      fileViewerEditor.value = fileViewerContent.textContent;
      fileViewerEditor.focus();
    }
  }

  fileEditBtn.addEventListener('click', () => setFileEditMode(true));

  fileSaveBtn.addEventListener('click', async () => {
    if ((!activeProjectId && !browseRoot) || !currentFilePath) return;
    fileSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/file?${browseQuery()}&file=${encodeURIComponent(currentFilePath)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: fileViewerEditor.value }),
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || "Saqlanmadi")); return; }
      fileViewerContent.textContent = fileViewerEditor.value;
      setFileEditMode(false);
      highlightFileContent(currentFilePath);
    } catch {
      addSystemNote("⚠️ Serverga ulanib bo'lmadi");
    } finally {
      fileSaveBtn.disabled = false;
    }
  });

  // Ochish/yopish ikkalasi ham `overlayStack` orqali ketadi, shunda "orqaga"
  // tugmasi va Escape fayl ko'ruvchini yopadi (ilovadan chiqib ketmaydi).
  function openFileViewer() {
    if (fileViewer.classList.contains('open')) return;
    fileViewer.classList.add('open');
    fileViewerOverlay.classList.remove('hidden');
    requestAnimationFrame(() => fileViewerOverlay.classList.add('show'));
    openOverlay('fileViewer', doCloseFileViewer);
  }

  function doCloseFileViewer() {
    // Ochiq qolgan SSE oqimi serverdagi `pm2 logs` jarayonini tirik ushlab
    // turadi — oyna yopilishi bilan uni to'xtatamiz.
    stopLogStream();
    fileViewer.classList.remove('open');
    fileViewerOverlay.classList.remove('show');
    setTimeout(() => fileViewerOverlay.classList.add('hidden'), 180);
    setFileEditMode(false);
  }

  function closeFileViewer() {
    requestCloseOverlay('fileViewer');
  }
  fileViewerCloseBtn.addEventListener('click', closeFileViewer);
  fileViewerOverlay.addEventListener('click', closeFileViewer);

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
      updatePm2Badge(data.processes || []);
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
    if (botPollTimer) clearInterval(botPollTimer);
    botPollTimer = document.hidden ? null : setInterval(loadBotList, BOT_POLL_MS);
  }

  function stopBotPolling() {
    botPollWanted = false;
    if (botPollTimer) { clearInterval(botPollTimer); botPollTimer = null; }
  }

  // VPS holati (protsessor/xotira/disk/xavfsizlik) — Claude'siz, to'g'ridan-to'g'ri
  // o'qiladi (0 token sarflanadi), shuning uchun "botlar" tabi bilan bir xil
  // naqshda avtomatik yangilanadi: faqat shu tab ko'rinib turganda (15s),
  // drawer yopilsa yoki boshqa tabga o'tilsa to'xtaydi.
  function startStatusPolling() {
    statusPollWanted = true;
    if (statusPollTimer) clearInterval(statusPollTimer);
    statusPollTimer = document.hidden ? null : setInterval(() => loadStatus(true), STATUS_POLL_MS);
  }

  function stopStatusPolling() {
    statusPollWanted = false;
    if (statusPollTimer) { clearInterval(statusPollTimer); statusPollTimer = null; }
  }

  // Sahifa yashirinsa — barcha taymerlar to'xtaydi (kerakligi eslab
  // qolinadi); qaytganda — darhol bir marta yangilanib, qayta boshlanadi.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (projectsPollTimer) { clearInterval(projectsPollTimer); projectsPollTimer = null; }
      if (botPollTimer) { clearInterval(botPollTimer); botPollTimer = null; }
      if (statusPollTimer) { clearInterval(statusPollTimer); statusPollTimer = null; }
      return;
    }
    fetchProjects();
    startProjectsPolling();
    if (botPollWanted) { loadBotList(); startBotPolling(); }
    if (statusPollWanted) { loadStatus(true); startStatusPolling(); }
  });

  // Qo'lda "hozir yangilash" — avtomatik yangilanishni (15s) kutmasdan.
  if (statusRefreshBtn) {
    statusRefreshBtn.addEventListener('click', () => {
      statusRefreshBtn.classList.add('spin');
      loadStatus(false).finally(() => statusRefreshBtn.classList.remove('spin'));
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
      row.querySelector('.bot-ns').textContent = p.owner && p.owner !== 'root'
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
      row.querySelector('.bot-chat-btn').addEventListener('click', () => openBotChat(p));
      row.querySelector('.bot-logs-btn').addEventListener('click', () => showBotLogs(p.name));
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

  // ---------------- jonli loglar ----------------
  // Avval loglar bir marta olinardi va statik turardi: bot xatosini
  // kuzatayotganda "loglar" tugmasini qayta-qayta bosish kerak edi.
  // Endi "jonli" rejimida yangi qatorlar o'zi kelib turadi (SSE).
  let logStream = null;

  function stopLogStream() {
    if (logStream) {
      logStream.close();
      logStream = null;
    }
    if (liveLogBtn) liveLogBtn.classList.remove('on');
  }

  let liveLogBtn = null;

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
    logStream = new EventSource(`/api/pm2/${encodeURIComponent(name)}/logs/stream`);
    liveLogBtn.classList.add('on');

    // ⚠️ Avval har bo'lakda `textContent += chunk` qilinardi: butun matn
    // (200KB gacha) har safar qayta o'qilib, qayta parse qilinib, qayta
    // layout bo'lardi — tez log oqimida telefon qotardi. Endi bo'laklar
    // yig'iladi va bir kadrda (`requestAnimationFrame`) bitta matn
    // node'i sifatida qo'shiladi; 200KB dan oshsa eng eski node'lar
    // o'chiriladi (butun matnni qayta yozmasdan).
    logChars = fileViewerContent.textContent.length;
    logPending = [];
    logPendingChars = 0;
    logStream.onmessage = (e) => {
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
    logStream.addEventListener('error', () => {
      // Server xatosi yoki ulanish uzilishi — EventSource o'zi qayta ulanadi,
      // lekin foydalanuvchiga holatni ko'rsatib qo'yamiz.
      if (liveLogBtn) liveLogBtn.classList.remove('on');
    });
    logStream.addEventListener('end', () => stopLogStream());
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
      emergencyBox.classList.toggle('hidden', !instanceConfig.isRoot);
      if (instanceConfig.isRoot) loadBannedList();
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

  // ================= bot suhbati =================
  //
  // Botlar panelidagi 💬 tugma. Muammo shu edi: har safar chatga
  // "sen VPS'dasan, T loyihani top" deb yozish kerak bo'lardi — Claude
  // qidirish uchun 5-10 buyruq sarflardi va asosiy ish hali boshlanmagan
  // bo'lardi.
  //
  // Endi: papka PM2'ning o'zidan olinadi, sessiya TOZA holda o'sha
  // papkada boshlanadi. Claude Code `CLAUDE.md`ni avtomatik o'qiydi,
  // `OXIRGI-ISH.md` esa oxirgi amallarni aytadi — ya'ni "nima bo'lgan edi"
  // ham ma'lum. Shuning uchun eski suhbatni saqlash kerak emas.
  async function openBotChat(p) {
    const ok = await confirmDialog({
      title: `"${p.name}" bilan suhbat`,
      message: 'Yangi suhbat ochiladi. Claude to\'g\'ridan-to\'g\'ri shu botning '
        + 'papkasida ishlaydi va CLAUDE.md / OXIRGI-ISH.md fayllaridan '
        + 'loyihani darhol tushunadi.\n\nShu botning oldingi suhbati bo\'lsa, u tozalanadi.',
      confirmText: 'Boshlash',
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/bot-chat/${encodeURIComponent(p.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        addSystemNote('⚠️ ' + (data.error || 'Suhbatni ochib bo\'lmadi'));
        return;
      }
      await fetchProjects();
      // Drawer yopiladi va chat o'sha loyihaga o'tadi.
      closeDrawer();
      selectProject(data.project);
      addSystemNote(`"${p.name}" bilan yangi suhbat — papka: ${data.project.path}`);
    } catch {
      addSystemNote("⚠️ Serverga ulanib bo'lmadi");
    }
  }

  async function showBotLogs(name) {
    fileViewerName.textContent = `${name} — loglar`;
    fileDownloadBtn.removeAttribute('href');
    fileEditBtn.classList.add('hidden');
    fileViewerContent.className = 'file-viewer-content';
    fileViewerContent.textContent = 'Yuklanmoqda...';
    currentFileEditable = false;
    setFileEditMode(false);

    // "jonli" tugmasi fayl ko'ruvchi sarlavhasiga qo'shiladi (faqat loglar
    // uchun; oddiy fayl ochilganda olib tashlanadi).
    if (!liveLogBtn) {
      liveLogBtn = document.createElement('button');
      liveLogBtn.type = 'button';
      liveLogBtn.className = 'live-log-btn';
      liveLogBtn.textContent = 'jonli';
      liveLogBtn.title = 'Yangi qatorlarni real vaqtda kuzatish';
      fileViewerName.insertAdjacentElement('afterend', liveLogBtn);
    }
    liveLogBtn.classList.remove('hidden');
    liveLogBtn.onclick = () => {
      if (logStream) stopLogStream();
      else startLogStream(name);
    };

    openFileViewer();
    try {
      const res = await fetch(`/api/pm2/${encodeURIComponent(name)}/logs?lines=100`);
      const data = await res.json();
      fileViewerContent.textContent = res.ok ? (data.logs || '(bo\'sh)') : ('⚠️ ' + (data.error || 'Xatolik'));
      fileViewerContent.scrollTop = fileViewerContent.scrollHeight;
    } catch {
      fileViewerContent.textContent = "Serverga ulanib bo'lmadi";
    }
  }

  // Faol loyihaga bog'liq PM2 nomi bo'lsa, topbar'da kichik status-nuqta
  // ko'rsatiladi (masalan @avtopost3_bot bilan ishlayotganda uning holati
  // bir qarashda ko'rinadi, "botlar" panelini alohida ochmasdan).
  function updatePm2Badge(processes) {
    if (!activeProjectPm2Name) { pm2StatusBadge.classList.add('hidden'); return; }
    const match = processes.find((p) => p.name === activeProjectPm2Name);
    if (!match) { pm2StatusBadge.classList.add('hidden'); return; }
    pm2StatusBadge.classList.remove('hidden');
    pm2StatusBadge.textContent = `${activeProjectPm2Name}: ${PM2_STATUS_LABEL[match.status] || match.status}`;
    pm2StatusBadge.classList.toggle('bad', match.status !== 'online');
  }

  // ================= I: loyihalar orasida tez almashish =================
  // Avval loyiha almashtirish uchun: drawer och -> "loyihalar" tabi -> tanla.
  // Endi topbar'dagi yo'lni bosish yetarli.

  function closeProjectSwitcher() {
    projectSwitcher.classList.add('hidden');
    cwdLabel.setAttribute('aria-expanded', 'false');
  }

  function renderProjectSwitcher() {
    projectSwitcher.innerHTML = '';
    if (!projectsList.length) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = "Loyiha yo'q.";
      projectSwitcher.appendChild(hint);
      return;
    }
    for (const p of projectsList) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'switcher-row' + (p.id === activeProjectId ? ' active' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(p.id === activeProjectId));
      const badge = p.pending > 0 ? 'ruxsat!' : (p.busy ? 'band' : '');
      row.innerHTML = '<span class="switcher-label"></span><span class="switcher-path"></span>'
        + (badge ? `<span class="row-badge ${p.pending > 0 ? 'pending' : 'busy'}">${badge}</span>` : '');
      row.querySelector('.switcher-label').textContent = p.label;
      row.querySelector('.switcher-path').textContent = p.path;
      row.addEventListener('click', () => {
        requestCloseOverlay('switcher');
        if (p.id !== activeProjectId) {
          browseRoot = null;
          activeProjectId = p.id;
          isSwitching = true;
          send({ type: 'switch_project', id: p.id });
        }
      });
      projectSwitcher.appendChild(row);
    }
  }

  cwdLabel.addEventListener('click', () => {
    if (!projectSwitcher.classList.contains('hidden')) {
      requestCloseOverlay('switcher');
      return;
    }
    renderProjectSwitcher();
    projectSwitcher.classList.remove('hidden');
    cwdLabel.setAttribute('aria-expanded', 'true');
    openOverlay('switcher', closeProjectSwitcher);
    fetchProjects().then(() => {
      if (!projectSwitcher.classList.contains('hidden')) renderProjectSwitcher();
    });
  });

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

  // ================= "/" menyusi: skill va slash buyruqlar =================
  // Ro'yxat serverdan: `session_state.commands` va `commands` voqeasi
  // (server/slashCommands.js — SDK init'dagi skills/slash_commands +
  // supportedCommands() tavsiflari). Faqat matn "/" bilan boshlanib, hali
  // bo'sh joy bo'lmaganda ochiladi; tanlangach "/nom " qo'yiladi.
  const slashMenu = document.getElementById('slashMenu');
  const SLASH_MAX = 60;
  let slashCommands = [];
  let slashMatches = [];
  let slashIndex = 0;

  input.setAttribute('aria-controls', 'slashMenu');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');

  function setSlashCommands(list) {
    slashCommands = Array.isArray(list) ? list.filter((c) => c && typeof c.name === 'string' && c.name) : [];
    if (!slashMenu.classList.contains('hidden')) updateSlashMenu();
  }

  function slashQuery() {
    const m = /^\/(\S*)$/.exec(input.value);
    return m ? m[1].toLowerCase() : null;
  }

  function hideSlashMenu() {
    if (slashMenu.classList.contains('hidden')) return;
    slashMenu.classList.add('hidden');
    slashMenu.innerHTML = '';
    slashMatches = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function updateSlashMenu() {
    const q = slashQuery();
    if (q === null || document.activeElement !== input) { hideSlashMenu(); return; }
    const starts = [];
    const contains = [];
    for (const c of slashCommands) {
      const n = c.name.toLowerCase();
      if (n.startsWith(q)) starts.push(c);
      else if (q && n.includes(q)) contains.push(c);
    }
    slashMatches = starts.concat(contains).slice(0, SLASH_MAX);
    slashIndex = 0;
    renderSlashMenu();
  }

  function renderSlashMenu() {
    slashMenu.innerHTML = '';
    if (!slashMatches.length) {
      const hint = document.createElement('div');
      hint.className = 'slash-empty';
      hint.textContent = slashCommands.length
        ? 'Mos skill yoki buyruq topilmadi'
        : "Ro'yxat hali kelmadi — sessiya ochilmoqda";
      slashMenu.appendChild(hint);
    }
    slashMatches.forEach((c, i) => {
      const row = document.createElement('div');
      row.className = 'slash-item';
      row.id = `slashOpt${i}`;
      row.setAttribute('role', 'option');
      const top = document.createElement('div');
      top.className = 'slash-top';
      const name = document.createElement('span');
      name.className = 'slash-name';
      name.textContent = `/${c.name}`;
      top.appendChild(name);
      if (c.argumentHint) {
        const hint = document.createElement('span');
        hint.className = 'slash-hint';
        hint.textContent = c.argumentHint;
        top.appendChild(hint);
      }
      const kind = document.createElement('span');
      kind.className = `slash-kind ${c.kind === 'skill' ? 'skill' : 'command'}`;
      kind.textContent = c.kind === 'skill' ? 'skill' : 'buyruq';
      top.appendChild(kind);
      row.appendChild(top);
      if (c.description) {
        const desc = document.createElement('div');
        desc.className = 'slash-desc';
        desc.textContent = c.description;
        row.appendChild(desc);
      }
      // Fokus matn maydonida qolsin (telefonda klaviatura yopilmasin).
      row.addEventListener('mousedown', (e) => e.preventDefault());
      row.addEventListener('click', () => chooseSlash(i));
      slashMenu.appendChild(row);
    });
    slashMenu.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    highlightSlash();
  }

  function highlightSlash() {
    const rows = slashMenu.querySelectorAll('.slash-item');
    rows.forEach((r, i) => {
      r.classList.toggle('active', i === slashIndex);
      r.setAttribute('aria-selected', String(i === slashIndex));
    });
    const cur = rows[slashIndex];
    if (cur) {
      input.setAttribute('aria-activedescendant', cur.id);
      cur.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function chooseSlash(i) {
    const c = slashMatches[i];
    if (!c) return;
    input.value = `/${c.name} `;
    hideSlashMenu();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    autoGrowInput();
  }

  input.addEventListener('input', updateSlashMenu);
  input.addEventListener('focus', updateSlashMenu);
  input.addEventListener('blur', () => {
    setTimeout(() => { if (document.activeElement !== input) hideSlashMenu(); }, 150);
  });
  form.addEventListener('submit', hideSlashMenu);
  // Capture bosqichida — matn maydonining o'z Enter (yuborish) ishlovchisidan
  // OLDIN: menyu ochiq bo'lsa Enter/Tab tanlaydi, strelkalar yuradi.
  form.addEventListener('keydown', (e) => {
    if (e.target !== input || slashMenu.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!slashMatches.length) return;
      e.preventDefault();
      e.stopPropagation();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      slashIndex = (slashIndex + d + slashMatches.length) % slashMatches.length;
      highlightSlash();
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!slashMatches.length) return;
      e.preventDefault();
      e.stopPropagation();
      chooseSlash(slashIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideSlashMenu();
    }
  }, true);

  // ================= K: service worker (PWA) =================
  // Ilova qobigi keshlanadi — internetsiz ham ochiladi va qayta yuklash
  // sezilarli tez boladi. API va HTML hech qachon keshdan berilmaydi
  // (sw.js ichidagi izohga qara).
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        // SW ixtiyoriy — royxatdan otmasa ilova odatdagidek ishlayveradi.
        console.warn('Service worker royxatdan otmadi:', err && err.message);
      });
    });
  }


  // ================= instansiya sozlamalari =================
  // Bitta kod ikki xil o'rnatmada ishlaydi (root / sandbox) — qaysi
  // funksiyalar ko'rinishini server `/api/config` orqali aytadi.
  let instanceConfig = { instanceMode: 'root', isRoot: true };

  async function loadInstanceConfig() {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      instanceConfig = await res.json();
    } catch { /* tarmoq xatosi — standart qiymatlar qoladi */ }
    document.documentElement.dataset.instance = instanceConfig.instanceMode;
  }

  loadInstanceConfig();

  fetchProjects();
  startProjectsPolling();
  connect();
})();
