// streaming.js — faollik ko'rsatkichi, streaming, setBusy
// (app.js bo'lib chiqarilgan; umumiy holat va funksiyalar window.App orqali)
(() => {
  const App = window.App;
  const { addBubble, appendMeta, attachCodeCopyButtons, highlightCode, input, messagesEl, rawTextOf, renderMarkdown, scrollToBottom, sendBtn, statusDot, stopBtn } = App;

  // ---------------- faollik ko'rsatkichi ----------------
  // "generating" yonida "oxirgi faollik: Ns oldin" — serverdan har qanday
  // mazmunli voqea kelganda nolga tushadi. 60s'dan oshsa sariq: bu "Claude
  // jim, lekin hali ishlayapti (uzoq buyruq)" yoki "nimadir qotdi" degan
  // signal — foydalanuvchi endi ko'r-ko'rona kutmaydi.
  const ACTIVITY_STALE_SEC = 60;
  // Bular Claude'ning ishi haqida hech narsa demaydi — hisobga olinmaydi.
  const NON_ACTIVITY_EVENTS = new Set(['pong', 'chat_ack', 'rate_limit_data', 'rx', 'commands']);
  App.lastActivityAt = Date.now();

  function formatAgo(sec) {
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    return `${m} daq ${sec % 60}s`;
  }

  function updateActivityLabel() {
    if (!App.typingEl) return;
    const label = App.typingEl.querySelector('.activity');
    if (!label) return;
    const sec = Math.max(0, Math.floor((Date.now() - App.lastActivityAt) / 1000));
    label.textContent = `oxirgi faollik: ${formatAgo(sec)} oldin`;
    App.typingEl.classList.toggle('stale', sec >= ACTIVITY_STALE_SEC);
  }
  setInterval(updateActivityLabel, 1000);

  function showTyping() {
    // Tarix chizilayotganda indikator fragment'dan OLDIN ekranga tushib,
    // tepada qolib ketardi — `session_state` oxirida `setBusy` o'zi ko'rsatadi.
    if (App.replaying) return;
    if (App.typingEl) return;
    App.typingEl = document.createElement('div');
    App.typingEl.className = 'typing';
    App.typingEl.innerHTML = '<span class="dim">generating</span><span class="cursor-blink">▋</span><span class="activity"></span>';
    messagesEl.appendChild(App.typingEl);
    updateActivityLabel();
    scrollToBottom();
  }

  function hideTyping() {
    if (App.typingEl) { App.typingEl.remove(); App.typingEl = null; }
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
    if (!App.busy) return;
    if (App.typingEl && App.typingEl !== messagesEl.lastElementChild) hideTyping();
    showTyping();
  }

  function setBusy(v) {
    App.busy = v;
    // Yuborish tugmasi band holatda ham KO'RINADI. Avval u yashirilardi va
    // `submit` handleri ham `if (busy) return` bilan to'sib turardi — ya'ni
    // Claude ishlayotganda unga qo'shimcha ko'rsatma yozib bo'lmasdi.
    // Terminaldagi Claude Code'da esa bu mumkin: yozgan xabaringiz navbatga
    // tushadi va joriy navbat tugagach uzatiladi. Server tomonida navbat
    // (`messageQueue`) allaqachon bor edi — faqat interfeys to'sib turardi.
    sendBtn.style.display = 'flex';
    stopBtn.style.display = v ? 'flex' : 'none';
    input.placeholder = v ? "Qo'shimcha ko'rsatma yozing (navbatga tushadi)..." : 'Xabar yozing...';
    statusDot.className = 'status-dot ' + (v ? 'working' : (App.ws && App.ws.readyState === 1 ? 'connected' : ''));
    if (v) showTyping(); else hideTyping();
    reflectActiveBusy(v);
  }

  // Faol loyihaning "band" belgisi (yon panel / drawer) darhol o'zgarsin —
  // server ro'yxati (`/api/projects`) keyingi yangilanishda tasdiqlaydi.
  function reflectActiveBusy(v) {
    const p = App.projectsList.find((x) => x.id === App.activeProjectId);
    if (!p || !!p.busy === !!v) return;
    p.busy = !!v;
    // Keyingi server javobi (farq qilsa ham, qilmasa ham) qayta chizilsin.
    App.lastProjectsSignature = '';
    App.renderProjectList();
  }

  Object.assign(App, { NON_ACTIVITY_EVENTS, hideTyping, streamBubbles, onAssistantDelta, finalizeStreamFor, finalizeAllStreams, showTypingAtEnd, setBusy });
})();
