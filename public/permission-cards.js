// permission-cards.js — ruxsat va savol kartochkalari
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { RISK_LABEL, describeToolCall, escapeHtml, explainBash, makeCopyBtn, renderLineDiff, renderTarget, scrollToBottom, toolSummary } = App;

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
      App.send({ type: 'permission', id: reqId, approve });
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
      App.send({ type: 'question_answer', id: reqId, answers });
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

  Object.assign(App, { addPermissionCard, addQuestionCard });
})();
