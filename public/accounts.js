// Claude hisoblari (A/B) sahifasining mantiqi — ikki slot, har biriga
// alohida ulash (login) va ular orasida qo'lda almashtirish.
//
// XSS'ga qarshi ehtiyot: `auth.js`dagi kabi, login jarayonining xom
// chiqishi faqat `textContent` orqali qo'yiladi, havolalar DOM API bilan
// yasaladi — satr sifatida HTML umuman qurilmaydi.

const infoA = document.getElementById('infoA');
const infoB = document.getElementById('infoB');
const actionsA = document.getElementById('actionsA');
const actionsB = document.getElementById('actionsB');
const reconnectA = document.getElementById('reconnectA');
const reconnectB = document.getElementById('reconnectB');
const loginCard = document.getElementById('loginCard');
const loginTitle = document.getElementById('loginTitle');
const submitBtn = document.getElementById('submitBtn');
const codeInput = document.getElementById('codeInput');
const linkArea = document.getElementById('linkArea');
const output = document.getElementById('output');
const statusMsg = document.getElementById('statusMsg');

let polling = null;
let activeSlot = null; // hozir login qilinayotgan slot
// "Qayta ulash" bosilganda havola uchun tab OLDINDAN ochiladi (bosish
// paytida — aks holda brauzer popup'ni to'sadi), havola kelgach unga yo'naltiriladi.
let pendingLoginTab = null;
let focusedCodeForLogin = false;

// ---------------- obuna limitlari ----------------
const usageCheckedEl = document.getElementById('usageChecked');
const usageRefreshBtn = document.getElementById('usageRefreshBtn');
const usageEls = { A: document.getElementById('usageA'), B: document.getElementById('usageB') };
const hintEls = { A: document.getElementById('hintA'), B: document.getElementById('hintB') };
const switchBtns = { A: null, B: null };
let accountsData = null;
let usageData = null;
// Server soati bilan telefon soati farq qilishi mumkin — "N daqiqa oldin"
// server bergan yoshdan hisoblanadi.
let usageAgeAtReceive = 0;
let usageReceivedAt = 0;
const WEEKLY_SWITCH_HINT_PCT = 90;

function safeHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : null;
  } catch {
    return null;
  }
}

function renderLinkified(el, text) {
  el.textContent = '';
  const re = /https?:\/\/\S+/g;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
    const href = safeHttpUrl(m[0]);
    if (href) {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = m[0];
      el.appendChild(a);
    } else {
      el.appendChild(document.createTextNode(m[0]));
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
}

const PLAN_LABEL = { pro: 'Pro', max: 'Max', free: 'Free' };

function renderSlot(slot, data, active) {
  const infoEl = slot === 'A' ? infoA : infoB;
  const actionsEl = slot === 'A' ? actionsA : actionsB;
  const reconnectBtn = slot === 'A' ? reconnectA : reconnectB;
  actionsEl.textContent = '';

  switchBtns[slot] = null;
  if (!data.connected) {
    infoEl.textContent = 'Hali ulanmagan';
    reconnectBtn.classList.add('hidden');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'auth-btn small';
    btn.textContent = 'Ulash';
    btn.addEventListener('click', () => startLogin(slot));
    actionsEl.appendChild(btn);
    return;
  }

  infoEl.textContent = '';
  const emailSpan = document.createElement('span');
  emailSpan.className = 'acct-email';
  emailSpan.textContent = data.email || "(email noma'lum)";
  infoEl.appendChild(emailSpan);
  if (data.subscriptionType) {
    const planBadge = document.createElement('span');
    planBadge.className = 'acct-badge plan';
    planBadge.textContent = PLAN_LABEL[data.subscriptionType] || data.subscriptionType;
    infoEl.appendChild(planBadge);
  }
  if (active) {
    const activeBadge = document.createElement('span');
    activeBadge.className = 'acct-badge active';
    activeBadge.textContent = '✓ Faol';
    infoEl.appendChild(activeBadge);
  }

  reconnectBtn.classList.remove('hidden');
  reconnectBtn.onclick = () => startLogin(slot);

  switchBtns[slot] = null;
  if (!active) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'auth-btn small';
    btn.textContent = "Shu hisobga o'tish";
    btn.addEventListener('click', () => switchAccount(slot));
    actionsEl.appendChild(btn);
    switchBtns[slot] = btn;
  }
}

