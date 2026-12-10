// Claude hisoblari A/B — HAQIQIY almashtirish.
//
// `claude auth login` bir vaqtda faqat BITTA hisobga ulanadi (joriy
// credentials fayliga yozadi: `<config>/.credentials.json`, bunda `<config>` —
// `CLAUDE_CONFIG_DIR` yoki HAQIQIY uy papkasidagi `~/.claude`). Bu loyiha
// papkasi bilan BIR XIL BO'LMASLIGI MUMKIN: masalan root sifatida
// ishlaydigan nusxada (`rootweb`) uy papkasi `/root`, loyiha esa
// `/root/vps/rootweb`. Shuning uchun `__dirname`ga nisbatan EMAS — CLI o'zi
// yozadigan faylning AYNAN O'ZI ishlatiladi (CLI ham `CLAUDE_CONFIG_DIR`ni
// hurmat qiladi — VPS'da `claude auth status` bilan tekshirilgan).
//
// Ikki hisobni "bir vaqtda ulangan" qilib ko'rsatish uchun har bir
// muvaffaqiyatli loginning credentials nusxasi alohida saqlanadi
// (`server/data/accounts/A.json` / `B.json`), almashtirishda esa kerakli
// nusxa joriy faylga QAYTA YOZILADI.
//
// ⚠️ TOKEN ESKIRISHI (2026-12-10 tuzatildi): faol hisob ishlayotganda CLI
// OAuth tokenni o'zi yangilab jonli faylga yozadi — refresh token almashadi,
// eskisi BEKOR bo'ladi. Avval slot fayli faqat login paytida saqlanardi,
// `switchTo()` esa jonli faylni boshqa slot bilan ustidan yozardi: faol
// hisobning yangilangan tokeni yo'qolar, keyin unga qaytilganda eskirgan
// token tiklanardi ("qayta ulash" kerak bo'lib qolardi). Endi
// `syncActiveSlot()` jonli faylni faol slotga qaytarib saqlaydi: almashtirishdan
// OLDIN, accounts sahifasi ochilganda va har 10 daqiqada.
//
// Xavfsizlik: credentials (token) hech qachon klientga qaytarilmaydi va
// logga yozilmaydi — tashqariga faqat email/obuna turi chiqadi. Fayllar
// 600, papka 700 ruxsat bilan yoziladi.
//
// ⚠️ Avto-almashtirish YO'Q — faqat foydalanuvchi qo'lda tanlagani
// ishlatiladi (accounts.html'dagi "Shu hisobga o'tish" tugmasi).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { readJson } = require('./atomicFile');
const { resolveClaudeBin } = require('./claudeBin');

const SLOTS = ['A', 'B'];
const SYNC_INTERVAL_MS = 10 * 60 * 1000;

function defaultCredentialsPath() {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(configDir, '.credentials.json');
}

// Haqiqiy (ishlatsa bo'ladigan) credentials'mi? CLI tokenni yangilay olmasa
// faylni BO'SH tokenlar bilan qayta yozadi (VPS'da kuzatilgan) — bunday
// faylni slotga saqlash eski (balki hali ishlaydigan) nusxani buzardi.
function isValidCredentials(c) {
  const o = c && c.claudeAiOauth;
  return !!(o && typeof o.accessToken === 'string' && o.accessToken
    && typeof o.refreshToken === 'string' && o.refreshToken);
}

