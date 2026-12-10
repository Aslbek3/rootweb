// tool-cards.js — tool kartochkalari, diff
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { escapeHtml, makeCopyBtn, renderTarget, scrollToBottom } = App;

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

  Object.assign(App, { toolSummary, addToolCard, markToolResult, describeToolCall, explainBash, RISK_LABEL, renderLineDiff });
})();