// Almashtirishda band bo'lgan sessiyalar eski hisobda ishini tugatadi,
// so'ng server ularni yopadi — son 0 bo'lguncha vaqti-vaqti bilan tekshiriladi.
const pendingEl = document.getElementById('pendingSessions');
const liveWarnEl = document.getElementById('liveWarn');

// Jonli credentials bo'sh tokenga aylangan (token poygasi). Server uni
// avtomatik TIKLAMAYDI — eski nusxaning refresh tokeni bekor bo'lgan bo'lishi
// mumkin. Foydalanuvchi faol hisobni qayta ulashi yoki boshqasiga o'tishi kerak.
function renderLiveWarning(data) {
  const bad = data && data.live === 'invalid';
  liveWarnEl.textContent = bad
    ? `⚠️ Jonli Claude tokeni bo'shab qoldi (faol hisob: ${data.active}). Avtomatik tiklanmaydi — faol hisobni "Qayta ulash" bilan ulang yoki boshqa hisobga o'ting. Shu paytgacha suhbatlar ishlamaydi.`
    : '';
  liveWarnEl.classList.toggle('hidden', !bad);
}
const PENDING_POLL_MS = 15 * 1000;
let pendingTimer = null;

function renderPendingSessions(n) {
  const count = Number(n) || 0;
  pendingEl.textContent = count ? `${count} ta sessiya ish tugagach yangi hisobga o'tadi` : '';
  pendingEl.classList.toggle('hidden', !count);
  clearTimeout(pendingTimer);
  pendingTimer = count ? setTimeout(loadAccounts, PENDING_POLL_MS) : null;
}

async function loadAccounts() {
  try {
    const res = await fetch('/api/accounts');
    const data = await res.json();
    accountsData = data;
    renderSlot('A', data.slots.A, data.active === 'A');
    renderSlot('B', data.slots.B, data.active === 'B');
    renderPendingSessions(data.pendingSessions);
    renderLiveWarning(data);
    renderUsage();
  } catch {
    infoA.textContent = infoB.textContent = "Yuklab bo'lmadi";
  }
}

async function switchAccount(slot) {
  const ok = window.confirm(`Hisob ${slot}ga o'tilsinmi? Ochiq suhbatlar (band bo'lmaganlari) qayta ishga tushadi.`);
  if (!ok) return;
  try {
    const res = await fetch('/api/accounts/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot }),
    });
    const data = await res.json();
    if (!res.ok) { window.alert(data.error || 'Xatolik'); return; }
    let msg = `Hisob ${slot}ga o'tildi (${data.email || ''}).`;
    if (data.skipped) msg += ` ${data.skipped} ta sessiya ish tugagach yangi hisobga o'tadi.`;
    window.alert(msg);
    loadAccounts();
    loadUsage(false);
  } catch {
    window.alert("Serverga ulanib bo'lmadi");
  }
}

function render(state) {
  const text = state.output || '';
  renderLinkified(output, text);
  output.scrollTop = output.scrollHeight;

  const urlMatch = text.match(/https?:\/\/\S+/);
  const href = urlMatch ? safeHttpUrl(urlMatch[0]) : null;
  if (href) {
    linkArea.textContent = '';
    const box = document.createElement('div');
    box.className = 'auth-link-box';
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = urlMatch[0];
    box.appendChild(a);
    linkArea.appendChild(box);
    if (pendingLoginTab && !pendingLoginTab.closed) {
      try { pendingLoginTab.location.href = href; } catch { /* tab yopilgan */ }
      pendingLoginTab = null;
    }
    if (!focusedCodeForLogin && !codeInput.disabled) {
      focusedCodeForLogin = true;
      codeInput.focus();
    }
  }

  if (state.done) {
    clearInterval(polling);
    polling = null;
    submitBtn.disabled = true;
    codeInput.disabled = true;
    statusMsg.className = 'auth-status ' + (state.success ? 'ok' : 'err');
    statusMsg.textContent = state.success
      ? `Muvaffaqiyatli ulandi${state.accountInfo && state.accountInfo.email ? ': ' + state.accountInfo.email : ''}!`
      : "Xatolik yuz berdi (yuqoridagi output'ni ko'ring)";
    if (pendingLoginTab) { try { pendingLoginTab.close(); } catch { /* */ } pendingLoginTab = null; }
    if (state.success) { loadAccounts(); loadUsage(true); }
  } else if (state.running) {
    statusMsg.className = 'auth-status dim';
    statusMsg.textContent = 'Jarayon ishlamoqda…';
  }
}

