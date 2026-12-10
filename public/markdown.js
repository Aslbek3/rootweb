// markdown.js — nusxa olish, kod ranglari, markdown (jadval)
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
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

  Object.assign(App, { copyText, COPY_SVG, makeCopyBtn, highlightCode, attachCodeCopyButtons, escapeHtml, renderMarkdown });
})();
