const crypto = require('crypto');
const path = require('path');
const { query } = require('@anthropic-ai/claude-agent-sdk');
const auditLog = require('./auditLog');
const { isAutoApprovable, isDangerousBash } = require('./bashPolicy');
const { writeJsonAtomic, readJson } = require('./atomicFile');
const config = require('./config');

// "avto" rejimda Bash qanday tekshirilsin — root va sandbox instansiyasi uchun
// TURLICHA, chunki ta'sir doirasi boshqa:
//   root (rootweb)      — izolyatsiyasiz, butun VPS'ga yetadi: allowlist VA
//                         denylist ikkalasi ham rozi bo'lsin (`isAutoApprovable`).
//   sandbox (claudeuz)  — OS/ACL ta'sirni o'z uy papkasiga qamab qo'ygan, shuning
//                         uchun faqat denylist (`!isDangerousBash`): oddiy buyruq
//                         so'ralmaydi, xavfli naqshlar (sudo, rm -rf, pipe-to-shell
//                         va h.k.) hamon bloklanadi.
// root'da xatti-harakat o'zgarmagan.
function isBashAutoApprovable(command) {
  return config.IS_ROOT ? isAutoApprovable(command) : !isDangerousBash(command);
}
const telegramTool = require('./telegramTool');
const { buildCommandList } = require('./slashCommands');
const { createPendingEvict } = require('./pendingEvict');

// Tool calls that are read-only / low-risk are auto-approved so a phone
// session isn't interrupted by a permission prompt on every file read.
// Everything else (Write, Edit, Bash, WebFetch, ...) always asks first.
const SAFE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'TodoWrite']);

// Auto-approved on top of SAFE_TOOLS only while permissionMode === 'acceptEdits'
// ("avto" rejim) — file-edit tools, plus Bash commands that pass the
// allowlist+denylist policy in `bashPolicy.js`. Anything else still asks.
const EDIT_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit']);

// VPS'ning tashqi tarmog'i vaqti-vaqti bilan uziladi (`vps_net_check` logida
// tasdiqlangan — "Connection reset by peer"/timeout, barcha botlarda
// baravar). Aynan shu payt Anthropic bilan ulanish uzilsa, `for await (const
// message of q)` hech qanday xato tashlamasdan abadiy kutib qolishi mumkin —
// `busy` holati abadiy `true`da qotib qoladi va telefon ekranida "generating"
// hech qachon tugamaydi (qayta ulanish ham yordam bermaydi, chunki server
// HAQIQATAN hali band). Bu soat har qanday SDK xabari kelganda (hatto
// oraliq tool_use/tool_result bo'lsa ham) qayta ishga tushiriladi — shuning
// uchun sekin lekin DAVOM etayotgan vazifalar (masalan uzoq bash buyrug'i)
// noto'g'ri to'xtatilmaydi, faqat chindan HECH NARSA kelmay qolgan hollar.
const BUSY_WATCHDOG_MS = Number(process.env.BUSY_WATCHDOG_MS) || 10 * 60 * 1000;
// `turnsInFlight` zaxirasi: SDK navbatdagi bir nechta xabarni BITTA navbatga
// birlashtirishi mumkin (VPS'da sinaldi: 3 ta tez xabar -> 2 ta `result`),
// u holda hisoblagich hech qachon 0 ga tushmasdi. `result`dan keyin shuncha
// vaqt SDK'dan hech qanday xabar kelmasa (navbat bo'sh, ruxsat/savol yo'q) —
// navbat tugagan deb hisoblanadi. Darhol 0 qilinmaydi: birinchi `result`
// paytida SDK qolgan xabarlarni ALLAQACHON olgan va birlashgan navbat hali
// ishlayotgan bo'ladi (sinovda yana ~2s) — u `system:status` bilan boshlanadi.
const RESULT_SETTLE_MS = Number(process.env.RESULT_SETTLE_MS) || 3000;
// Yopilishi kutilayotgan sessiya shuncha vaqt jim tursa va band bo'lmasa —
// hisoblagichdan qat'i nazar majburan yopiladi (oxirgi zaxira).
const PENDING_EVICT_MAX_QUIET_MS = Number(process.env.PENDING_EVICT_MAX_QUIET_MS) || 5 * 60 * 1000;
const PENDING_EVICT_SWEEP_MS = Number(process.env.PENDING_EVICT_SWEEP_MS) || 30 * 1000;

// Muloqot uslubi ko'rsatmasi — har bir sessiyaning tizim promptiga
// qo'shiladi (`systemPrompt.append`).
//
// Nega kerak: bu ilova telefondan, dasturchi bo'lmagan odam tomonidan
// ishlatiladi. Terminaldagi Claude Code ketma-ket tool chaqirib, orasida
// hech narsa yozmasligi mumkin — u yerda buyruq va chiqish baribir
// ko'rinib turadi. Bu yerda esa foydalanuvchi faqat tool kartochkalarini
// ko'radi va "nima bo'layapti, nimaga ruxsat berayapman?" degan holatga
// tushadi. Shuning uchun izohlab borish talab qilinadi.
const UI_STYLE_PROMPT = `Muloqot uslubi (bu ilova uchun majburiy):

- Foydalanuvchi bilan O'ZBEK TILIDA gaplash.
- Foydalanuvchi dasturchi EMAS va bu ilovani telefondan ishlatadi.
- Tool (Bash, Read, Edit va h.k.) ishlatishdan OLDIN bir-ikki jumlada nima
  qilmoqchi ekaningni va nega kerakligini yoz. Jim ishlama — foydalanuvchi
  ekranda faqat kartochkalarni ko'radi, buyruqning o'zini emas.
- Bash tool'ida "description" maydoni MAJBURIY va O'ZBEKCHA bo'lsin —
  qisqa, 3-6 so'z (masalan "Botlar ro'yxatini olaman", "Ping loglarini
  tahlil qilaman"). Foydalanuvchi ekranda AYNAN SHU matnni ko'radi,
  buyruqning o'zini emas. Description bo'lmasa u yerda tushunarsiz kod
  ko'rinadi — ayniqsa ko'p qatorli skript yoki python heredoc yozsang.
  Buyruq uzun bo'lgani sayin description muhimroq bo'ladi.
- Xavfli yoki qaytarib bo'lmaydigan amal (o'chirish, to'xtatish, qayta
  yozish) oldidan nima yo'qolishi mumkinligini ochiq ayt.
- Texnik atama ishlatsang, qavs ichida bir og'iz izohla.
- Ish tugagach qisqacha xulosa qil: nima qilindi va natija nima bo'ldi.
- Uzun ro'yxat va kod devorlarini tashlama — telefonda o'qish qiyin.`;

