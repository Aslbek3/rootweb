// bot-chat.js — bot bilan suhbat, loyiha almashtirgich
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { PM2_STATUS_LABEL, addSystemNote, closeDrawer, confirmDialog, cwdLabel, fetchProjects, fileDownloadBtn, fileEditBtn, fileViewerContent, fileViewerName, openFileViewer, openOverlay, pm2StatusBadge, projectSwitcher, requestCloseOverlay, selectProject, send, setFileEditMode, startLogStream, stopLogStream } = App;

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
    App.currentFileEditable = false;
    setFileEditMode(false);

    // "jonli" tugmasi fayl ko'ruvchi sarlavhasiga qo'shiladi (faqat loglar
    // uchun; oddiy fayl ochilganda olib tashlanadi).
    if (!App.liveLogBtn) {
      App.liveLogBtn = document.createElement('button');
      App.liveLogBtn.type = 'button';
      App.liveLogBtn.className = 'live-log-btn';
      App.liveLogBtn.textContent = 'jonli';
      App.liveLogBtn.title = 'Yangi qatorlarni real vaqtda kuzatish';
      fileViewerName.insertAdjacentElement('afterend', App.liveLogBtn);
    }
    App.liveLogBtn.classList.remove('hidden');
    App.liveLogBtn.onclick = () => {
      if (App.logStream) stopLogStream();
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
    if (!App.activeProjectPm2Name) { pm2StatusBadge.classList.add('hidden'); return; }
    const match = processes.find((p) => p.name === App.activeProjectPm2Name);
    if (!match) { pm2StatusBadge.classList.add('hidden'); return; }
    pm2StatusBadge.classList.remove('hidden');
    pm2StatusBadge.textContent = `${App.activeProjectPm2Name}: ${PM2_STATUS_LABEL[match.status] || match.status}`;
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
    if (!App.projectsList.length) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = "Loyiha yo'q.";
      projectSwitcher.appendChild(hint);
      return;
    }
    for (const p of App.projectsList) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'switcher-row' + (p.id === App.activeProjectId ? ' active' : '');
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(p.id === App.activeProjectId));
      const badge = p.pending > 0 ? 'ruxsat!' : (p.busy ? 'band' : '');
      row.innerHTML = '<span class="switcher-label"></span><span class="switcher-path"></span>'
        + (badge ? `<span class="row-badge ${p.pending > 0 ? 'pending' : 'busy'}">${badge}</span>` : '');
      row.querySelector('.switcher-label').textContent = p.label;
      row.querySelector('.switcher-path').textContent = p.path;
      row.addEventListener('click', () => {
        requestCloseOverlay('switcher');
        if (p.id !== App.activeProjectId) {
          App.browseRoot = null;
          App.activeProjectId = p.id;
          App.isSwitching = true;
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

  Object.assign(App, { openBotChat, showBotLogs, updatePm2Badge });
})();
