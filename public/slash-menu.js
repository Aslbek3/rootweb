// slash-menu.js — "/" buyruqlar menyusi
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { autoGrowInput, form, input } = App;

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

  Object.assign(App, { setSlashCommands });
})();
