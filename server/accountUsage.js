// Har bir Claude hisobi (A/B) uchun obuna limiti: 5 soatlik va haftalik.
//
// Manba — SDK `Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()`
// (`SDKControlGetUsageResponse`, sdk.d.ts 0.3.226):
//   { subscription_type, rate_limits_available,
//     rate_limits: { five_hour: {utilization, resets_at}, seven_day: {...}, ... } }
// `utilization` — 0..100 foiz, `resets_at` — ISO vaqt.
//
//  - FAOL hisob: avval shu hisob bilan ochilgan jonli sessiyadan
//    (`sessionManager.getRateLimitsForSlot`); sessiya yo'q bo'lsa —
//    vaqtinchalik so'rov JONLI config bilan (pastga qarang).
//  - NOFAOL hisob: vaqtinchalik papka (700), ichida slot credentials'i
//    `.credentials.json` (600) sifatida; SDK `query()` shu papkaga
//    `CLAUDE_CONFIG_DIR` bilan ochiladi, prompt — HECH NARSA yubormaydigan
//    generator (token sarflanmaydi), usage chaqiriladi, `close()`.
//
// VPS'da tekshirilgan (2026-12-10): `CLAUDE_CONFIG_DIR` credentials joyini
// o'zgartiradi (bo'sh papkada `auth status` → loggedIn:false), usage xabarsiz
// ~2s da javob beradi (`total_cost_usd: 0`). Token eskirgan bo'lsa CLI uni
// yangilay olmay faylni BO'SH tokenlar bilan qayta yozadi — bu "expired"
// belgisi; bunday fayl slotga HECH QACHON qaytarilmaydi.
//
// ⚠️ Faol hisob uchun vaqtinchalik NUSXA ishlatilmaydi: nusxada CLI tokenni
// yangilasa refresh token almashadi va jonli fayldagisi bekor bo'ladi —
// terminal va ochiq sessiyalar uzilardi. Shuning uchun faol hisob jonli
// config bilan so'raladi, keyin `syncActiveSlot` slotni yangilaydi.
//
// Token/credentials hech qachon natijaga, xato matniga yoki logga tushmaydi.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isValidCredentials } = require('./accounts');

const CACHE_TTL_MS = 60 * 1000;
const PROBE_TIMEOUT_MS = 20 * 1000;
const SESSION_TIMEOUT_MS = 8 * 1000;
// Faol hisob: access token kamida shuncha yaroqli bo'lmasa jonli config'da
// so'rov ochilmaydi (CLI refresh qilib, sessiyalar bilan poygaga kirmasin).
const ACTIVE_MIN_TOKEN_LIFE_MS = 5 * 60 * 1000;
// Almashtirishdan keyin shuncha vaqt faol hisob uchun so'rov yo'q.
const SWITCH_GRACE_MS = 30 * 1000;