// Bot suhbati uchun qo'shimcha ko'rsatma.
//
// Muammo: har safar "sen VPS'dasan, T loyihani top" deb yozish kerak edi —
// Claude `find`/`ls`/`cat` bilan 5-10 buyruq sarflab loyihani qidirardi,
// asosiy ish esa hali boshlanmagan bo'lardi.
//
// Yechim: botlar panelidagi 💬 tugma sessiyani TO'G'RIDAN-TO'G'RI o'sha
// botning papkasida ochadi (papka PM2'ning o'zidan olinadi). Claude Code
// `CLAUDE.md`ni avtomatik o'qiydi, `OXIRGI-ISH.md` esa oxirgi amallarni
// aytadi — ya'ni suhbat birinchi xabardanoq kontekst bilan boshlanadi.
function botPrompt(botName) {
  return `Sen hozir "${botName}" boti ustida ishlayapsan. Ish papkasi — shu sessiyaning cwd'si.

- Loyihani QIDIRISH shart emas: allaqachon uning papkasidasan.
- Bu papkadan tashqariga chiqma. Boshqa bot yoki loyiha so'ralsa, foydalanuvchiga "botlar panelidan o'sha botni tanlang" deb ayt.
- Papkada CLAUDE.md bo'lsa — u loyihaning asosiy ma'lumoti. OXIRGI-ISH.md bo'lsa — oxirgi amallar tarixi. Ikkalasini ishning boshida hisobga ol.
- CLAUDE.md yo'q bo'lsa va foydalanuvchi so'rasa — loyihani o'rganib, qisqa CLAUDE.md yozib ber (nima qiladi, qanday ishga tushadi, muhim fayllar, ehtiyot bo'lish kerak bo'lgan joylar).

Ish tugagach OXIRGI-ISH.md ni yangila:
- Fayl yo'q bo'lsa yarat.
- Eng YUQORIGA yangi yozuv qo'sh: "## YYYY-MM-DD — qisqa sarlavha", keyin 3-6 qator: nima qilindi, qaysi fayl o'zgardi, natija, keyingi qadam (bo'lsa).
- Faylda 10 tadan ortiq yozuv to'plansa, eng eskilarini OXIRGI-ISH-ARXIV.md ga ko'chir — bu fayl har sessiyada o'qiladi, shuning uchun qisqa qolishi kerak.
- Hech narsa o'zgartirmagan bo'lsang (faqat ko'rdim/tekshirdim) — yozuv qo'shma.`;
}

// How many past events to keep for replay when a client (re)connects.
const MAX_HISTORY = 500;

// Tool natijasi uchun ikkita alohida chegara (`emitSplit`ga qara):
// jonli ulangan klient to'liqroq chiqishni oladi, diskdagi tarixga esa
// ancha qisqasi tushadi — aks holda bitta `pm2 logs`/`cat` natijasi
// `sessions_meta.json`ni megabaytlarga shishirib yuborardi.
const LIVE_OUTPUT_MAX = 16 * 1024;
const HISTORY_OUTPUT_MAX = 2 * 1024;

// SDK'ning `tool_result` bloki mazmuni yo oddiy satr, yo content-blok
// massivi bo'lishi mumkin — ikkalasini ham matnga keltiramiz.
function extractToolOutput(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (typeof b === 'string') return b;
        if (b && b.type === 'text') return b.text || '';
        if (b && b.type === 'image') return '[rasm]';
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function clampOutput(text, max) {
  if (!text) return { output: '', truncated: false };
  if (text.length <= max) return { output: text, truncated: false };
  // Oxiri ko'pincha muhimroq (xato xabari, oxirgi loglar), lekin boshi ham
  // kerak — shuning uchun ikkala uchini olamiz.
  const head = text.slice(0, Math.floor(max * 0.6));
  const tail = text.slice(-Math.floor(max * 0.4));
  return {
    output: `${head}\n\n… [${text.length - max} belgi tashlab ketildi] …\n\n${tail}`,
    truncated: true,
    fullLength: text.length,
  };
}

// One persistent Claude Agent SDK conversation per project, kept alive in
// memory for as long as the server process runs. A `pm2 restart` (deploy,
// crash, manual restart) still ends the in-memory `sessions` Map below — but
// each session's { sdkSessionId, history } is mirrored to disk (see
// sessionsMeta* below), so the NEXT getOrCreateSession() for that project:
// (1) pre-seeds `history` from the saved copy, so a reconnecting client sees
//     the old chat immediately, and
// (2) passes `resume: sdkSessionId` to query(), so Claude's own memory of
//     the conversation continues correctly for the next reply.
// These two are deliberately separate mechanisms, NOT one relying on the
// other: empirically verified (see /tmp/resume_test during development) that
// the Agent SDK's streaming-input `resume` does NOT replay the old transcript
// back through the message stream (unlike `claude --resume` in the
// interactive CLI) — it only restores the model's own context, silently. If
// we only had `resume` and no saved `history`, the UI would come back empty
// until the next new message. So `history` is OUR copy, not a derivative of
// the SDK's — it's exactly the same array the live session already builds up
// in RAM, just also written to disk.
const sessions = new Map(); // projectId -> session
// Biror sessiyaning `init` xabarida ko'rilgan skill nomlari (diskda ham —
// restartdan keyin ham). Yangi ochilgan sessiyada init birinchi xabargacha
// kelmaydi; shunda ham "/" menyusida skill/buyruq farqi to'g'ri ko'rinsin.
const KNOWN_SKILLS_FILE = path.join(__dirname, 'data', 'known_skills.json');
const knownSkills = new Set((() => {
  const v = readJson(KNOWN_SKILLS_FILE, []);
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
})());

function learnSkills(names) {
  const list = (Array.isArray(names) ? names : []).map((n) => String(n).replace(/^\/+/, '')).filter(Boolean);
  const next = new Set(list);
  if (next.size === knownSkills.size && list.every((n) => knownSkills.has(n))) return;
  knownSkills.clear();
  for (const n of next) knownSkills.add(n);
  try { writeJsonAtomic(KNOWN_SKILLS_FILE, [...knownSkills]); } catch { /* faqat qulaylik keshi */ }
  // init'i hali kelmagan boshqa sessiyalarning ro'yxati ham yangilansin.
  for (const s of sessions.values()) if (s.refreshCommands) s.refreshCommands();
}

// Per-project { sdkSessionId, cwd, permissionMode, history } snapshot,
// persisted to disk so a restart can both resume Claude's own context
// (sdkSessionId) and redraw the visible chat instantly (history) without
// waiting for a new message.
const SESSIONS_META_FILE = path.join(__dirname, 'data', 'sessions_meta.json');

let sessionsMeta = readJson(SESSIONS_META_FILE, {});

// ⚠️ Yozuv DEBOUNCE qilinadi. Avval `record()` har bir voqeada butun
// `sessionsMeta`ni (BARCHA loyihalarning to'liq tarixi bilan) serializatsiya
// qilib, sinxron diskka yozardi. Claude bitta javobda 20-50 ta voqea yuboradi
// (matn bloklari, tool_use, tool_result), ya'ni 30 loyiha × 500 voqea har bir
// blokda qaytadan yozilardi — bu event loop'ni bloklab, BOSHQA barcha WS
// sessiyalarini ham sekinlashtirardi.
//
// Endi yozuv 1 soniyaga yig'iladi. Ma'lumot yo'qolmasligi uchun `flush()`
// protsess tugashida (SIGINT/SIGTERM/exit) majburan chaqiriladi.
const PERSIST_DEBOUNCE_MS = 1000;
let persistTimer = null;

function flushSessionsMeta() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  writeJsonAtomic(SESSIONS_META_FILE, sessionsMeta);
}

