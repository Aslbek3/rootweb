// Instansiya sozlamalari — bitta kod, ikki xil o'rnatma.
//
// Bu loyiha VPS'da IKKI marta ishlaydi va ular ikki xil "shaxs":
//
//   INSTANCE_MODE=root     — to'liq VPS boshqaruvi (rootweb). Root sifatida,
//                            izolyatsiyasiz. Butun tizimga yetadi.
//   INSTANCE_MODE=sandbox  — kod yozish muhiti (claudeuz). Alohida tizim
//                            foydalanuvchisi (uid 1001), ACL bilan o'z uy
//                            papkasiga qamalgan, ALOHIDA Claude hisobi.
//
// Ikkalasi alohida repo, alohida hisob, alohida limit — lekin KOD BIR XIL.
// Farqlar faqat shu faylda to'planadi, shunda bir joyda qilingan tuzatish
// ikkalasiga ham tushadi va "bir marta tuzatib, ikkinchisida unutish"
// muammosi yo'qoladi.

const MODE = process.env.INSTANCE_MODE === 'sandbox' ? 'sandbox' : 'root';
const IS_ROOT = MODE === 'root';

// Yangi sessiya qaysi ruxsat rejimida boshlanadi.
//
// root'da "avto" (acceptEdits): bu shaxsiy vosita, egasi har safar qo'lda
// [avto] bosishni xohlamaydi, va Bash siyosati (`bashPolicy.js`) baribir
// allowlist bilan cheklab turadi.
//
// sandbox'da "manual" (default): u yerda ishlaydigan kod mijozlarga xizmat
// qiladigan botlar — har o'zgarish ko'z bilan tasdiqlansin.
const DEFAULT_PERMISSION_MODE = IS_ROOT ? 'acceptEdits' : 'default';

// Ichki veb-ilovaga proksi (`/savdo` kabi). 0 bo'lsa o'chirilgan.
// sandbox'da `savdo-hisob` shu orqali ochiladi, chunki u foydalanuvchida
// root/SSH yo'qligi sababli o'z nginx bloki va domeniga ega bo'la olmaydi.
const PROXY_PREFIX = process.env.PROXY_PREFIX || '/savdo';
const PROXY_PORT = Number(process.env.PROXY_PORT) || 0;

// Prefiks: "/" bilan boshlanadi, faqat harf/raqam/-/_ (masalan "/savdo", "/kassa").
// Asosiy ilovaning o'z yo'llari bilan to'qnashmasin.
const RESERVED_PREFIXES = ['/api', '/ws', '/vendor', '/icons'];
function validPrefix(p) {
  return /^\/[A-Za-z0-9_-]+$/.test(p) && !RESERVED_PREFIXES.includes(p);
}

// Bir nechta proksi: `PROXIES=/savdo:3212,/kassa:3216`. Eski yagona
// `PROXY_PORT`/`PROXY_PREFIX` ham ishlayveradi (ro'yxatga qo'shiladi).
// Standart — bo'sh (rootweb'da o'chiq). Noto'g'ri yozuv e'tiborsiz
// qoldirilmaydi: server ishga tushmaydi, xato aniq ko'rinsin.
function parseProxies(raw, legacyPrefix, legacyPort) {
  const out = [];
  for (const item of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = item.match(/^(\/[^:]+):(\d{2,5})$/);
    const port = m ? Number(m[2]) : 0;
    if (!m || !validPrefix(m[1]) || port < 1 || port > 65535) {
      throw new Error(`PROXIES noto'g'ri yozuv: "${item}" (kutilgan: /nom:port)`);
    }
    out.push({ prefix: m[1], port });
  }
  if (legacyPort && !out.some((p) => p.prefix === legacyPrefix)) {
    if (!validPrefix(legacyPrefix)) throw new Error(`PROXY_PREFIX noto'g'ri: "${legacyPrefix}"`);
    out.push({ prefix: legacyPrefix, port: legacyPort });
  }
  const seen = new Set();
  for (const p of out) {
    if (seen.has(p.prefix)) throw new Error(`PROXIES: "${p.prefix}" ikki marta berilgan`);
    seen.add(p.prefix);
  }
  return out;
}

// Login ortidagi statik papkalar: `STATIC_MOUNTS=/kassir-pos:/abs/yo'l/dist`.
// Masalan claudeuz'da polat2'ning kassir-pos build'i. Yo'l ABSOLYUT bo'lishi
// shart (kod papkasi ko'chganda nisbiy yo'l jimgina buzilmasin). Standart — bo'sh.
function parseStaticMounts(raw) {
  const out = [];
  for (const item of String(raw || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = item.indexOf(':');
    const prefix = i > 0 ? item.slice(0, i) : '';
    const dir = i > 0 ? item.slice(i + 1) : '';
    if (!validPrefix(prefix) || !dir.startsWith('/')) {
      throw new Error(`STATIC_MOUNTS noto'g'ri yozuv: "${item}" (kutilgan: /nom:/absolyut/yo'l)`);
    }
    out.push({ prefix, dir });
  }
  return out;
}

const PROXIES = parseProxies(process.env.PROXIES, PROXY_PREFIX, PROXY_PORT);
const STATIC_MOUNTS = parseStaticMounts(process.env.STATIC_MOUNTS);
for (const s of STATIC_MOUNTS) {
  if (PROXIES.some((p) => p.prefix === s.prefix)) throw new Error(`"${s.prefix}" ham PROXIES, ham STATIC_MOUNTS'da`);
}

// Bir vaqtda ochiq bo'lishi mumkin bo'lgan Claude sessiyalari soni.
// HAR BIR sessiya alohida `claude` subprocess (~300-400 MB), shuning uchun
// bu to'g'ridan-to'g'ri xotira cheklovi. VPS'da 26 ta root bot + 8 ta
// sandbox bot allaqachon ~4.5 GB egallaydi — cheklovsiz qoldirilsa,
// bir nechta loyiha ochilganda OOM killer tasodifiy botni o'ldiradi.
const MAX_SESSIONS = Math.max(1, Number(process.env.MAX_SESSIONS) || 3);

// Shuncha daqiqa ishlatilmagan sessiya avtomatik yopiladi (subprocess
// o'ldiriladi). Tarix diskda qoladi, keyingi ochilishda tiklanadi.
const SESSION_IDLE_MINUTES = Math.max(5, Number(process.env.SESSION_IDLE_MINUTES) || 45);

module.exports = {
  MODE,
  IS_ROOT,
  DEFAULT_PERMISSION_MODE,
  PROXY_PREFIX,
  PROXY_PORT,
  PROXIES,
  STATIC_MOUNTS,
  parseProxies,
  parseStaticMounts,
  MAX_SESSIONS,
  SESSION_IDLE_MINUTES,
};
