// Telegram'ga yuborish — sozlamalarda kiritilgan bot_token/admin chat_id
// orqali Claude'ga "send_to_telegram" degan tool beradi. Foydalanuvchi
// chatda "buni telegramga yubor" desa, Claude shu toolni chaqiradi —
// alohida tugma/menyu shart emas.
//
// MCP (Model Context Protocol) server sifatida ro'yxatdan o'tadi
// (`@anthropic-ai/claude-agent-sdk`ning `createSdkMcpServer`/`tool` orqali),
// shuning uchun bu tool ham boshqa har qanday tool kabi (Write/Edit/Bash)
// `sessionManager.js`dagi `canUseTool` orqali o'tadi va ruxsat so'raydi —
// tashqariga ma'lumot ketishi doim foydalanuvchi ko'zi oldida bo'ladi.

const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const { createSdkMcpServer, tool } = require('@anthropic-ai/claude-agent-sdk');
const { writeJsonAtomic, readJson } = require('./atomicFile');

const DATA_FILE = path.join(__dirname, 'data', 'telegram.json');

// Telegram bot API: sendDocument ~50MB, sendPhoto fayl-yuklash orqali ~10MB.
// Ikkalasi uchun ham xavfsiz umumiy chegara.
const MAX_BYTES = 45 * 1024 * 1024;
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);

function getConfig() {
  const cfg = readJson(DATA_FILE, {});
  return {
    botToken: typeof cfg.botToken === 'string' ? cfg.botToken : '',
    adminChatId: typeof cfg.adminChatId === 'string' ? cfg.adminChatId : '',
  };
}

// `botToken` bo'sh/berilmagan bo'lsa eski qiymat saqlanadi — forma bo'sh
// qoldirilsa mavjud tokenni o'chirib qo'ymaslik uchun.
function setConfig({ botToken, adminChatId }) {
  const current = getConfig();
  const next = {
    botToken: typeof botToken === 'string' && botToken.trim() ? botToken.trim() : current.botToken,
    adminChatId: typeof adminChatId === 'string' ? adminChatId.trim() : current.adminChatId,
  };
  writeJsonAtomic(DATA_FILE, next);
  return next;
}

async function callTelegram(method, { body, form }) {
  const cfg = getConfig();
  if (!cfg.botToken || !cfg.adminChatId) {
    return { ok: false, error: "Telegram ulanmagan — Sozlamalar → Telegram bo'limida bot tokeni va admin ID kiritilsin." };
  }
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/${method}`, form
      ? { method: 'POST', body: form }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: cfg.adminChatId, ...body }) });
  } catch (err) {
    return { ok: false, error: `Telegram'ga ulanib bo'lmadi: ${err.message}` };
  }
  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: `Telegram kutilmagan javob qaytardi (${res.status})` };
  }
  if (!data.ok) return { ok: false, error: data.description || "Telegram xato qaytardi" };
  return { ok: true };
}

function sendTestMessage() {
  return callTelegram('sendMessage', { body: { text: "✅ Test xabari — ClaudeUZ saytidan ulanish tasdiqlandi." } });
}

// `cwd` — loyiha papkasi, `filePath` shunga nisbatan. Papkadan tashqariga
// chiqishga (masalan `../../etc/passwd`) yo'l qo'yilmaydi.
async function sendToAdmin({ cwd, filePath, text }) {
  if (!filePath && !text) {
    return { ok: false, error: 'Yuborish uchun fayl yoki matn kerak.' };
  }

  if (!filePath) {
    return callTelegram('sendMessage', { body: { text } });
  }

  const root = path.resolve(cwd);
  const resolved = path.resolve(root, filePath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return { ok: false, error: "Fayl loyiha papkasidan tashqarida bo'lishi mumkin emas." };
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return { ok: false, error: `Fayl topilmadi: ${filePath}` };
  }
  const stat = fs.statSync(resolved);
  if (stat.size > MAX_BYTES) {
    return { ok: false, error: `Fayl juda katta (${(stat.size / 1024 / 1024).toFixed(1)}MB) — Telegram orqali 45MB dan katta fayl yuborib bo'lmaydi.` };
  }

  const cfg = getConfig();
  if (!cfg.botToken || !cfg.adminChatId) {
    return { ok: false, error: "Telegram ulanmagan — Sozlamalar → Telegram bo'limida bot tokeni va admin ID kiritilsin." };
  }

  const isImage = IMAGE_EXT.has(path.extname(resolved).toLowerCase());
  const method = isImage ? 'sendPhoto' : 'sendDocument';
  const field = isImage ? 'photo' : 'document';

  const buf = fs.readFileSync(resolved);
  const form = new FormData();
  form.append('chat_id', cfg.adminChatId);
  if (text) form.append('caption', text);
  form.append(field, new Blob([buf]), path.basename(resolved));

  return callTelegram(method, { form });
}

// `cwd` — shu sessiyaning loyiha papkasi (sessionManager.js'dagi `createSession`
// parametri bilan bir xil), har sessiya o'z MCP server nusxasini oladi shunda
// fayl yo'li doim to'g'ri loyihaga nisbatan hal qilinadi.
function createMcpServer(cwd) {
  return createSdkMcpServer({
    name: 'telegram',
    version: '1.0.0',
    tools: [
      tool(
        'send_to_telegram',
        "Loyiha papkasidagi faylni (rasm, zip, matn, hujjat va boshqa turdagi fayl) yoki oddiy matnni Telegram orqali adminga yuboradi. Foydalanuvchi chatda 'telegramga yubor'/'adminga yubor' kabi so'rov bilsa shu tool ishlatiladi.",
        {
          filePath: z.string().optional().describe("Loyiha papkasiga nisbatan fayl yo'li, masalan \"natija.zip\" yoki \"rasm.png\". Faqat matn yuborilsa bo'sh qoldiriladi."),
          text: z.string().optional().describe('Yuboriladigan matn, yoki fayl bilan birga ketadigan izoh (caption).'),
        },
        async ({ filePath, text }) => {
          const result = await sendToAdmin({ cwd, filePath, text });
          if (!result.ok) {
            return { content: [{ type: 'text', text: `❌ ${result.error}` }], isError: true };
          }
          return { content: [{ type: 'text', text: '✅ Telegram\'ga yuborildi.' }] };
        },
      ),
    ],
  });
}

module.exports = { getConfig, setConfig, sendTestMessage, sendToAdmin, createMcpServer };
