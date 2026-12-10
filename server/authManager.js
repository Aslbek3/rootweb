// Claude hisobini ("claude auth login") saytning o'zidan ulash imkonini beradi —
// SSH/terminal shart emas. `script` buyrug'i orqali haqiqiy pty (terminal)
// simulyatsiya qilinadi, chunki `claude auth login` kod kiritishni faqat
// haqiqiy terminalda qabul qiladi (oddiy pipe orqali ishlamaydi).

const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');

// Chiqish cheksiz o'smasin (osilib qolgan jarayon xotirani yeb qo'ymasin).
const MAX_OUTPUT_CHARS = 64 * 1024;
// Login jarayoni shuncha vaqtda tugamasa majburan to'xtatiladi. Avval timeout
// yo'q edi va `if (state && !state.done) return getState()` sharti tufayli
// osilgan jarayon butun funksiyani server restartigacha bloklab qo'yardi.
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

function stripAnsi(s) {
  return s
    .replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

// Bog'liqliklar testlarda soxtasi bilan almashtiriladi; standart nusxa
// ularni faqat birinchi chaqiruvda yuklaydi (sessionManager SDK'ni tortadi).
function createAuthManager(deps = {}) {
  const accounts = deps.accounts || require('./accounts');
  const sessionManager = deps.sessionManager || require('./sessionManager');
  const auditLog = deps.auditLog || require('./auditLog');
  const spawn = deps.spawn || childProcess.spawn;
  // Binar yo'li `claudeBin.js`da (accounts.js ham ishlatadi).
  const resolveClaudeBin = deps.resolveClaudeBin || require('./claudeBin').resolveClaudeBin;
  const loginTimeoutMs = deps.loginTimeoutMs || LOGIN_TIMEOUT_MS;

  let state = null;
  // Login boshlanishidan oldingi sinxronlash kutilayotgan paytda ikkinchi
  // so'rov ikkinchi `claude auth login`ni ochib yubormasin.
  let starting = null;

  function appendOutput(chunk) {
    state.output += chunk;
    if (state.output.length > MAX_OUTPUT_CHARS) {
      state.output = state.output.slice(-MAX_OUTPUT_CHARS);
    }
  }

  // ⚠️ Idempotentlik qo'riqchisi: `proc.on('exit', ...)` endi `accounts`ga
  // yozish uchun ASYNC (pastga qarang), ya'ni `finish()` chaqirilishi bilan
  // pastdagi timeout o'rtasida haqiqiy poyga (race) oynasi bor — timeout
  // `state.done`ni eski (hali `false`) holatda ko'rib, allaqachon tugagan
  // jarayonni yana `finish(false)` bilan ustidan yozib qo'yishi mumkin edi.
  function finish(success) {
    if (state.done) return;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    state.done = true;
    state.success = success;
  }

  // `slot` — 'A' yoki 'B': qaysi hisob nusxasiga ulanayotgani
  // (`accounts.js`dagi ikki alohida saqlash joyi).
  //
  // ⚠️ `claude auth login` jonli credentials faylini YANGI hisob bilan ustidan
  // yozadi. Agar CLI faol hisob tokenini yangilagan bo'lsa-yu, u hali slotga
  // sinxronlanmagan bo'lsa, o'sha yangi token yo'qoladi (eski refresh token
  // esa bekor) — `switchTo()`dagi bilan aynan bir xil xato. Shuning uchun
  // login AVVAL `syncActiveSlot()`ni kutadi; sinxronlash xato bersa login
  // boshlanmaydi (token yo'qotgandan ko'ra rad etgan yaxshi).
  async function start(slot) {
    if (slot !== 'A' && slot !== 'B') throw new Error("Slot 'A' yoki 'B' bo'lishi kerak");
    if (state && !state.done) return getState();
    if (starting) return starting;
    starting = (async () => {
      try {
        await accounts.syncActiveSlot();
      } catch (err) {
        throw new Error(`Faol hisob tokenini saqlab bo'lmadi — login boshlanmadi (${err.message})`);
      }
      if (state && !state.done) return getState();
      return spawnLogin(slot);
    })();
    try {
      return await starting;
    } finally {
      starting = null;
    }
  }

  function spawnLogin(slot) {
    state = { proc: null, output: '', done: false, success: false, timer: null, slot, accountInfo: null };

    // ⚠️ `script -qec ...` ba'zan (masalan jarayon kutilmaganda
    // to'xtatilganda/signal bilan uzilganda) `claude auth login` HAQIQATAN
    // muvaffaqiyatli tugamagan bo'lsa ham kod 0 bilan chiqadi — buni amalda
    // sinab aniqlandi. Shunchaki `code === 0`ga ishonib credentials faylini
    // "yangi login" deb slotga saqlash XATO: eski (hali O'ZGARMAGAN) fayl
    // boshqa slotga nusxalanib, haqiqatda ulanmagan hisobni "ulangan" deb
    // ko'rsatib qo'yardi. Shuning uchun credentials faylining O'ZGARGANINI
    // (mtime) ham tasdiqlaymiz — faqat fayl chindan qayta yozilgan bo'lsa
    // "muvaffaqiyatli" deb hisoblanadi.
    let credsMtimeBefore = null;
    try { credsMtimeBefore = fs.statSync(accounts.CREDENTIALS_PATH).mtimeMs; } catch { /* hali mavjud emas — mayli */ }

    const proc = spawn('script', ['-qec', `${resolveClaudeBin()} auth login --claudeai`, '/dev/null'], {
      cwd: path.join(__dirname, '..'),
      env: process.env,
    });
    state.proc = proc;

    proc.stdout.on('data', (d) => appendOutput(d.toString('utf8')));
    proc.stderr.on('data', (d) => appendOutput(d.toString('utf8')));
    // Login muvaffaqiyatli tugasa (`code === 0` VA credentials fayli
    // haqiqatan yangilangan bo'lsa), hozirgina yozilgan faylni shu slotga
    // nusxalab, email/obuna ma'lumotini saqlaymiz — shundan keyingina
    // "tugadi" deb belgilanadi, aks holda frontend "muvaffaqiyatli" deb
    // ko'rsatib, lekin hisob hali `accounts.js`da saqlanmagan oraliq holatga
    // tushib qolardi.
    proc.on('exit', async (code) => {
      let credsChanged = false;
      try {
        const mtimeNow = fs.statSync(accounts.CREDENTIALS_PATH).mtimeMs;
        credsChanged = credsMtimeBefore === null || mtimeNow > credsMtimeBefore;
      } catch { /* fayl o'qilmadi — o'zgarmagan deb hisoblanadi */ }
      if (code !== 0 || !credsChanged) {
        if (code === 0 && !credsChanged) appendOutput("\n[jarayon kutilmaganda to'xtadi — hisob yangilanmadi]");
        finish(false);
        return;
      }
      try {
        state.accountInfo = await accounts.snapshotAfterLogin(state.slot, resolveClaudeBin());
        // Jonli credentials fayli endi yangilangan, lekin allaqachon ochiq
        // Claude sessiyalari (agar bo'lsa) hali eski tokenni xotirada ushlab
        // turibdi — ular yangi hisobni o'zlari ko'rmaydi (xuddi
        // /api/accounts/switch'dagi kabi muammo). Ilgari bu eviction FAQAT
        // "switch" marshrutida bor edi — "uzilib qolgan" hisobni O'SHA
        // SLOTGA qayta ulashda (eng ko'p uchraydigan holat: "Boshlash"
        // bosib qayta login qilish) chaqirilmagan, shuning uchun "limit"
        // va boshqa hisob-bog'liq ma'lumotlar yangilanmay, serverni qo'lda
        // restart qilish kerak bo'lardi. Endi har qanday muvaffaqiyatli
        // login (yangi ulanish YOKI qayta ulanish, slot bir xil bo'lsa ham)
        // darhol barcha sessiyalarni yopadi — keyingi getOrCreateSession()
        // yangi tokenni ishlatadi, restart shart emas.
        const evictResult = sessionManager.evictAllSessions('reauth');
        auditLog.log('account_reauthenticated', { slot: state.slot, email: state.accountInfo?.email, ...evictResult });
        finish(true);
      } catch (err) {
        appendOutput(`\n[hisobni saqlashda xato: ${err.message}]`);
        finish(false);
      }
    });
    proc.on('error', (err) => {
      appendOutput(`\n[xatolik: ${err.message}]`);
      finish(false);
    });

    state.timer = setTimeout(() => {
      if (state.done) return;
      appendOutput('\n[vaqt tugadi — jarayon to\'xtatildi]');
      try { proc.kill('SIGKILL'); } catch { /* allaqachon o'lgan bo'lishi mumkin */ }
      finish(false);
    }, loginTimeoutMs);
    if (state.timer.unref) state.timer.unref();

    return getState();
  }

  function submitCode(code) {
    if (!state || !state.proc || state.done) {
      throw new Error("Login jarayoni ishlamayapti — avval 'Boshlash' tugmasini bosing");
    }
    // Faqat bitta qator yuboriladi: kod ichidagi yangi qator belgilari
    // olib tashlanadi, aks holda pty'ga qo'shimcha "Enter"lar tushib,
    // CLI'ning keyingi savollariga tasodifiy javob berilib qolishi mumkin.
    state.proc.stdin.write(`${String(code).replace(/[\r\n]+/g, '')}\r`);
  }

  function getState() {
    if (!state) return { running: false, output: '', done: false, success: false, slot: null, accountInfo: null };
    return {
      running: !state.done,
      output: stripAnsi(state.output),
      done: state.done,
      success: state.success,
      slot: state.slot,
      accountInfo: state.accountInfo,
    };
  }

  return { start, submitCode, getState };
}

let defaultInstance = null;
const def = () => (defaultInstance || (defaultInstance = createAuthManager()));

module.exports = {
  start: (slot) => def().start(slot),
  submitCode: (code) => def().submitCode(code),
  getState: () => def().getState(),
  createAuthManager,
};
