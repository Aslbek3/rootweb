// files.js — fayllar paneli va fayl ko'rish/tahrirlash
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addSystemNote, confirmDialog, escapeHtml, fileBreadcrumbEl, fileDownloadBtn, fileEditBtn, fileSaveBtn, fileTreeEl, fileViewer, fileViewerCloseBtn, fileViewerContent, fileViewerEditor, fileViewerName, fileViewerOverlay, formatSize, openOverlay, promptDialog, requestCloseOverlay } = App;

  // `projectId=` (oddiy loyiha rejimi) yoki `root=` (papka-yorliq rejimi) —
  // barcha fayl-amal so'rovlari shu orqali quriladi.
  function browseQuery() {
    return App.browseRoot
      ? `root=${encodeURIComponent(App.browseRoot)}`
      : `projectId=${encodeURIComponent(App.activeProjectId)}`;
  }

  async function loadFiles() {
    if (!App.activeProjectId && !App.browseRoot) {
      fileTreeEl.innerHTML = '<div class="empty-hint">Avval loyiha tanlang.</div>';
      fileBreadcrumbEl.innerHTML = '';
      return;
    }
    try {
      const res = await fetch(`/api/files?${browseQuery()}&dir=${encodeURIComponent(App.currentDir)}`);
      const data = await res.json();
      if (!res.ok) {
        fileTreeEl.innerHTML = `<div class="empty-hint">${escapeHtml(data.error || 'Xatolik')}</div>`;
        return;
      }
      renderBreadcrumb();
      fileTreeEl.innerHTML = '';
      if (App.currentDir !== '.') {
        const upRow = document.createElement('div');
        upRow.className = 'file-row file-up';
        upRow.innerHTML = '<span class="file-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg></span><span class="file-name">..</span>';
        upRow.addEventListener('click', () => {
          const parts = App.currentDir.split('/');
          parts.pop();
          App.currentDir = parts.length ? parts.join('/') : '.';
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
        const relPath = App.currentDir === '.' ? entry.name : `${App.currentDir}/${entry.name}`;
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
          if (entry.type === 'dir') { App.currentDir = relPath; loadFiles(); }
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
    rootSeg.addEventListener('click', () => { App.currentDir = '.'; loadFiles(); });
    fileBreadcrumbEl.appendChild(rootSeg);
    if (App.currentDir === '.') return;
    const parts = App.currentDir.split('/');
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      const pathAtClick = acc;
      fileBreadcrumbEl.appendChild(document.createTextNode(' / '));
      const seg = document.createElement('span');
      seg.className = 'crumb';
      seg.textContent = part;
      seg.addEventListener('click', () => { App.currentDir = pathAtClick; loadFiles(); });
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
    App.stopLogStream();
    if (App.liveLogBtn) App.liveLogBtn.classList.add('hidden');
    App.currentFilePath = relPath;
    App.currentFileEditable = false;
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
        App.currentFileEditable = true;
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
    fileEditBtn.classList.toggle('hidden', on || !App.currentFileEditable);
    fileSaveBtn.classList.toggle('hidden', !on);
    if (on) {
      fileViewerEditor.value = fileViewerContent.textContent;
      fileViewerEditor.focus();
    }
  }

  fileEditBtn.addEventListener('click', () => setFileEditMode(true));

  fileSaveBtn.addEventListener('click', async () => {
    if ((!App.activeProjectId && !App.browseRoot) || !App.currentFilePath) return;
    fileSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/file?${browseQuery()}&file=${encodeURIComponent(App.currentFilePath)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: fileViewerEditor.value }),
      });
      const data = await res.json();
      if (!res.ok) { addSystemNote('⚠️ ' + (data.error || "Saqlanmadi")); return; }
      fileViewerContent.textContent = fileViewerEditor.value;
      setFileEditMode(false);
      highlightFileContent(App.currentFilePath);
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
    App.stopLogStream();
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

  Object.assign(App, { browseQuery, loadFiles, setFileEditMode, openFileViewer });
})();