function scheduleSave() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeJsonAtomic(SESSIONS_META_FILE, sessionsMeta);
  }, PERSIST_DEBOUNCE_MS);
  // Kutilayotgan yozuv protsessni tirik ushlab turmasin.
  if (persistTimer.unref) persistTimer.unref();
}

function persistSessionMeta(projectId, data) {
  sessionsMeta[projectId] = data;
  scheduleSave();
}

function clearSessionMeta(projectId) {
  if (!(projectId in sessionsMeta)) return;
  delete sessionsMeta[projectId];
  // O'chirish darhol yozilsin — "chatni tozalash"dan keyin darrov restart
  // bo'lsa, endigina tozalangan suhbat qayta tirilib qolmasligi kerak.
  flushSessionsMeta();
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { flushSessionsMeta(); process.exit(0); });
}
process.once('exit', flushSessionsMeta);

// Sessiya qaysi Claude hisobi (A/B) bilan ochilgani — hisob limitini shu
// hisobga tegishli jonli sessiyadan so'rash uchun (`accountUsage.js`).
// Almashtirishda band sessiyalar yopilmaydi va ESKI hisobda qoladi.
function currentAccountSlot() {
  try { return require('./accounts').getActive(); } catch { return null; }
}

function createSession(projectId, cwd, description, botName) {
  const accountSlot = currentAccountSlot();
  const savedMeta = sessionsMeta[projectId];
  const clients = new Set();
  // Pre-seed from disk (see SESSIONS_META_FILE note above) so a reconnecting
  // client's first snapshot() already has the pre-restart chat, before any
  // new SDK message has arrived.
  const history = (savedMeta && Array.isArray(savedMeta.history)) ? savedMeta.history.slice() : [];
  const pendingPermissions = new Map(); // id -> resolver fn
  const pendingQuestions = new Map(); // id -> resolver fn (AskUserQuestion answers)
  const messageQueue = [];
  let resolveNext = null;
  let busy = false;
  // Yuborilgan, lekin hali `result` kelmagan navbatlar soni. `busy` birinchi
  // natijada false bo'ladi, holbuki SDK keyingi (navbatdagi) xabarni allaqachon
  // olgan bo'lishi mumkin — "navbat tugadi"ni shu hisoblagich aniqlaydi.
  let turnsInFlight = 0;
  // SDK'dan kelgan har bir xabar (klientga yuborilmaydiganlari ham, masalan
  // `system:status`) — zaxira tekshiruvlari "jimlik"ni shu bilan o'lchaydi.
  let sdkSeq = 0;
  let lastSdkAt = Date.now();
  let settleTimer = null;
  let watchdogTimer = null;
  let watchdogFired = false;
  // Sessiya o'ldimi: SDK oqimi tugagan/xato bergan, watchdog ishlagan yoki
  // `close()` chaqirilgan. Avval bu belgi yo'q edi — `sessions` map'idan
  // o'chirilgan sessiyaga WS ulanishining `currentSession` o'zgaruvchisi
  // hali ishora qilib turardi va keyingi xabar o'lik navbatga tushib,
  // 10 daqiqalik watchdog'gacha "generating" holatida qotib qolardi.
  // Endi `chatHandler.js` xabar yuborishdan oldin `isDead()`ni tekshiradi.
  let dead = false;
  // `close()` orqali ATAYLAB yopildimi (reset/evict/watchdog) — oqim
  // tugaganda xato xabari chiqarish kerakmi yo'qmi shunga bog'liq.
  let closedByCall = false;
  // "oxirgi faollik: Ns oldin" ko'rsatkichi uchun — har bir voqeada yangilanadi.
  let lastEventAt = Date.now();
  // Hozir oqimda kelayotgan API xabarining id'si (`message_start`dan) —
  // `assistant_delta` va yakuniy `assistant` voqealarini bog'lash uchun.
  let streamMid = null;
  // "/" menyusi: init'dagi skills/slash_commands + supportedCommands()
  // tavsiflari (`slashCommands.js`). Tarixga yozilmaydi.
  let initCommands = null;
  let commandInfo = null;
  let commands = [];
  let cwdResolved = cwd;
  let sdkSessionId = (savedMeta && savedMeta.sdkSessionId) || null;
  // rootweb instansiyasi standart ravishda "avto" (acceptEdits) rejimda
  // boshlanadi — claudeweb'dan farqli, chunki bu tool root sifatida ishlaydi
  // va foydalanuvchi har safar qo'lda [avto] tugmasini bosishni xohlamaydi.
  //
  // ⚠️ MUHIM: avval bu qator shartsiz `'acceptEdits'` edi, holbuki
  // `persistSessionMeta()` `permissionMode`ni diskka YOZIB turardi — ya'ni
  // saqlangan qiymat hech qachon O'QILMASDI. Oqibati fail-open edi: xavfli
  // ish oldidan ataylab `[manual]` rejimiga o'tsangiz, keyingi `pm2 restart`
  // (yoki crash, yoki deploy) sessiyani jimgina yana "avto" rejimda
  // tiklardi va buni hech kim sezmasdi. Endi saqlangan rejim tiklanadi;
  // qiymat notanish bo'lsa eng XAVFSIZ rejimga ('default' — hammasi
  // so'raladi) tushamiz, eng qulayiga emas.
  // Standart rejim instansiyaga bog'liq (`config.js`): root'da "avto",
  // sandbox'da "manual" — u yerda mijozlarga xizmat qiladigan botlar kodi
  // turadi, har o'zgarish ko'z bilan tasdiqlansin.
  const ALLOWED_MODES = new Set(['default', 'plan', 'acceptEdits']);
  let permissionMode = config.DEFAULT_PERMISSION_MODE;
  if (savedMeta && typeof savedMeta.permissionMode === 'string') {
    permissionMode = ALLOWED_MODES.has(savedMeta.permissionMode) ? savedMeta.permissionMode : 'default';
  }
  function wake() {
    if (resolveNext) {
      const r = resolveNext;
      resolveNext = null;
      r();
    }
  }

  function disarmWatchdog() {
    if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
  }

  // Har safar chaqirilganda eskisini bekor qilib, yangi muddatdan sanashni
  // boshlaydi — ya'ni "oxirgi faollikdan buyon" o'tgan vaqtni o'lchaydi,
  // "navbat boshidan buyon" emas.
  function armWatchdog() {
    disarmWatchdog();
    watchdogTimer = setTimeout(() => {
      if (!busy) return;
      busy = false;
      watchdogFired = true;
      emit({
        type: 'error',
        message: `Claude ${Math.round(BUSY_WATCHDOG_MS / 60000)} daqiqadan beri javob bermayapti — tarmoq uzilishi bo'lishi mumkin. Jarayon to'xtatildi, qaytadan yozib ko'ring.`,
      });
      try { session.close(); } catch { /* allaqachon o'lgan bo'lishi mumkin */ }
      // `clearSessionMeta` CHAQIRILMAYDI — bu shunchaki vaqtinchalik tarmoq
      // uzilishi, suhbat tarixi buzilmagan. Faqat band bo'lib qolgan
      // sessiya xotiradan olib tashlanadi; saqlangan tarix+sdkSessionId
      // joyida qoladi, keyingi ulanish o'sha suhbatni xuddi shu joyidan
      // davom ettiradi (pastdagi catch blokidagi izohga ham qarang).
      if (sessions.get(projectId) === session) {
        sessions.delete(projectId);
      }
    }, BUSY_WATCHDOG_MS);
    if (watchdogTimer.unref) watchdogTimer.unref();
  }

  function broadcast(event) {
    lastEventAt = Date.now();
    const json = JSON.stringify(event);
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) ws.send(json);
    }
  }

  function record(event) {
    history.push(event);
    if (history.length > MAX_HISTORY) history.shift();
    persistSessionMeta(projectId, { sdkSessionId, cwd: cwdResolved, permissionMode, history });
  }

  function emit(event) {
    record(event);
    broadcast(event);
  }

  // Jonli ulangan klientlarga BOSHQA (kattaroq) nusxa, diskdagi tarixga esa
  // qisqartirilgan nusxa yuboradi. Faqat `tool_result` uchun kerak: xom
  // chiqish megabaytlarga yetishi mumkin va uni to'liq holda `history`ga
  // (demak `sessions_meta.json`ga) yozib qo'yish faylni shishirib yuborardi.
  function emitSplit(liveEvent, historyEvent) {
    record(historyEvent);
    broadcast(liveEvent);
  }

  // Lives for the lifetime of the session (never ended by a client
  // disconnecting) so a task Claude is running keeps going in the
  // background even while nobody is looking at it.
  //
  // Claude ishlayotgan paytda yuborilgan xabar shu navbatga tushadi va
  // joriy navbat tugagach ishlanadi — xuddi terminaldagi Claude Code kabi
  // ("steering"). Klient bunday xabarni "navbatda" deb belgilaydi.
  //
  // ⚠️ Bu yerdan "xabar uzatildi" signalini yuborish urinib ko'rilgan va
  // TASHLANGAN: SDK oqimdan xabarni deyarli darhol o'z buferiga oladi
  // (Claude uni qachon ishlashidan qat'i nazar), ya'ni bunday signal
  // "navbatda emas" degan noto'g'ri ma'lumot berardi. Navbat holatini
  // klient o'zi kuzatadi — `result` (navbat tugashi) chegarasi bo'yicha.
  //
  // ✓✓ ("Claude oldi") signali: xabar shu yerdan SDK'ga uzatilganda
  // `user_delivered` yuboriladi. Yuqoridagi ogohlantirish sababli bu
  // "Claude uni hozir o'qiyapti" degani EMAS — faqat "server navbatidan
  // chiqib, claude jarayoniga yetdi" degani. "navbatda" belgisi hamon
  // klientda `result` chegarasi bo'yicha boshqariladi, ✓✓ esa klientda
  // ikkalasi (delivered + navbatdan chiqqan) bo'lgandagina ko'rsatiladi.
  // O'lik sessiyada bu signal hech qachon kelmaydi — foydalanuvchi ✓ da
  // qotib qolganini ko'radi va farqni tushunadi.
  function markDelivered(id) {
    if (!id) return;
    for (let i = history.length - 1; i >= 0; i -= 1) {
      const e = history[i];
      if (e.type === 'user_message' && e.id === id) {
        e.delivered = true;
        persistSessionMeta(projectId, { sdkSessionId, cwd: cwdResolved, permissionMode, history });
        break;
      }
    }
    broadcast({ type: 'user_delivered', id });
  }

  async function* inputStream() {
    while (true) {
      if (messageQueue.length > 0) {
        const item = messageQueue.shift();
        markDelivered(item.id);
        yield item.sdkMessage;
      } else {
        await new Promise((resolve) => { resolveNext = resolve; });
      }
    }
  }

  const q = query({
    prompt: inputStream(),
    options: {
      cwd,
      // Javob matnini bo'laklab (token-token) olish — `stream_event`
      // (`SDKPartialAssistantMessage`, sdk.d.ts). Usiz ekranda Claude javobni
      // to'liq yozib bo'lmaguncha faqat "generating" turardi. Bo'laklar
      // `handleSdkMessage`da `assistant_delta` sifatida broadcast qilinadi.
      includePartialMessages: true,
      // SDK ataylab 'default'da qoldiriladi (faqat 'plan' istisno): shunda
      // HAR BIR tool bizning `canUseTool`imizdan o'tadi va siyosat bitta
      // joyda — `bashPolicy.js`da — hal qilinadi. Agar bu yerga 'acceptEdits'
      // uzatilsa, SDK ba'zi toollarni biz ko'rmasdan o'zi tasdiqlab yuborardi,
      // ya'ni ikkita haqiqat manbai paydo bo'lardi.
      permissionMode: permissionMode === 'plan' ? 'plan' : 'default',
      // Tizim promptiga qo'shimcha. `preset: 'claude_code'` standart
      // xatti-harakatni (fayl-tizim xabardorligi, tool ishlatish uslubi va
      // h.k.) saqlab qoladi — faqat ustiga qo'shiladi, almashtirmaydi.
      //
      // Ikki qism bor:
      //  1) MULOQOT USLUBI — har doim qo'shiladi. Bu ilova telefondan,
      //     dasturchi bo'lmagan odam tomonidan ishlatiladi. Terminaldagi
      //     Claude Code jim ishlashi mumkin, bu yerda esa foydalanuvchi
      //     faqat tool kartochkalarini ko'rib "nima bo'layapti?" degan
      //     holatga tushadi. Shuning uchun izohlab borish TALAB qilinadi.
      //  2) LOYIHA KONTEKSTI — "loyihalar" panelidagi `description`.
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: [
          UI_STYLE_PROMPT,
          // Bot suhbati bo'lsa — qaysi bot, papkadan chiqmaslik va
          // OXIRGI-ISH.md ni yangilash ko'rsatmasi.
          ...(botName ? [botPrompt(botName)] : []),
          ...(description && description.trim() ? [`Loyiha haqida kontekst:\n${description.trim()}`] : []),
        ].join('\n\n'),
      },
      // Reattach to the same Claude session across a server restart (see
      // sessionsMeta above). Absent on a project's very first-ever session,
      // and self-healing (cleared below) if the saved id ever fails to
      // resume — so a bad/expired pointer can't wedge the project forever.
      ...(savedMeta && savedMeta.sdkSessionId ? { resume: savedMeta.sdkSessionId } : {}),
      // "telegramga yubor" chatda aytilganda Claude shu toolni chaqiradi —
      // fayl yo'li shu sessiyaning `cwd`siga nisbatan hal qilinadi
      // (`telegramTool.js`). Boshqa har qanday tool kabi pastdagi
      // `canUseTool`dan o'tadi — avto-ruxsat ro'yxatida yo'q, shuning uchun
      // doim so'raladi.
      mcpServers: { telegram: telegramTool.createMcpServer(cwd) },
      canUseTool: async (toolName, input, opts) => {
        // AskUserQuestion isn't a real side-effecting tool — its whole job is
        // collecting a structured answer from the human, so `canUseTool` IS
        // its execution: the SDK treats the `updatedInput` we return here
        // (merged with `answers`/`response`) as the tool's own result,
        // there's no separate run step. Confirmed empirically against this
        // SDK build (manifest commit e140b3281c1e8d834468889bd0a5c3fd2f15507c):
        // `onUserDialog`/`supportedDialogKinds` never fires for it.
        if (toolName === 'AskUserQuestion') {
          const id = opts.toolUseID || crypto.randomUUID();
          emit({ type: 'question_request', id, questions: input.questions || [] });
          const { answers, response } = await new Promise((resolve) => pendingQuestions.set(id, resolve));
          return { behavior: 'allow', updatedInput: { ...input, answers, ...(response ? { response } : {}) } };
        }
        if (SAFE_TOOLS.has(toolName) || toolName === 'ExitPlanMode') {
          return { behavior: 'allow', updatedInput: input };
        }
        if (permissionMode === 'acceptEdits') {
          if (EDIT_TOOLS.has(toolName)) {
            return { behavior: 'allow', updatedInput: input };
          }
          // root: allowlist VA denylist; sandbox: faqat denylist
          // (`isBashAutoApprovable`ga qara). Mos kelmasa rad etilmaydi —
          // pastdagi ruxsat kartochkasi chiqariladi.
          if (toolName === 'Bash' && isBashAutoApprovable(input && input.command)) {
            return { behavior: 'allow', updatedInput: input };
          }
        }
        const id = opts.toolUseID || crypto.randomUUID();
        emit({ type: 'permission_request', id, name: toolName, input });
        return new Promise((resolve) => pendingPermissions.set(id, { resolve, name: toolName, input }));
      },
    },
  });

  function rebuildCommands() {
    commands = buildCommandList(initCommands, commandInfo, knownSkills);
    // `broadcast` emas — u `lastEventAt`ni yangilaydi, ro'yxat esa
    // "oxirgi faollik" emas.
    const json = JSON.stringify({ type: 'commands', commands });
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) ws.send(json);
    }
  }

  // Sessiya ochilishi bilan (birinchi xabarni kutmasdan) ro'yxatni olamiz.
  q.supportedCommands().then((list) => {
    commandInfo = list;
    rebuildCommands();
  }).catch(() => { /* jarayon ishga tushmadi — ro'yxat bo'sh qoladi */ });

  // `result`dan keyin: hisoblagich 0 bo'lsa darhol, aks holda (birlashgan
  // navbat bo'lishi mumkin) RESULT_SETTLE_MS jimlikdan keyin navbat tugagan
  // deb hisoblanadi. Yopilishi kutilayotgan sessiya shu yerda yopiladi.
  function afterResult() {
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    if (turnsInFlight === 0) {
      if (pendingEvict.has(projectId)) setImmediate(() => pendingEvict.onIdle(projectId));
      return;
    }
    const seqAtResult = sdkSeq;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      if (dead || busy || sdkSeq !== seqAtResult) return;
      if (messageQueue.length || pendingPermissions.size || pendingQuestions.size) return;
      turnsInFlight = 0;
      if (pendingEvict.has(projectId)) pendingEvict.onIdle(projectId);
    }, RESULT_SETTLE_MS);
    if (settleTimer.unref) settleTimer.unref();
  }

  function handleSdkMessage(message) {
    sdkSeq += 1;
    lastSdkAt = Date.now();
    // Har qanday xabar — stream hali tirik, hali chindan ishlayapti degani.
    armWatchdog();
    switch (message.type) {
      case 'system':
        if (message.subtype === 'init') {
          cwdResolved = message.cwd;
          sdkSessionId = message.session_id;
          // Persisted here (in addition to every record()) so sdkSessionId
          // is captured immediately — if the process dies before the first
          // reply, a resume is still possible on the next boot.
          persistSessionMeta(projectId, { sdkSessionId, cwd: cwdResolved, permissionMode, history });
          initCommands = { skills: message.skills, slash_commands: message.slash_commands };
          rebuildCommands();
          learnSkills(message.skills);
        } else if (message.subtype === 'commands_changed' && Array.isArray(message.commands)) {
          commandInfo = message.commands;
          rebuildCommands();
        }
        break;
      // Streaming: `event` — Anthropic API'ning xom oqim voqeasi
      // (`BetaRawMessageStreamEvent`). Bizga faqat asosiy agent (subagent
      // emas) matn bo'laklari kerak: `content_block_delta` + `text_delta`.
      //
      // ⚠️ `broadcast`, `emit` EMAS — bo'laklar tarixga (va diskdagi
      // sessions_meta.json'ga) yozilmaydi, aks holda 500 voqealik tarix bir
      // javobning yuzlab bo'laklari bilan to'lib qolardi. Tarixga faqat
      // pastdagi yakuniy `assistant` xabari tushadi; klient uni `mid` orqali
      // shu bo'laklardan yig'ilgan pufakcha bilan bog'laydi (dublikat yo'q).
      case 'stream_event': {
        if (message.parent_tool_use_id) break;
        const ev = message.event || {};
        if (ev.type === 'message_start' && ev.message) {
          streamMid = ev.message.id || null;
        } else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && ev.delta.text) {
          broadcast({ type: 'assistant_delta', mid: streamMid, idx: ev.index, text: ev.delta.text });
        }
        break;
      }
      case 'assistant': {
        const content = (message.message && message.message.content) || [];
        const mid = (message.message && message.message.id) || null;
        for (const block of content) {
          if (block.type === 'text' && block.text) {
            emit({ type: 'assistant', text: block.text, ...(mid ? { mid } : {}) });
          } else if (block.type === 'tool_use') {
            emit({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
          }
        }
        break;
      }
      case 'user': {
        const content = message.message && message.message.content;
        // Note: plain human-authored text in this message is NOT re-recorded
        // here — pushUserMessage() already recorded it locally the moment it
        // was sent. Only tool_result blocks (synthesized by the SDK after a
        // tool runs) are new information we need to capture from this side
        // of the stream.
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === 'tool_result') {
              // Avval bu yerda faqat `{id, isError}` yuborilardi — ya'ni tool
              // chiqishi (masalan `pm2 logs`ning natijasi) klientga UMUMAN
              // yetib bormasdi va foydalanuvchi faqat ✓ belgisini ko'rardi.
              // Xom natijani ko'rish uchun Claude uni matn sifatida qayta
              // yozib berishini kutish kerak edi: sekin, token sarflaydi va
              // qisqartirilgan bo'lardi.
              const output = extractToolOutput(block.content);
              emitSplit(
                { type: 'tool_result', id: block.tool_use_id, isError: !!block.is_error, ...clampOutput(output, LIVE_OUTPUT_MAX) },
                { type: 'tool_result', id: block.tool_use_id, isError: !!block.is_error, ...clampOutput(output, HISTORY_OUTPUT_MAX) },
              );
            }
          }
        }
        break;
      }
      case 'result':
        busy = false;
        turnsInFlight = Math.max(0, turnsInFlight - 1);
        disarmWatchdog();
        // Har bir navbat uchun token hisobini audit-logga yozamiz.
        //
        // Nega: "oddiy vazifa uchun limitning 30% i ketdi" degan holatni
        // TAXMIN bilan tushuntirib bo'lmaydi. Bu yerdagi eng muhim raqam —
        // `cache_read` va `cache_creation` nisbati: Claude Code kontekstni
        // keshlaydi va keshdan o'qish ancha arzon. Agar `cache_read` kichik
        // bo'lib, `input` har safar katta chiqsa — kesh ishlamayapti va
        // butun suhbat har bir xabarda to'liq narxda qayta hisoblanmoqda.
        // Aynan shu "terminalda bunchalik emas" degan farqni tushuntiradi.
        if (message.usage) {
          const u = message.usage;
          auditLog.log('turn_usage', {
            projectId,
            input: u.input_tokens || 0,
            output: u.output_tokens || 0,
            cacheRead: u.cache_read_input_tokens || 0,
            cacheWrite: u.cache_creation_input_tokens || 0,
            costUsd: typeof message.total_cost_usd === 'number' ? message.total_cost_usd : null,
            turns: typeof message.num_turns === 'number' ? message.num_turns : null,
            durationMs: typeof message.duration_ms === 'number' ? message.duration_ms : null,
          });
        }
        emit({
          type: 'result',
          isError: !!message.is_error,
          message: message.is_error ? (message.errors || []).join('; ') : undefined,
          durationMs: typeof message.duration_ms === 'number' ? message.duration_ms : undefined,
        });
        // Hisob almashtirilganda band bo'lgan sessiya — navbat tugagach yopiladi
        // (`pendingEvict.js`); hisoblagich zaxirasi ham shu yerda.
        afterResult();
        break;
      default:
        break;
    }
  }

  (async () => {
    let failure = null;
    try {
      for await (const message of q) {
        handleSdkMessage(message);
      }
    } catch (err) {
      failure = err;
    }
    // ⚠️ Bu yerga ikki yo'l bilan kelinadi: oqim XATO bilan tugadi (catch)
    // yoki JIMGINA tugadi (`q.close()` ba'zan iteratorni xatosiz yakunlaydi).
    // Avval faqat catch yo'li ishlanardi — jim tugashda sessiya map'da
    // "tirik" bo'lib qolib, xabarlar hech kim o'qimaydigan navbatga tushardi.
    // Uzoq yashovchi streaming-input so'rovi o'z-o'zidan tugamaydi, ya'ni
    // ikkala holat ham — sessiya o'ldi.
    dead = true;
    busy = false;
    disarmWatchdog();
    // Agar bu soat (`armWatchdog`) allaqachon xato chiqarib `session.close()`
    // chaqirgan bo'lsa, shu yopilish aynan shu yerni ham ishga tushiradi —
    // ikkinchi marta bir xil xatoni klientga qayta yubormaymiz. Ataylab
    // yopilgan sessiya (`resetSession`/`evictSession`) uchun ham xato
    // yozilmaydi: aks holda `record()` endigina tozalangan diskdagi
    // tarixni qayta tiriltirib qo'yardi.
    if (failure && !watchdogFired && !closedByCall) {
      emit({ type: 'error', message: String((failure && failure.message) || failure) });
    }
    // Self-heal: drop the broken session so the next attach (reconnect or
    // project switch) transparently starts a fresh one instead of
    // pushing messages into a conversation that has already died.
    //
    // ⚠️ 2026-10-23'gacha bu yerda `clearSessionMeta(projectId)` ham
    // chaqirilardi — "agar resume'ning o'zi xato bo'lsa (buzilgan
    // transkript), eski sdkSessionId'ni saqlash xatoni abadiy
    // takrorlaydi" degan mulohaza bilan. Amalda bu `for await` ichida
    // tutilgan HAR QANDAY xatoda ishga tushardi — shu jumladan VPS
    // tarmog'ining oddiy, vaqtinchalik uzilishlarida ham
    // (`vps_net_check` logida tasdiqlangan: "Connection reset by
    // peer"/timeout, kuniga yuzlab marta). Natijada tarmoq bir soniyaga
    // uzilib ulansa ham, foydalanuvchining BUTUN suhbat tarixi diskdan
    // butunlay o'chib ketardi ("hisob" loyihasida bir necha marta
    // kuzatilgan "chat o'zidan-o'zi tozalanib ketyapti" shikoyati —
    // aynan shu sabab edi). Endi faqat xotiradagi (band/o'lik) sessiya
    // olib tashlanadi — saqlangan tarix VA sdkSessionId diskda qoladi,
    // keyingi ulanish o'sha suhbatni xuddi shu joyidan (Anthropic
    // tarafida ham) davom ettiradi. Haqiqatan buzilgan/eskirgan resume
    // juda kam uchraydi — bunday holatda keyingi xabar yana xato
    // ko'rsatadi (jim qolib ketmaydi), lekin tarix saqlanib qoladi.
    // Guard: only touch the map if IT STILL POINTS TO THIS SESSION.
    // resetSession() below can already have swapped in a brand-new
    // session (with a brand-new `q`) for the same projectId before this
    // catch ever runs (q.close() settling is async) — without this check
    // we'd delete the map entry the new session just installed, orphaning
    // it too instead of the one that actually errored.
    if (sessions.get(projectId) === session) {
      sessions.delete(projectId);
    }
    // Hali ulangan klientlarga xabar beramiz: ular ulanishni yopib qayta
    // ulanadi va YANGI sessiyaga tushadi (yo'lda turgan xabarlarini
    // klient o'zi qayta yuboradi). `resetSession`/`evictSession` holatida
    // `invalidate()` allaqachon chaqirilgan va `clients` bo'sh — bu yerda
    // hech kimga hech narsa ketmaydi.
    session.invalidate('died');
  })();

  const session = {
    accountSlot,
    projectId,
    attach(ws) { clients.add(ws); },
    detach(ws) { clients.delete(ws); },
    isDead() { return dead; },
    // Shu id'li xabar bu loyiha tarixida bormi — server restartidan keyin
    // klient ack olmagan xabarini qayta yuborsa, dublikatni aniqlash uchun
    // (`chatHandler.js`dagi xotiradagi to'plam restartda tozalanadi).
    hasMessageId(id) {
      if (!id) return false;
      return history.some((e) => e.type === 'user_message' && e.id === id);
    },
    pushUserMessage(text, images, id) {
      // Faol suhbat "bo'sh turgan" deb hisoblanmasin — `getOrCreateSession`
      // faqat ulanishda chaqiriladi, suhbat davomida emas.
      touchSession(projectId);
      busy = true;
      turnsInFlight += 1;
      armWatchdog();
      // Only base64 image bytes go into the live SDK message — history just
      // remembers how many there were, so replay on reconnect stays cheap
      // and MAX_HISTORY doesn't fill up with megabytes of pixel data.
      const imgList = Array.isArray(images)
        ? images.filter((img) => img && typeof img.data === 'string' && typeof img.mediaType === 'string').slice(0, 6)
        : [];
      // Avval faqat `record()` qilinardi (broadcast YO'Q): boshqa tablar
      // xabarni ko'rmasdi, qayta ulanishda esa klient DOM'ni tozalagach
      // yo'lda turgan xabar ekrandan yo'qolardi. Endi hammaga yuboriladi —
      // yuboruvchi klient `id` bo'yicha o'z pufakchasini taniydi va
      // ikkinchi marta chizmaydi.
      emit({ type: 'user_message', ...(id ? { id } : {}), text, imageCount: imgList.length });
      let content;
      if (imgList.length) {
        content = imgList.map((img) => ({
          type: 'image',
          source: { type: 'base64', media_type: img.mediaType, data: img.data },
        }));
        if (text) content.push({ type: 'text', text });
      } else {
        content = text;
      }
      messageQueue.push({
        id: id || null,
        sdkMessage: {
          type: 'user',
          message: { role: 'user', content },
          parent_tool_use_id: null,
        },
      });
      wake();
    },
    resolvePermission(id, approve) {
      const pending = pendingPermissions.get(id);
      if (!pending) return;
      pendingPermissions.delete(id);
      auditLog.log('permission_decision', { projectId, tool: pending.name, approve });
      pending.resolve(approve
        ? { behavior: 'allow' }
        : { behavior: 'deny', message: 'Foydalanuvchi telefon orqali ruxsat bermadi.' });
    },
    answerQuestion(id, answers, response) {
      const resolver = pendingQuestions.get(id);
      if (!resolver) return;
      pendingQuestions.delete(id);
      resolver({ answers: answers || {}, response });
    },
    interrupt() { q.interrupt().catch(() => {}); },
    // Full teardown (unlike interrupt(), which only stops the current turn
    // and leaves the session — and its CLI subprocess — alive): q.close()
    // forcefully ends the query and kills the underlying `claude` subprocess.
    // Used by resetSession() ("chatni tozalash") so the old process doesn't
    // linger forever as an orphan after the map entry is dropped.
    close() {
      closedByCall = true;
      dead = true;
      disarmWatchdog();
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
      try { q.close(); } catch { /* noop */ }
    },
    // Bu sessiya almashtirilayotganini unga ulangan BOSHQA klientlarga
    // bildiradi.
    //
    // Avval bu yo'q edi va quyidagi jimgina buzilish bor edi: telefonda
    // "chatni tozalash" bosilsa (yoki loyiha o'chirilsa), kompyuterdagi ochiq
    // tab hali ham `q.close()` qilingan ESKI sessiya obyektiga ishora qilib
    // turardi. U yerdan yuborilgan xabar o'lik `messageQueue`ga tushib
    // **yo'qolardi**, `busy` esa `true` bo'lib qotib qolardi — foydalanuvchi
    // hech qanday xato ko'rmasdi, shunchaki Claude "javob bermayotgandek"
    // tuyulardi.
    //
    // `reason` klientga qanday izoh ko'rsatishni aytadi: 'reset' (chat
    // tozalandi), 'evicted' (bo'sh turgani uchun yopildi), 'died' (SDK
    // oqimi uzildi). Hammasida klient qayta ulanib yangi sessiyaga o'tadi.
    invalidate(reason) {
      if (!clients.size) return;
      broadcast({ type: 'session_invalidated', reason: reason || 'reset' });
      clients.clear();
    },
    // SDK'ning eksperimental "/usage" ma'lumoti — Claude ilovasidagi 5-soatlik
    // va haftalik limit foizini beradi. Nomi ham ogohlantirganidek beqaror
    // (o'zgarishi/olib tashlanishi mumkin) — shuning uchun try/catch bilan
    // himoyalangan, null qaytsa client "mavjud emas" holatini ko'rsatadi.
    async getRateLimits() {
      try {
        return await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET();
      } catch {
        return null;
      }
    },
    setPermissionMode(mode) {
      return q.setPermissionMode(mode).then(() => {
        permissionMode = mode;
        // emit() -> record() already persists sessionsMeta with the new
        // permissionMode included, no separate write needed here.
        emit({ type: 'permission_mode', mode });
      });
    },
    status() {
      return { busy, pending: pendingPermissions.size + pendingQuestions.size };
    },
    // Navbat to'liq tugadimi: band emas, ruxsat/savol kutmaydi, SDK hali
    // olmagan xabar ham, javobi kelmagan navbat ham yo'q.
    isIdle() {
      return !busy && pendingPermissions.size === 0 && pendingQuestions.size === 0
        && messageQueue.length === 0 && turnsInFlight === 0;
    },
    // Majburiy yopish uchun: band emas va oxirgi faollikdan (SDK xabari yoki
    // klientga voqea) shuncha ms o'tdi.
    quietMs() {
      return busy ? 0 : Date.now() - Math.max(lastSdkAt, lastEventAt);
    },
    // Boshqa sessiyaning init'idan yangi skill nomlari bilinganda.
    refreshCommands() {
      if (!initCommands && commandInfo) rebuildCommands();
    },
    snapshot() {
      return {
        cwd: cwdResolved,
        sessionId: sdkSessionId,
        busy,
        permissionMode,
        // Mutlaq vaqt emas, "necha ms oldin" — telefon va server soatlari
        // farq qilsa ham ko'rsatkich to'g'ri chiqadi.
        lastActivityAgoMs: Date.now() - lastEventAt,
        commands,
        // Drop permission/question requests that were already answered so a
        // reconnecting client doesn't see a stale, dead prompt.
        history: history.filter((e) =>
          (e.type !== 'permission_request' || pendingPermissions.has(e.id)) &&
          (e.type !== 'question_request' || pendingQuestions.has(e.id))),
      };
    },
  };

  sessions.set(projectId, session);
  return session;
}