// Atomik yozuv (tmp + rename), boshidanoq 600 ruxsat bilan — vaqtinchalik
// fayl ham boshqalarga o'qiladigan bo'lmasin.
function writeSecretAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp`;
  try { fs.unlinkSync(tmp); } catch { /* yo'q edi */ }
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, filePath);
  fs.chmodSync(filePath, 0o600);
}

// `claude auth status --json` — email/obuna turini shu orqali olamiz,
// credentials faylining o'zida email yo'q (faqat token).
function readAuthStatus(claudeBin) {
  return new Promise((resolve) => {
    execFile(claudeBin || resolveClaudeBin(), ['auth', 'status', '--json'], { cwd: os.tmpdir(), timeout: 20000 }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
    });
  });
}

const sameEmail = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

function createAccounts(opts = {}) {
  const credentialsPath = opts.credentialsPath || defaultCredentialsPath();
  const dataDir = opts.dataDir || path.join(__dirname, 'data');
  const accountsDir = path.join(dataDir, 'accounts');
  const activeFile = path.join(dataDir, 'account.json');
  const readStatus = opts.readStatus || (() => readAuthStatus(opts.claudeBin));
  // Ogohlantirishlar out-logga (error log emas) — token HECH QACHON yozilmaydi.
  const log = opts.log || ((msg) => console.log(`[accounts] ${msg}`));

  const slotFile = (slot) => path.join(accountsDir, `${slot}.json`);

  // Barcha credentials o'zgartirishlari bitta navbatda: almashtirish, fon
  // sinxronlash, nofaol hisob limitini tekshirish (u ham tokenni yangilab
  // slotga qaytarishi mumkin) bir-birining ustidan yozmasin.
  let chain = Promise.resolve();
  function withLock(fn) {
    const run = chain.then(() => fn());
    chain = run.catch(() => {});
    return run;
  }

  // Uzoq davom etadigan credentials ishlatuvchi ishlar (limitni tekshirish —
  // CLI shu payt tokenni yangilashi mumkin). Ular bir-biri bilan PARALLEL
  // ishlaydi, lekin almashtirish (`switchTo`) ularning tugashini kutadi va
  // almashtirish ketayotganda yangilari boshlanmaydi: aks holda tekshiruv
  // eski hisob tokenini jonli faylga yozib, yangisini buzib qo'yishi mumkin.
  const holds = new Set();
  let switching = false;
  const now = opts.now || Date.now;
  // Oxirgi almashtirish vaqti (xotirada): shundan keyingi qisqa oynada faol
  // hisob uchun limit so'rovi qilinmaydi (`accountUsage.js`) — sessiyalar
  // ishga tushib, kerak bo'lsa tokenni O'ZLARI yangilab olsin.
  let lastSwitchAt = 0;
  // Jonli fayl bo'sh tokenga aylanganini bir marta (o'tish paytida) logga
  // yozish uchun — har 10 daqiqada bir xil ogohlantirish to'planmasin.
  let liveInvalid = false;
  async function hold(fn) {
    while (switching) await chain;
    const p = Promise.resolve().then(fn);
    holds.add(p);
    try {
      return await p;
    } finally {
      holds.delete(p);
    }
  }

  // Avval slot fayllari 644 bilan yozilardi (`writeJsonAtomic`) — tokenni
  // serverdagi istalgan foydalanuvchi o'qiy olardi.
  function hardenPermissions() {
    try { fs.chmodSync(accountsDir, 0o700); } catch { /* hali yo'q */ }
    for (const s of SLOTS) {
      try { fs.chmodSync(slotFile(s), 0o600); } catch { /* ulanmagan */ }
    }
  }

  function getActive() {
    const cfg = readJson(activeFile, {});
    return SLOTS.includes(cfg.active) ? cfg.active : 'A';
  }

  function setActiveFlag(slot) {
    writeSecretAtomic(activeFile, { active: slot });
  }

  function readSlot(slot) {
    return readJson(slotFile(slot), null);
  }

  function writeSlot(slot, record) {
    writeSecretAtomic(slotFile(slot), record);
  }

  function getSlotInfo(slot) {
    const data = readSlot(slot);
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
    return { active, slots, live: liveStatus() };
  }

  // Jonli credentials holati (tokensiz): 'ok' | 'invalid' (bo'sh token) | 'missing'.
  function liveStatus() {
    const live = readLive();
    if (!live) return 'missing';
    return isValidCredentials(live) ? 'ok' : 'invalid';
  }

  function readLive() {
    try {
      return JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
    } catch {
      return null;
    }
  }

  // Jonli credentials faylini FAOL slotga qaytarib saqlaydi. Yozadi faqat:
  //  - jonli fayl haqiqiy (bo'sh token emas) va slotdagidan farq qilsa;
  //  - jonli fayl haqiqatan shu slot hisobiniki bo'lsa (`claude auth status`
  //    email'i slot email'iga mos) — mos kelmasa (masalan kimdir terminalda
  //    boshqa hisob bilan `claude auth login` qilgan) yozilmaydi, ogohlantirish.
  // Natija: { synced: boolean, reason }.
  async function syncActiveSlotUnlocked() {
    const active = getActive();
    const slot = readSlot(active);
    if (!slot) return { synced: false, reason: 'slot-empty' };
    const live = readLive();
    if (!live) return { synced: false, reason: 'no-live' };
    // ⚠️ Jonli fayl bo'sh tokenga aylangan (odatda: refresh poygasida
    // yutqazgan CLI jarayoni faylni bo'shatadi). Slotdagi oxirgi nusxani
    // jonli faylga QAYTARILMAYDI — uning refresh tokeni o'sha poygada
    // allaqachon ishlatib bo'lingan bo'lishi mumkin. Faqat ogohlantiramiz:
    // accounts sahifasi `live: 'invalid'`ni ko'rsatadi.
    if (!isValidCredentials(live)) {
      if (!liveInvalid) {
        log(`DIQQAT: jonli credentials bo'sh tokenga aylandi (faol slot ${active}) — avtomatik tiklanmaydi, ${active} slotiga yozilmadi; accounts sahifasida hisobni qayta ulang`);
      }
      liveInvalid = true;
      return { synced: false, reason: 'invalid-live' };
    }
    liveInvalid = false;
    if (JSON.stringify(live) === JSON.stringify(slot.credentials)) return { synced: false, reason: 'unchanged' };
    const status = await readStatus();
    if (!status || !status.loggedIn || !status.email) {
      log(`ogohlantirish: jonli hisob aniqlanmadi (auth status) — ${active} slotiga yozilmadi`);
      return { synced: false, reason: 'status-unknown' };
    }
    if (!sameEmail(status.email, slot.email)) {
      log(`ogohlantirish: jonli fayl boshqa hisobniki (faol slot ${active}) — yozilmadi`);
      return { synced: false, reason: 'email-mismatch' };
    }
    // `auth status` paytida CLI faylni yana yangilagan bo'lishi mumkin — eng
    // so'nggisini olamiz.
    const latest = readLive();
    const creds = isValidCredentials(latest) ? latest : live;
    writeSlot(active, { ...slot, credentials: creds, syncedAt: Date.now() });
    log(`${active} sloti jonli credentials bilan yangilandi`);
    return { synced: true, reason: 'updated' };
  }

  function syncActiveSlot() {
    return withLock(syncActiveSlotUnlocked);
  }

  // Login muvaffaqiyatli tugagach (`authManager.js`dan) chaqiriladi: hozirgina
  // yozilgan jonli credentials faylini shu slotga nusxalaydi, email/obuna
  // ma'lumotini saqlaydi va shu slotni faol qiladi (chunki jonli fayl hozir
  // aynan shu hisobga tegishli).
  function snapshotAfterLogin(slot) {
    if (!SLOTS.includes(slot)) return Promise.reject(new Error("Slot 'A' yoki 'B' bo'lishi kerak"));
    return withLock(async () => {
      let credentials;
      try {
        credentials = JSON.parse(fs.readFileSync(credentialsPath, 'utf8'));
      } catch (err) {
        throw new Error(`Login tugadi, lekin credentials fayli o'qilmadi: ${err.message}`);
      }
      // CLI ba'zan faylni bo'sh tokenlar bilan qayta yozadi (masalan,
      // refresh muvaffaqiyatsiz bo'lganda). Bunday faylni slotga saqlash
      // ishlaydigan nusxani o'chirib yuboradi — shuning uchun rad etamiz.
      if (!isValidCredentials(credentials)) {
        throw new Error("Login tugadi, lekin token bo'sh — qayta urinib ko'ring");
      }
      const status = await readStatus();
      const record = {
        credentials,
        email: (status && status.email) || '',
        subscriptionType: (status && status.subscriptionType) || '',
        orgName: (status && status.orgName) || '',
        savedAt: Date.now(),
      };
      writeSlot(slot, record);
      setActiveFlag(slot);
      return { email: record.email, subscriptionType: record.subscriptionType, orgName: record.orgName };
    });
  }

  // Hisob almashtirish: AVVAL faol hisobning jonli (balki CLI yangilagan)
  // tokenini o'z slotiga saqlaydi, keyin tanlangan slot nusxasini jonli
  // faylga yozadi. Ochiq Claude sessiyalarini qayta ishga tushirish BU MODUL
  // ISHI EMAS — chaqiruvchi (`index.js`) `sessionManager.evictAllSessions()`ni
  // alohida chaqiradi.
  function switchTo(slot) {
    if (!SLOTS.includes(slot)) return Promise.reject(new Error("Slot 'A' yoki 'B' bo'lishi kerak"));
    return withLock(async () => {
      const data = readSlot(slot);
      if (!data) throw new Error(`Hisob ${slot} hali ulanmagan — avval ulang`);
      switching = true;
      try {
        while (holds.size) await Promise.allSettled([...holds]);
        await syncActiveSlotUnlocked();
        // Kutish paytida tekshiruv shu slot tokenini yangilagan bo'lishi mumkin.
        const fresh = readSlot(slot) || data;
        writeSecretAtomic(credentialsPath, fresh.credentials);
        setActiveFlag(slot);
        lastSwitchAt = now();
        liveInvalid = false;
        return { email: fresh.email, subscriptionType: fresh.subscriptionType, orgName: fresh.orgName };
      } finally {
        switching = false;
      }
    });
  }

  let syncTimer = null;
  function startSyncTimer(intervalMs = SYNC_INTERVAL_MS) {
    if (syncTimer) return;
    syncTimer = setInterval(() => {
      syncActiveSlot().catch((err) => log(`fon sinxronlash xatosi: ${err.message}`));
    }, intervalMs);
    if (syncTimer.unref) syncTimer.unref();
  }

  // Ruxsatlarni tuzatish modul yuklanganda EMAS, server ishga tushganda
  // (`index.js`) bajariladi: testlar `require('./accounts')` qilganda
  // haqiqiy server/data/accounts'ga umuman tegilmasin (QAT'IY QOIDA).

  return {
    hardenPermissions,
    SLOTS,
    CREDENTIALS_PATH: credentialsPath,
    listAccounts,
    liveStatus,
    getLastSwitchAt: () => lastSwitchAt,
    getActive,
    readSlot,
    writeSlot,
    snapshotAfterLogin,
    switchTo,
    syncActiveSlot,
    syncActiveSlotUnlocked,
    startSyncTimer,
    withLock,
    hold,
    readLive,
  };
}

const defaultInstance = createAccounts();

module.exports = { ...defaultInstance, createAccounts, isValidCredentials, writeSecretAtomic };
