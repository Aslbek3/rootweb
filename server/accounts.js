// Claude hisoblari A/B — HAQIQIY almashtirish.
//
// `claude auth login` bir vaqtda faqat BITTA hisobga ulanadi (joriy
// credentials fayliga yozadi: `~/.claude/.credentials.json`, HAQIQIY uy
// papkasida — bu loyiha papkasi bilan BIR XIL BO'LMASLIGI MUMKIN. Masalan
// `claudeweb` foydalanuvchisining OS darajasidagi uy papkasi ataylab shu
// loyihaning o'ziga teng qilib sozlangan, lekin ROOT sifatida ishlaydigan
// nusxada (masalan `rootweb`) haqiqiy uy papkasi odatdagi `/root`, loyiha
// esa `/root/vps/rootweb` kabi butunlay boshqa joyda bo'lishi mumkin.
// Shuning uchun `__dirname`ga nisbatan EMAS, `os.homedir()`ga nisbatan
// hisoblanadi — shunda ikkala holatda ham `claude` CLI o'zi yozadigan
// faylning AYNAN O'ZI ishlatiladi.
//
// Ikki hisobni "bir vaqtda ulangan" qilib ko'rsatish uchun har bir
// muvaffaqiyatli loginning credentials nusxasi alohida saqlanadi
// (`server/data/accounts/A.json` / `B.json`), almashtirishda esa kerakli
// nusxa joriy faylga QAYTA YOZILADI.
//
// ⚠️ Avto-almashtirish YO'Q — faqat foydalanuvchi qo'lda tanlagani
// ishlatiladi (accounts.html'dagi "Shu hisobga o'tish" tugmasi).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { writeJsonAtomic, readJson } = require('./atomicFile');

const CREDENTIALS_PATH = path.join(os.homedir(), '.claude', '.credentials.json');
const ACCOUNTS_DIR = path.join(__dirname, 'data', 'accounts');
const ACTIVE_FILE = path.join(__dirname, 'data', 'account.json');
const SLOTS = ['A', 'B'];

function slotFile(slot) {
  return path.join(ACCOUNTS_DIR, `${slot}.json`);
}

function getActive() {
  const cfg = readJson(ACTIVE_FILE, {});
  return SLOTS.includes(cfg.active) ? cfg.active : 'A';
}

function setActiveFlag(slot) {
  writeJsonAtomic(ACTIVE_FILE, { active: slot });
}

function getSlotInfo(slot) {
  const data = readJson(slotFile(slot), null);
  if (!data) return { connected: false };
  return {
    connected: true,
    email: data.email || '',
    subscriptionType: data.subscriptionType || '',
    orgName: data.orgName || '',
    savedAt: data.savedAt || null,
  };
}

function listAccounts() {
  const active = getActive();
  const slots = {};
  for (const s of SLOTS) slots[s] = getSlotInfo(s);
  return { active, slots };
}

// `claude auth status --json` — email/obuna turini shu orqali olamiz,
// credentials faylining o'zida email yo'q (faqat token).
function readAuthStatus(claudeBin) {
  return new Promise((resolve) => {
    execFile(claudeBin, ['auth', 'status', '--json'], { cwd: path.join(__dirname, '..') }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

// Login muvaffaqiyatli tugagach (`authManager.js`dan) chaqiriladi: hozirgina
// yozilgan jonli credentials faylini shu slotga nusxalaydi, email/obuna
// ma'lumotini saqlaydi va shu slotni faol qiladi (chunki jonli fayl hozir
// aynan shu hisobga tegishli).
async function snapshotAfterLogin(slot, claudeBin) {
  if (!SLOTS.includes(slot)) throw new Error("Slot 'A' yoki 'B' bo'lishi kerak");
  let credentials;
  try {
    credentials = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`Login tugadi, lekin credentials fayli o'qilmadi: ${err.message}`);
  }
  const status = await readAuthStatus(claudeBin);
  const record = {
    credentials,
    email: (status && status.email) || '',
    subscriptionType: (status && status.subscriptionType) || '',
    orgName: (status && status.orgName) || '',
    savedAt: Date.now(),
  };
  fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });
  writeJsonAtomic(slotFile(slot), record);
  setActiveFlag(slot);
  return { email: record.email, subscriptionType: record.subscriptionType, orgName: record.orgName };
}

// Hisob almashtirish: shu slotning avval saqlangan credentials nusxasini
// joriy (jonli) faylga qaytaradi. Ochiq Claude sessiyalarini qayta
// ishga tushirish BU MODUL ISHI EMAS — chaqiruvchi (`index.js`)
// `sessionManager.evictAllSessions()`ni alohida chaqiradi, aks holda eski
// hisob bilan ishga tushgan subprocesslar yangi tokenni ko'rmaydi.
function switchTo(slot) {
  if (!SLOTS.includes(slot)) throw new Error("Slot 'A' yoki 'B' bo'lishi kerak");
  const data = readJson(slotFile(slot), null);
  if (!data) throw new Error(`Hisob ${slot} hali ulanmagan — avval ulang`);
  fs.mkdirSync(path.dirname(CREDENTIALS_PATH), { recursive: true });
  writeJsonAtomic(CREDENTIALS_PATH, data.credentials);
  setActiveFlag(slot);
  return { email: data.email, subscriptionType: data.subscriptionType, orgName: data.orgName };
}

module.exports = { listAccounts, snapshotAfterLogin, switchTo, getActive, CREDENTIALS_PATH };