// ---------------- resurs cheklovi ----------------
//
// HAR BIR sessiya alohida `claude` subprocess — ~300-400 MB. VPS'da 26 ta
// root bot + 8 ta sandbox bot allaqachon ~4.5 GB egallaydi, ya'ni bir necha
// loyiha ochilganda OOM killer TASODIFIY jarayonni o'ldiradi: u PostgreSQL
// yoki to'lov boti bo'lishi mumkin.
//
// Shuning uchun ikkita cheklov:
//   1. bir vaqtda ochiq sessiyalar soni (`MAX_SESSIONS`)
//   2. bo'sh turgan sessiya avtomatik yopiladi (`SESSION_IDLE_MINUTES`)
//
// Ikkalasida ham tarix DISKDA qoladi (`sessions_meta.json`) va `resume`
// bilan tiklanadi — foydalanuvchi uchun suhbat yo'qolmaydi, faqat
// subprocess xotiradan bo'shaydi.
const lastUsedAt = new Map(); // projectId -> timestamp

function touchSession(projectId) {
  lastUsedAt.set(projectId, Date.now());
}

// Subprocessni yopadi, lekin diskdagi tarix va `sdkSessionId`ga TEGMAYDI —
// `resetSession()` dan farqi shu (u suhbatni butunlay o'chiradi).
//
// ⚠️ ISH BAJARAYOTGAN sessiya hech qachon yopilmaydi: Claude o'rtada
// to'xtab qolsa, foydalanuvchi ishi yo'qoladi va u buni tushunmaydi.
function evictSession(projectId, reason) {
  const session = sessions.get(projectId);
  if (!session) return false;
  const st = session.status();
  if (st.busy || st.pending > 0) return false;
  session.invalidate('evicted'); // ulangan klientlar qayta ulanadi va tarixni tiklaydi
  session.close();
  sessions.delete(projectId);
  lastUsedAt.delete(projectId);
  pendingEvict.forget(projectId);
  auditLog.log('session_evicted', { projectId, reason });
  return true;
}