function withTimeout(promise, ms, label) {
  let timer;
  const t = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label || 'so\'rov'}: ${Math.round(ms / 1000)}s ichida javob kelmadi`)), ms);
  });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}

// Xato matnida token bo'lib qolmasin (CLI xatolari odatda token chiqarmaydi,
// lekin ehtiyot uchun uzun "kalitga o'xshash" qatorlar yashiriladi).
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-•••')
    .replace(/[A-Za-z0-9_-]{40,}/g, '•••')
    .slice(0, 200);
}

function windowOf(w) {
  if (!w || typeof w.utilization !== 'number' || !Number.isFinite(w.utilization)) return null;
  const percent = Math.round(Math.min(100, Math.max(0, w.utilization)) * 10) / 10;
  return { percent, resetsAt: typeof w.resets_at === 'string' ? w.resets_at : null };
}

const hasLimits = (raw) => !!(raw && raw.rate_limits && (windowOf(raw.rate_limits.five_hour) || windowOf(raw.rate_limits.seven_day)));

// Xom SDK javobi -> sahifa uchun natija.
function formatUsage(slot, raw, { now = Date.now(), credsCleared = false } = {}) {
  const base = { slot, checkedAt: now, fiveHour: null, weekly: null };
  if (credsCleared) {
    return { ...base, ok: false, tokenStatus: 'expired', message: 'Token eskirgan — hisobni qayta ulang' };
  }
  if (!raw || typeof raw !== 'object') {
    return { ...base, ok: false, tokenStatus: 'error', message: "Limit ma'lumoti kelmadi" };
  }
  const rl = raw.rate_limits || {};
  const fiveHour = windowOf(rl.five_hour);
  const weekly = windowOf(rl.seven_day);
  // Tizimga kirmagan (token yaroqsiz) CLI ham javob beradi, lekin obuna turi
  // va limit oynalari bo'lmaydi — VPS'da eskirgan A hisobida shunday chiqdi.
  if (!raw.subscription_type && !fiveHour && !weekly) {
    return { ...base, ok: false, tokenStatus: 'expired', message: 'Hisob tizimga kirmagan yoki token eskirgan' };
  }
  const result = {
    ...base,
    ok: true,
    tokenStatus: 'ok',
    subscriptionType: raw.subscription_type || null,
    fiveHour,
    weekly,
  };
  if (raw.rate_limits_available === false) result.message = "Bu hisob uchun limit ma'lumoti berilmaydi";
  return result;
}

// Faol hisob uchun jonli config'da so'rov QILINMAGANDA (token poygasidan
// saqlanish) — token ishlayapti deb hisoblanadi, limit esa sessiyadan keladi.
const ACTIVE_WAIT_MESSAGE = "Faol hisob — limit birinchi xabardan keyin ko'rinadi";
function activeWaitResult(slot, now) {
  return { slot, checkedAt: now, ok: true, tokenStatus: 'ok', fiveHour: null, weekly: null, message: ACTIVE_WAIT_MESSAGE };
}

function liveInvalidResult(slot, now) {
  return {
    slot,
    checkedAt: now,
    ok: false,
    tokenStatus: 'expired',
    fiveHour: null,
    weekly: null,
    message: "Jonli token bo'shab qoldi — hisobni qayta ulang (avtomatik tiklanmaydi)",
  };
}

function errorResult(slot, err, now, credsCleared) {
  if (credsCleared) return formatUsage(slot, null, { now, credsCleared: true });
  return {
    slot,
    checkedAt: now,
    ok: false,
    tokenStatus: 'error',
    fiveHour: null,
    weekly: null,
    message: redact(err && err.message ? err.message : err),
  };
}

// Haqiqiy SDK so'rovi: hech qanday xabar yubormaydi, faqat usage so'raydi.
// `configDir` berilsa — `CLAUDE_CONFIG_DIR` (nofaol hisob nusxasi), berilmasa
// jonli config (faol hisob).
async function defaultRunUsageQuery({ configDir, cwd, timeoutMs }) {
  const { query } = require('@anthropic-ai/claude-agent-sdk');
  const env = { ...process.env };
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  let release;
  const never = new Promise((resolve) => { release = resolve; });
  async function* noPrompt() { await never; }
  const q = query({
    prompt: noPrompt(),
    options: {
      cwd,
      env,
      // Foydalanuvchi/loyiha sozlamalari (hook'lar va h.k.) yuklanmasin —
      // bu faqat limitni so'rash.
      settingSources: [],
      persistSession: false,
    },
  });
  // Oqimni o'qib turamiz (xabar kelmaydi, lekin xato bo'lsa yutiladi).
  (async () => { try { for await (const _ of q) { /* yo'q */ } } catch { /* close() */ } })();
  try {
    return await withTimeout(q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(), timeoutMs, 'limit so\'rovi');
  } finally {
    try { q.close(); } catch { /* allaqachon yopilgan */ }
    release();
  }
}

function createAccountUsage(opts) {
  const {
    accounts,
    getSessionRateLimits = async () => null,
    runQuery = defaultRunUsageQuery,
    now = Date.now,
    ttlMs = CACHE_TTL_MS,
    timeoutMs = PROBE_TIMEOUT_MS,
    tmpRoot = os.tmpdir(),
    minTokenLifeMs = ACTIVE_MIN_TOKEN_LIFE_MS,
    switchGraceMs = SWITCH_GRACE_MS,
  } = opts;

  // Nofaol hisob: vaqtinchalik config papkasi bilan.
  function probeInactive(slot) {
    return accounts.hold(async () => {
      const rec = accounts.readSlot(slot);
      if (!rec) return { slot, checkedAt: now(), ok: false, tokenStatus: 'error', connected: false, fiveHour: null, weekly: null, message: 'Hisob ulanmagan' };
      const before = JSON.stringify(rec.credentials);
      const tmp = fs.mkdtempSync(path.join(tmpRoot, 'rw-usage-'));
      try {
        fs.chmodSync(tmp, 0o700);
        const credPath = path.join(tmp, '.credentials.json');
        fs.writeFileSync(credPath, before, { mode: 0o600 });
        let raw = null;
        let error = null;
        try {
          raw = await runQuery({ configDir: tmp, cwd: tmp, timeoutMs });
        } catch (err) {
          error = err;
        }
        // CLI tokenni yangilagan bo'lsa — yangisini slotga qaytaramiz (aks
        // holda eski refresh token bekor bo'lib, hisob "eskirgan"ga aylanardi).
        let credsCleared = false;
        let after = null;
        try { after = JSON.parse(fs.readFileSync(credPath, 'utf8')); } catch { /* o'qilmadi */ }
        if (after && JSON.stringify(after) !== before) {
          if (isValidCredentials(after)) {
            // Taqqoslash va yozish sinxron — orada boshqa yozuv (login) bo'lmaydi.
            const cur = accounts.readSlot(slot);
            if (cur && JSON.stringify(cur.credentials) === before) {
              accounts.writeSlot(slot, { ...cur, credentials: after, syncedAt: now() });
            }
          } else {
            credsCleared = true;
          }
        }
        if (error) return errorResult(slot, error, now(), credsCleared);
        return formatUsage(slot, raw, { now: now(), credsCleared });
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  }

  // Faol hisob: jonli sessiya -> bo'lmasa jonli config bilan vaqtinchalik so'rov.
  // ⚠️ TOKEN POYGASI (2026-12-10 hodisasi): muddati o'tgan access token bilan
  // jonli config'da vaqtinchalik so'rov ochilsa, CLI tokenni YANGILAYDI —
  // xuddi shu paytda sessiya (yoki terminal `claude`) ham yangilasa, bitta
  // refresh token bilan ikki jarayon poygaga kiradi: yutqazgani jonli faylni
  // bo'sh tokenlar bilan qayta yozadi, yutgan jarayonning yangi tokeni esa
  // yo'qoladi. Shuning uchun faol hisob limiti:
  //   1) faqat jonli sessiyadan olinadi;
  //   2) sessiya yo'q bo'lsa — vaqtinchalik so'rov FAQAT access token kamida
  //      ACTIVE_MIN_TOKEN_LIFE_MS yaroqli bo'lsa (refresh kerak bo'lmaydi) va
  //      almashtirishdan keyin SWITCH_GRACE_MS o'tgan bo'lsa;
  //   3) aks holda so'rov yo'q — refresh'ni faqat haqiqiy sessiya qiladi.
  async function checkActive(slot) {
    let raw = null;
    try {
      raw = await withTimeout(Promise.resolve(getSessionRateLimits(slot)), SESSION_TIMEOUT_MS, 'sessiya');
    } catch { raw = null; }
    if (hasLimits(raw)) return formatUsage(slot, raw, { now: now() });
    const live = accounts.readLive();
    if (live && !isValidCredentials(live)) return liveInvalidResult(slot, now());
    const expiresAt = Number(live && live.claudeAiOauth && live.claudeAiOauth.expiresAt) || 0;
    if (expiresAt - now() < minTokenLifeMs) return activeWaitResult(slot, now());
    const lastSwitchAt = typeof accounts.getLastSwitchAt === 'function' ? accounts.getLastSwitchAt() : 0;
    if (now() - lastSwitchAt < switchGraceMs) return activeWaitResult(slot, now());
    return accounts.hold(async () => {
      let error = null;
      try {
        raw = await runQuery({ configDir: null, cwd: tmpRoot, timeoutMs });
      } catch (err) {
        error = err;
      }
      // CLI jonli tokenni yangilagan bo'lishi mumkin — slotga saqlaymiz.
      try { await accounts.syncActiveSlotUnlocked(); } catch { /* ogohlantirish accounts'da */ }
      const live = accounts.readLive();
      const credsCleared = !!live && !isValidCredentials(live);
      if (error) return errorResult(slot, error, now(), credsCleared);
      return formatUsage(slot, raw, { now: now(), credsCleared });
    });
  }

  async function compute() {
    const active = accounts.getActive();
    // Ikki hisob PARALLEL (har biri o'z config'i bilan).
    const results = await Promise.all(accounts.SLOTS.map((slot) => {
      const run = slot === active ? checkActive(slot) : probeInactive(slot);
      return run.catch((err) => errorResult(slot, err, now(), false));
    }));
    const slots = {};
    for (const r of results) slots[r.slot] = r;
    return { active, slots, checkedAt: now() };
  }

  // Kesh kaliti: faol slot + har slotning login vaqti — almashtirish yoki
  // qayta ulashdan keyin eski natija ko'rsatilmaydi (fon sinxronlash esa
  // `savedAt`ga tegmaydi, keshni bekorga buzmaydi).
  function stateKey() {
    const parts = [accounts.getActive()];
    for (const s of accounts.SLOTS) {
      const rec = accounts.readSlot(s);
      parts.push(rec ? String(rec.savedAt || 0) : '-');
    }
    return parts.join('|');
  }

  let cache = null;
  let inflight = null;
  function getUsage({ force = false } = {}) {
    const key = stateKey();
    if (!force && cache && cache.key === key && now() - cache.at < ttlMs) return Promise.resolve({ ...cache.value, cached: true });
    if (inflight) return inflight;
    inflight = compute()
      .then((value) => {
        cache = { at: now(), key, value };
        return value;
      })
      .finally(() => { inflight = null; });
    return inflight;
  }

  // Hisob almashtirilgach/qayta ulangach eski natija ko'rsatilmasin.
  function invalidate() {
    cache = null;
  }

  return { getUsage, invalidate };
}

module.exports = { createAccountUsage, formatUsage, windowOf, redact, defaultRunUsageQuery, CACHE_TTL_MS, ACTIVE_MIN_TOKEN_LIFE_MS, SWITCH_GRACE_MS };
