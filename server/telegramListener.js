// Telegram'dan KIRUVCHI xabarlarni tinglaydi (long polling, `getUpdates`) —
// `telegramTool.js` faqat chiqishga (`send_to_telegram`) ishlagani uchun,
// botga yozilgan narsalarni bu modul qabul qiladi.
//
// Hozirgi doira (foydalanuvchi bilan kelishilgan):
//  - Faqat Sozlamalarda kiritilgan admin chat ID'dan kelgan xabarlar
//    qabul qilinadi — boshqasi JIMgina e'tiborsiz qoldiriladi (javob ham
//    yo'q, shunda botni bilgan begona odam borligini bilmaydi).
//  - FAYL (rasm/video/ovoz/hujjat — istalgan turi) avtomatik yuklab olinib
//    `<PROJECT_DIR>/fayl_telegram/` papkasiga saqlanadi.
//  - MATN xabar hozircha faqat qabul qilinadi/log qilinadi — Claude'ga
//    ulash (xabarni faol chatga yuborib, javobni qaytarish) KEYINGI, ALOHIDA
//    bosqich (katta ish, bu yerda ataylab qilinmagan).

const fs = require('fs');
const path = require('path');
const telegramTool = require('./telegramTool');
const auditLog = require('./auditLog');

const POLL_TIMEOUT_SEC = 30;
// Bot sozlanmagan yoki vaqtinchalik xato bo'lsa shuncha kutib qayta
// uriniladi — ortiqcha tez-tez so'rov yubormaslik uchun.
const RETRY_DELAY_MS = 5000;

let offset = 0;
let saveDir = null;
let stopRequested = false;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callApi(botToken, method, params) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params || {}),
  });
  return res.json();
}

// Fayl nomidan xavfli belgilarni (yo'l ajratuvchilar, control-baytlar)
// tozalaydi — Telegram'dan kelgan nomga ishonib bo'lmaydi.
function safeFileName(name) {
  const cleaned = String(name || '').replace(/[\\/]/g, '_').replace(/[\x00-\x1f]/g, '').trim();
  return cleaned || `fayl_${Date.now()}`;
}

async function downloadAndSave(botToken, fileId, suggestedName) {
  const fileInfo = await callApi(botToken, 'getFile', { file_id: fileId });
  if (!fileInfo.ok) throw new Error(fileInfo.description || 'getFile xato qaytardi');
  const filePath = fileInfo.result.file_path;
  const res = await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
  if (!res.ok) throw new Error(`Fayl yuklab olinmadi (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());

  fs.mkdirSync(saveDir, { recursive: true });
  const name = safeFileName(suggestedName || path.basename(filePath));
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  let dest = path.join(saveDir, name);
  let i = 1;
  // Nom band bo'lsa eskisini bosib yozmaymiz — raqam qo'shib yangi nom.
  while (fs.existsSync(dest)) {
    dest = path.join(saveDir, `${stem}_${i}${ext}`);
    i += 1;
  }
  fs.writeFileSync(dest, buf);
  return path.basename(dest);
}

// Xabardagi birinchi topilgan faylni (qaysi turda bo'lmasin) ajratadi.
function extractIncomingFile(message) {
  if (message.document) {
    return { fileId: message.document.file_id, name: message.document.file_name };
  }
  if (Array.isArray(message.photo) && message.photo.length) {
    const largest = message.photo[message.photo.length - 1]; // oxirgisi eng katta o'lcham
    return { fileId: largest.file_id, name: `rasm_${message.message_id}.jpg` };
  }
  if (message.video) {
    return { fileId: message.video.file_id, name: message.video.file_name || `video_${message.message_id}.mp4` };
  }
  if (message.voice) {
    return { fileId: message.voice.file_id, name: `ovoz_${message.message_id}.ogg` };
  }
  if (message.audio) {
    return { fileId: message.audio.file_id, name: message.audio.file_name || `audio_${message.message_id}.mp3` };
  }
  if (message.video_note) {
    return { fileId: message.video_note.file_id, name: `videonote_${message.message_id}.mp4` };
  }
  if (message.sticker) {
    return { fileId: message.sticker.file_id, name: `stiker_${message.message_id}.webp` };
  }
  return null;
}

async function handleMessage(botToken, adminChatId, message) {
  const chatId = message.chat && message.chat.id;
  if (chatId === undefined || String(chatId) !== String(adminChatId)) return; // faqat admin — qolgani jim o'tkaziladi

  const incoming = extractIncomingFile(message);
  if (incoming) {
    try {
      const savedName = await downloadAndSave(botToken, incoming.fileId, incoming.name);
      auditLog.log('telegram_incoming_file', { name: savedName });
      await callApi(botToken, 'sendMessage', { chat_id: chatId, text: `✅ Fayl saqlandi: fayl_telegram/${savedName}` });
    } catch (err) {
      auditLog.log('telegram_incoming_file_error', { error: err.message });
      await callApi(botToken, 'sendMessage', { chat_id: chatId, text: `❌ Faylni saqlab bo'lmadi: ${err.message}` });
    }
    return;
  }

  if (typeof message.text === 'string' && message.text.trim()) {
    auditLog.log('telegram_incoming_text', { text: message.text.slice(0, 500) });
    await callApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: "✅ Xabar qabul qilindi. Hozircha Claude'ga ulanmagan (keyingi bosqich) — fayl yuborsangiz, workspace'ga saqlanadi.",
    });
  }
}

async function pollLoop() {
  while (!stopRequested) {
    const cfg = telegramTool.getConfig();
    if (!cfg.botToken || !cfg.adminChatId) {
      await wait(RETRY_DELAY_MS);
      continue;
    }
    let data;
    try {
      data = await callApi(cfg.botToken, 'getUpdates', {
        offset,
        timeout: POLL_TIMEOUT_SEC,
        allowed_updates: ['message'],
      });
    } catch {
      await wait(RETRY_DELAY_MS); // tarmoq xatosi — qayta uriniladi
      continue;
    }
    if (!data.ok) {
      // 409 — webhook o'rnatilgan bo'lishi mumkin (getUpdates u bilan
      // bir vaqtda ishlamaydi), avtomatik o'chirib qayta urinamiz.
      if (data.error_code === 409) await callApi(cfg.botToken, 'deleteWebhook', {}).catch(() => {});
      await wait(RETRY_DELAY_MS);
      continue;
    }
    for (const update of data.result) {
      offset = update.update_id + 1;
      if (update.message) {
        await handleMessage(cfg.botToken, cfg.adminChatId, update.message).catch(() => {});
      }
    }
  }
}

// `projectDir` — fayllar qayerga saqlanishini belgilaydi
// (`<projectDir>/fayl_telegram/`), odatda asosiy PROJECT_DIR.
function start(projectDir) {
  saveDir = path.join(projectDir, 'fayl_telegram');
  stopRequested = false;
  pollLoop();
}

module.exports = { start };