// Yangi sessiya ochishdan oldin joy bo'shatadi: eng uzoq ishlatilmaganidan
// boshlab. Hammasi band bo'lsa cheklovdan oshamiz — foydalanuvchini
// to'sib qo'ygandan ko'ra yaxshiroq, va systemd `MemoryMax` zaxira
// to'siq bo'lib qoladi.
function evictOldestIfNeeded() {
  while (sessions.size >= config.MAX_SESSIONS) {
    const candidates = [...sessions.keys()].sort(
      (a, b) => (lastUsedAt.get(a) || 0) - (lastUsedAt.get(b) || 0),
    );
    const freed = candidates.some((id) => evictSession(id, 'limit'));
    if (!freed) {
      auditLog.log('session_limit_exceeded', { open: sessions.size, max: config.MAX_SESSIONS });
      return;
    }
  }
}

// Bo'sh turgan sessiyalarni davriy tozalash.
const IDLE_SWEEP_MS = 5 * 60 * 1000;
const idleSweep = setInterval(() => {
  const cutoff = Date.now() - config.SESSION_IDLE_MINUTES * 60 * 1000;
  for (const id of [...sessions.keys()]) {
    if ((lastUsedAt.get(id) || 0) < cutoff) evictSession(id, 'idle');
  }
}, IDLE_SWEEP_MS);
if (idleSweep.unref) idleSweep.unref();

