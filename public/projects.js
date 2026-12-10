// projects.js — drawer tablari, loyihalar paneli, yangi loyiha
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addProjectBtn, addSystemNote, closeDrawer, confirmDialog, createFolderForm, cwdLabel, drawerTabs, filesBadge, gotoRootBtn, newFolderNameInput, newFolderToggle, notify, panelBots, panelFiles, panelProjects, panelStatus, projectListEl, send, uploadFileBtn, uploadFileInput, uploadStatus } = App;

  drawerTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      drawerTabs.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      panelProjects.classList.toggle('hidden', tab !== 'projects');
      panelFiles.classList.toggle('hidden', tab !== 'files');
      panelBots.classList.toggle('hidden', tab !== 'bots');
      if (panelStatus) panelStatus.classList.toggle('hidden', tab !== 'status');
      if (tab === 'files') { App.currentDir = '.'; App.loadFiles(); }
      if (tab === 'bots') { App.loadBotList(); App.startBotPolling(); } else { App.stopBotPolling(); }
      // VPS holati Claude'siz, to'g'ridan-to'g'ri o'qiladi (0 token) — shuning
      // uchun "botlar" tabidagi kabi faqat shu tab ko'rinib turganda avtomatik
      // yangilanadi (ortiqcha so'rov/yuklama bermasin uchun tab yopilganda
      // to'xtaydi).
      if (tab === 'status') { App.loadStatus(); App.startStatusPolling(); } else { App.stopStatusPolling(); }
    });
  });

  // Ro'yxatning ko'rinishga ta'sir qiluvchi "barmoq izi". Har 5 soniyada
  // kelayotgan bir xil javob uchun DOM'ni qayta qurmaslik uchun ishlatiladi —
  // avval drawer ochiq turganda ham ro'yxat har 5 soniyada butunlay
  // qayta yaratilardi (bosish paytida element almashib ketishi mumkin edi).
  App.lastProjectsSignature = '';

  async function fetchProjects() {
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      App.projectsList = data.projects || [];
      // session_state ro'yxatdan oldin kelgan bo'lsa, faol loyiha o'shanda
      // topilmagan — endi cwd bo'yicha aniqlanadi (aks holda ajratilmay qolardi).
      if (!App.activeProjectId && App.lastCwd) {
        const match = App.projectsList.find((p) => p.path === App.lastCwd);
        if (match) App.activeProjectId = match.id;
      }
      const signature = JSON.stringify(App.projectsList.map((p) => [p.id, p.label, p.path, p.busy, p.pending]))
        + `|${App.activeProjectId}`;
      if (signature !== App.lastProjectsSignature) {
        App.lastProjectsSignature = signature;
        renderProjectList();
      }
      updateStatusBadges();
      // Loyiha nomi ro'yxat kelgach aniqlanadi (session_state undan oldin kelishi mumkin).
      renderCwdLabel(App.lastCwd);
    } catch { /* offline - leave list as-is */ }
  }

  function updateStatusBadges() {
    let anyPending = false;
    let anyBusy = false;
    for (const p of App.projectsList) {
      const wasPending = App.prevPending.get(p.id) || 0;
      if (p.pending > wasPending && p.id !== App.activeProjectId) {
        notify(`${p.label}: ruxsat kerak`, p.path, () => {
          if (p.id !== App.activeProjectId) selectProject(p);
        });
      }
      App.prevPending.set(p.id, p.pending || 0);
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
    if (!App.projectsList.length) {
      projectListEl.innerHTML = '<div class="empty-hint">Hali loyiha qo\'shilmagan.</div>';
      return;
    }
    for (const p of App.projectsList) {
      const row = document.createElement('div');
      row.className = 'project-row' + (p.id === App.activeProjectId ? ' active' : '');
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
    const sameProject = p.id === App.activeProjectId;
    if (sameProject && !App.browseRoot) { closeDrawer(); return; }
    App.browseRoot = null;
    App.activeProjectId = p.id;
    if (sameProject) {
      // Loyihaning o'zi allaqachon faol, faqat boshqa (browseRoot) yo'ldan
      // qaytilyapti — switch_project shart emas, shunchaki fayllar
      // ko'rinishini qayta yuklash yetarli.
      App.currentDir = '.';
      App.loadFiles();
    } else {
      App.isSwitching = true;
      send({ type: 'switch_project', id: p.id });
    }
    renderProjectList();
    closeDrawer();
  }

  // Topbar'da yo'l emas, loyiha NOMI (telefonda joy kam). To'liq yo'l —
  // `title` va `data-cwd`da (sinovlar ham shundan o'qiydi).
  function renderCwdLabel(cwd) {
    const match = cwd ? App.projectsList.find((p) => p.path === cwd) : null;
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
    const match = App.projectsList.find((p) => p.path === cwd);
    if (match) {
      App.activeProjectId = match.id;
      renderProjectList();
    }
  }

  // "+ Loyiha" — bitta tugma, ma'lumotlar ui-core dialogida (avvalgi
  // yo'l maydoni, kontekst/PM2 va "yangi papka" formalari shu yerga ko'chdi).
  async function openAddProjectDialog() {
    let parentGuess = '';
    if (App.lastCwd) {
      const idx = Math.max(App.lastCwd.lastIndexOf('\\'), App.lastCwd.lastIndexOf('/'));
      if (idx > 0) parentGuess = App.lastCwd.slice(0, idx);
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
    // "Uy" = serverni ishga tushirgan foydalanuvchining uy papkasi (root: /root, claudeuz: /root/vps/claudeweb)
    App.browseRoot = (App.instanceConfig && App.instanceConfig.homeDir) || '/root';
    App.currentDir = '.';
    App.loadFiles();
  });

  newFolderToggle.addEventListener('click', () => {
    createFolderForm.classList.toggle('hidden');
    if (!createFolderForm.classList.contains('hidden')) newFolderNameInput.focus();
  });

  createFolderForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = newFolderNameInput.value.trim();
    if (!name || (!App.activeProjectId && !App.browseRoot)) return;
    try {
      const res = await fetch(`/api/files/mkdir?${App.browseQuery()}&dir=${encodeURIComponent(App.currentDir)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Xatolik')); return; }
      newFolderNameInput.value = '';
      createFolderForm.classList.add('hidden');
      App.loadFiles();
    } catch {
      addSystemNote('⚠️ Serverga ulanib bo\'lmadi');
    }
  });

  uploadFileBtn.addEventListener('click', () => {
    if (!App.activeProjectId && !App.browseRoot) { addSystemNote('⚠️ Avval loyiha tanlang'); return; }
    uploadFileInput.click();
  });

  uploadFileInput.addEventListener('change', async () => {
    const file = uploadFileInput.files[0];
    uploadFileInput.value = '';
    if (!file || (!App.activeProjectId && !App.browseRoot)) return;
    uploadStatus.textContent = `Yuklanmoqda: ${file.name}...`;
    uploadStatus.classList.remove('hidden');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`/api/files/upload?${App.browseQuery()}&dir=${encodeURIComponent(App.currentDir)}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || 'Yuklashda xatolik')); }
      uploadStatus.classList.add('hidden');
      App.loadFiles();
    } catch {
      uploadStatus.classList.add('hidden');
      addSystemNote('⚠️ Serverga ulanib bo\'lmadi');
    }
  });

  Object.assign(App, { fetchProjects, renderProjectList, selectProject, renderCwdLabel, PROJECT_STATE_EVENTS, scheduleProjectsRefresh, syncActiveProjectFromCwd });
})();
