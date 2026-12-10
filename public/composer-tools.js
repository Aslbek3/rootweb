// composer-tools.js — biriktirmalar, ruxsat rejimi menyusi
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addSystemNote, attachmentRow, composerFileInput, input, modeBtn, send } = App;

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
    attachmentRow.classList.toggle('hidden', App.pendingAttachments.length === 0);
    attachmentRow.innerHTML = '';
    for (const att of App.pendingAttachments) {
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
        App.pendingAttachments = App.pendingAttachments.filter((a) => a.id !== att.id);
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
    App.pendingAttachments.push({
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
    if (!App.activeProjectId) {
      addSystemNote('⚠️ Avval loyiha yuklanishini kuting');
      return;
    }
    const att = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      kind: 'file',
      name: file.name,
      uploading: true,
    };
    App.pendingAttachments.push(att);
    renderAttachments();
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/files/upload?projectId=${encodeURIComponent(App.activeProjectId)}&dir=.`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Yuklashda xatolik');
      att.uploading = false;
      att.uploadedName = data.name;
    } catch (err) {
      App.pendingAttachments = App.pendingAttachments.filter((a) => a.id !== att.id);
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

  Object.assign(App, { renderAttachments, openPillMenu, setActiveMode, cyclePermissionMode });
})();