// Hisob almashtirilganda (`accounts.js`dagi `switchTo`) chaqiriladi — ochiq
// `claude` subprocesslar login paytida ESKI tokenni xotirada ushlab turadi,
// fayl almashtirilsa ham ULARGA tegmaydi. Shuning uchun barchasini majburan
// yopamiz, keyingi `getOrCreateSession()` yangi (hozir jonli faylda turgan)
// hisob bilan toza sessiya ochadi. Band (ish bajarayotgan) sessiyalar
// `evictSession` ichidagi qoida bo'yicha o'tkazib yuboriladi — ular hali
// eski hisobda davom etadi, lekin "pendingEvict" belgisini oladi va navbati
// tugashi bilan yopiladi (`pendingEvict.js`). Chaqiruvchi (`index.js`)
// `skipped` sonini foydalanuvchiga ko'rsatadi.
const pendingEvict = createPendingEvict({
  get: (id) => sessions.get(id),
  isIdle: (session) => session.isIdle(),
  isStale: (session) => session.quietMs() >= PENDING_EVICT_MAX_QUIET_MS,
  evict: (id, reason) => evictSession(id, reason),
  log: (m) => console.log(m),
});

const pendingEvictSweep = setInterval(() => pendingEvict.sweep(), PENDING_EVICT_SWEEP_MS);
if (pendingEvictSweep.unref) pendingEvictSweep.unref();