async function poll() {
  try {
    const res = await fetch('/api/accounts/login-status');
    render(await res.json());
  } catch { /* vaqtinchalik tarmoq uzilishi — keyingi poll'da qayta uriniladi */ }
}

async function startLogin(slot, { openTab = false } = {}) {
  activeSlot = slot;
  focusedCodeForLogin = false;
  if (openTab) {
    // Bosish ichida, sinxron — popup bloklanmasin. `opener` uziladi.
    pendingLoginTab = window.open('', '_blank');
    if (pendingLoginTab) { try { pendingLoginTab.opener = null; } catch { /* */ } }
  }
  loginCard.classList.remove('hidden');
  loginTitle.textContent = `Hisob ${slot}ni ulash`;
  loginCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  output.textContent = '';
  linkArea.textContent = '';
  submitBtn.disabled = false;
  codeInput.disabled = false;
  statusMsg.className = 'auth-status dim';
  statusMsg.textContent = 'Boshlanmoqda…';
  try {
    const res = await fetch('/api/accounts/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot }),
    });
    const data = await res.json();
    if (!res.ok) {
      statusMsg.className = 'auth-status err';
      statusMsg.textContent = data.error || 'Xatolik';
      if (pendingLoginTab) { try { pendingLoginTab.close(); } catch { /* */ } pendingLoginTab = null; }
      return;
    }
    render(data);
  } catch {
    statusMsg.className = 'auth-status err';
    statusMsg.textContent = "Serverga ulanib bo'lmadi";
    return;
  }
  clearInterval(polling);
  polling = setInterval(poll, 1500);
}

submitBtn.addEventListener('click', async () => {
  const code = codeInput.value.trim();
  if (!code) return;
  submitBtn.disabled = true;
  try {
    const res = await fetch('/api/accounts/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      statusMsg.className = 'auth-status err';
      statusMsg.textContent = data.error || 'Xatolik';
      submitBtn.disabled = false;
      return;
    }
    codeInput.value = '';
    setTimeout(poll, 500);
  } catch {
    statusMsg.className = 'auth-status err';
    statusMsg.textContent = "Serverga ulanib bo'lmadi";
    submitBtn.disabled = false;
  }
});

// ---------------- obuna limitlari: chizish ----------------

function levelClass(p) {
  if (p > 90) return 'lvl-bad';
  if (p >= 70) return 'lvl-warn';
  return 'lvl-ok';
}

// "2 kun 5 soat", "5 soat 12 daqiqa", "12 daqiqa".
function fmtUntil(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  let ms = t - Date.now();
  if (ms <= 60 * 1000) return 'hozir';
  const d = Math.floor(ms / 86400000); ms -= d * 86400000;
  const h = Math.floor(ms / 3600000); ms -= h * 3600000;
  const m = Math.floor(ms / 60000);
  if (d > 0) return h > 0 ? `${d} kun ${h} soat` : `${d} kun`;
  if (h > 0) return m > 0 ? `${h} soat ${m} daqiqa` : `${h} soat`;
  return `${m} daqiqa`;
}

function fmtAgo(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'hozirgina';
  if (min < 60) return `${min} daqiqa oldin`;
  const h = Math.floor(min / 60);
  return `${h} soat oldin`;
}

function renderChecked() {
  if (!usageData) return;
  const age = usageAgeAtReceive + (Date.now() - usageReceivedAt);
  usageCheckedEl.textContent = `oxirgi tekshiruv: ${fmtAgo(age)}`;
}

function barRow(label, w) {
  const row = document.createElement('div');
  row.className = 'rl-row';
  const top = document.createElement('div');
  top.className = 'rl-label-row';
  const name = document.createElement('span');
  name.className = 'rl-name';
  name.textContent = label;
  const pct = document.createElement('span');
  pct.className = 'rl-pct';
  pct.textContent = w ? `${Math.round(w.percent)}%` : '—';
  top.append(name, pct);
  const track = document.createElement('div');
  track.className = 'rl-track';
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', label);
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('div');
  fill.className = `rl-fill ${w ? levelClass(w.percent) : 'lvl-ok'}`;
  fill.style.width = `${w ? Math.max(0, Math.min(100, w.percent)) : 0}%`;
  if (w) track.setAttribute('aria-valuenow', String(Math.round(w.percent)));
  track.appendChild(fill);
  row.append(top, track);
  const until = w && w.resetsAt ? fmtUntil(w.resetsAt) : '';
  if (until) {
    const reset = document.createElement('div');
    reset.className = 'rl-reset';
    reset.textContent = `qayta tiklanadi: ${until}`;
    row.appendChild(reset);
  }
  return row;
}

