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

  if (!active) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'auth-btn small';
    btn.textContent = "Shu hisobga o'tish";
    btn.addEventListener('click', () => switchAccount(slot));
    actionsEl.appendChild(btn);
  }
}

async function loadAccounts() {
  try {
    const res = await fetch('/api/accounts');
    const data = await res.json();
    renderSlot('A', data.slots.A, data.active === 'A');
    renderSlot('B', data.slots.B, data.active === 'B');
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
    if (data.skipped) msg += ` ${data.skipped} ta band suhbat eski hisobda davom etmoqda — tugagach/chatni tozalagach yangilanadi.`;
    window.alert(msg);
    loadAccounts();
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
    if (state.success) loadAccounts();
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

async function startLogin(slot) {
  activeSlot = slot;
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

loadAccounts();
