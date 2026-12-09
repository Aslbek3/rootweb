// Telegram sozlamalari sahifasi — bot tokeni/admin chat ID shu yerda
// kiritiladi. Haqiqiy yuborish esa chatda Claude'ga "telegramga yubor"
// deyilganda `send_to_telegram` tool orqali ishga tushadi
// (server/telegramTool.js).

const botTokenInput = document.getElementById('botToken');
const adminIdInput = document.getElementById('adminId');
const form = document.getElementById('telegramForm');
const testBtn = document.getElementById('testBtn');
const statusMsg = document.getElementById('statusMsg');
const statusInfo = document.getElementById('statusInfo');

function showStatus(text, ok) {
  statusMsg.className = 'auth-status ' + (ok ? 'ok' : 'err');
  statusMsg.textContent = text;
}

async function load() {
  try {
    const res = await fetch('/api/telegram/config');
    const data = await res.json();
    statusInfo.textContent = data.configured
      ? `✅ Ulangan (admin ID: ${data.adminChatId})`
      : '⚠️ Hali ulanmagan';
    adminIdInput.value = data.adminChatId || '';
    botTokenInput.placeholder = data.botTokenMasked
      ? `Joriy: ${data.botTokenMasked} — o'zgartirish uchun yangisini yozing`
      : 'Bot tokeni (masalan 123456:AAxx...)';
    testBtn.disabled = !data.configured;
  } catch {
    statusInfo.textContent = "Yuklab bo'lmadi";
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await fetch('/api/telegram/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botToken: botTokenInput.value.trim(),
        adminChatId: adminIdInput.value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) { showStatus(data.error || 'Xatolik', false); return; }
    botTokenInput.value = '';
    showStatus('✅ Saqlandi', true);
    load();
  } catch {
    showStatus("Serverga ulanib bo'lmadi", false);
  }
});

testBtn.addEventListener('click', async () => {
  showStatus('Yuborilmoqda…', true);
  try {
    const res = await fetch('/api/telegram/test', { method: 'POST' });
    const data = await res.json();
    showStatus(res.ok ? '✅ Test xabari yuborildi' : (data.error || 'Xatolik'), res.ok);
  } catch {
    showStatus("Serverga ulanib bo'lmadi", false);
  }
});

load();