function renderSlotUsage(slot) {
  const box = usageEls[slot];
  const info = accountsData && accountsData.slots[slot];
  box.textContent = '';
  if (info && !info.connected) return; // ulanmagan — "Ulash" tugmasi yetarli
  const u = usageData && usageData.slots && usageData.slots[slot];
  if (!u) {
    const sk = document.createElement('div');
    sk.className = 'usage-skeleton';
    box.appendChild(sk);
    return;
  }
  const st = document.createElement('div');
  st.className = `token-status ${u.tokenStatus}`;
  st.textContent = u.tokenStatus === 'ok' ? '✓ ishlayapti'
    : u.tokenStatus === 'expired' ? '⚠️ eskirgan' : "⚠️ tekshirib bo'lmadi";
  if (u.tokenStatus !== 'ok' && u.message) {
    const m = document.createElement('span');
    m.className = 'token-msg';
    m.textContent = `— ${u.message}`;
    st.appendChild(m);
  }
  box.appendChild(st);
  if (u.tokenStatus === 'expired') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'auth-btn reconnect-big';
    btn.textContent = 'Qayta ulash';
    btn.addEventListener('click', () => startLogin(slot, { openTab: true }));
    box.appendChild(btn);
    return;
  }
  if (u.fiveHour || u.weekly) {
    box.appendChild(barRow('5 soatlik', u.fiveHour));
    box.appendChild(barRow('Haftalik', u.weekly));
  } else if (u.message) {
    // Masalan, faol hisob: limit faqat sessiyadan olinadi (token poygasidan saqlanish).
    const note = document.createElement('div');
    note.className = 'usage-note';
    note.textContent = u.message;
    box.appendChild(note);
  }
}

// Faol hisobning haftalik limiti tugayapti, ikkinchisi ishlayapti —
// faqat KO'RSATMA (avtomatik almashtirish yo'q).
function applyRecommendation() {
  for (const s of ['A', 'B']) {
    hintEls[s].classList.add('hidden');
    if (switchBtns[s]) switchBtns[s].classList.remove('recommend');
  }
  if (!usageData || !accountsData) return;
  const active = accountsData.active;
  const other = active === 'A' ? 'B' : 'A';
  const a = usageData.slots && usageData.slots[active];
  const o = usageData.slots && usageData.slots[other];
  if (!a || !a.weekly || a.weekly.percent <= WEEKLY_SWITCH_HINT_PCT) return;
  if (!o || o.tokenStatus !== 'ok' || !switchBtns[other]) return;
  hintEls[other].textContent = `Faol hisob limiti tugayapti (haftalik ${Math.round(a.weekly.percent)}%) — shu hisobga o'tish tavsiya etiladi`;
  hintEls[other].classList.remove('hidden');
  switchBtns[other].classList.add('recommend');
}

function renderUsage() {
  renderSlotUsage('A');
  renderSlotUsage('B');
  applyRecommendation();
  renderChecked();
}

let usageLoading = false;
async function loadUsage(force) {
  if (usageLoading) return;
  usageLoading = true;
  usageRefreshBtn.classList.add('spin');
  usageRefreshBtn.disabled = true;
  if (!usageData) usageCheckedEl.textContent = 'tekshirilmoqda…';
  try {
    const res = await fetch(force ? '/api/accounts/usage/refresh' : '/api/accounts/usage', { method: force ? 'POST' : 'GET' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Xatolik');
    usageData = data;
    usageReceivedAt = Date.now();
    usageAgeAtReceive = Math.max(0, (Number(data.serverNow) || usageReceivedAt) - (Number(data.checkedAt) || usageReceivedAt));
    renderUsage();
  } catch (err) {
    usageCheckedEl.textContent = `limitlarni olib bo'lmadi: ${err.message}`;
  } finally {
    usageLoading = false;
    usageRefreshBtn.classList.remove('spin');
    usageRefreshBtn.disabled = false;
  }
}

usageRefreshBtn.addEventListener('click', () => loadUsage(true));
setInterval(renderChecked, 30 * 1000);

loadAccounts();
loadUsage(false);