function evictAllSessions(reason) {
  return pendingEvict.evictAll([...sessions.keys()], reason);
}

// Hisob almashtirilgandan keyin hali eski hisobda ishlayotgan sessiyalar soni.
function pendingEvictCount() {
  return pendingEvict.count();
}

function getOrCreateSession(projectId, cwd, description, botName) {
  touchSession(projectId);
  const existing = sessions.get(projectId);
  if (existing && !existing.isDead()) return existing;
  // O'lik sessiya map'da qolib ketgan bo'lsa (odatda o'zi o'chiradi, bu —
  // zaxira himoya), uni tashlab yangisini ochamiz.
  if (existing) sessions.delete(projectId);
  evictOldestIfNeeded();
  return createSession(projectId, cwd, description, botName);
}

// Drops the in-memory conversation AND its persisted sdkSessionId, so the
// next getOrCreateSession() call starts a brand new Claude Agent SDK query
// (empty history, no prior context, no resume) — used by the "chatni
// tozalash" button. Must clear the disk pointer too, otherwise a restart
// after "clear chat" would resurrect the very conversation just cleared.
//
// Uses close(), NOT interrupt(): interrupt() only stops the current turn and
// leaves the session (and its `claude` CLI subprocess) alive — since we're
// about to drop the map entry anyway, that process would become unreachable
// but still running forever (an orphan holding ~300-400MB RAM until the
// whole rootweb server restarts). close() actually kills the subprocess.
function resetSession(projectId) {
  const session = sessions.get(projectId);
  if (session) {
    // Avval xabar berib, keyin yopamiz — aks holda hali ulangan klientlar
    // o'lik sessiyaga xabar yuborishda davom etadi (yuqoridagi `invalidate`
    // izohiga qara).
    session.invalidate('reset');
    session.close();
    sessions.delete(projectId);
  }
  clearSessionMeta(projectId);
  // Umumiy voqea nomi — "chatni tozalash" va "loyihani o'chirish" ikkalasi
  // ham buni chaqiradi, ular index.js darajasida o'zlarining aniqroq
  // ('chat_cleared' / 'project_deleted') audit yozuvini alohida qo'shadi.
  auditLog.log('session_reset', { projectId });
}

// Read-only status lookup that never creates a session - used to badge
// projects that haven't been touched yet without spinning up an SDK
// conversation just to check on them.
// Berilgan hisob bilan ochilgan tirik sessiya orqali obuna limiti
// (SDKControlGetUsageResponse) yoki null.
async function getRateLimitsForSlot(slot) {
  for (const s of sessions.values()) {
    if (s.accountSlot !== slot || (s.isDead && s.isDead())) continue;
    const r = await s.getRateLimits();
    if (r) return r;
  }
  return null;
}

function getStatus(projectId) {
  const session = sessions.get(projectId);
  return session ? session.status() : { busy: false, pending: 0 };
}

// `extractToolOutput`/`clampOutput` test uchun ham eksport qilinadi
// (`test/toolOutput.test.js`) — ular tool natijasi ko'rsatilishining asosi.
module.exports = { getOrCreateSession, getStatus, resetSession, evictAllSessions, pendingEvictCount, extractToolOutput, clampOutput, getRateLimitsForSlot };
