// PM2 process ro'yxati/boshqaruvi — yangi npm bog'liqlik (masalan `pm2` moduli)
// qo'shmaslik uchun ataylab mavjud `pm2` CLI'ni `child_process` orqali
// chaqiradi (xuddi Claude Bash tool orqali qilgani kabi, faqat UI'dan
// to'g'ridan-to'g'ri, Claude'ning token/xarajatisiz va tezroq).
//
// Xavfsizlik eslatmasi: bu yerdagi amallar (restart/stop) `server/index.js`
// darajasida allaqachon autentifikatsiya talab qiladi (butun `/api/*`
// himoyalangan). `name` parametri PM2'ning o'z process nomi bo'lishi kerak —
// shell orqali EMAS, `execFile` orqali argument sifatida uzatiladi, shuning
// uchun buyruq in'ektsiyasi (`;`, `&&`, backtick va h.k.) mumkin emas.
//
// ---------------- bir nechta PM2 muhiti ----------------
//
// VPS'da bitta emas, bir nechta PM2 daemon ishlaydi: root'niki
// (`/root/.pm2`) va har bir xizmat foydalanuvchisiniki (`/srv/<user>/.pm2`
// — poster, rasm, tgbots, ...). Avval faqat `pm2 jlist` chaqirilardi, u esa
// faqat root'nikini ko'rsatardi (3 ta jarayon). Endi hammasi yig'iladi.
//
// - claudeweb (`/root/vps/claudeweb/.pm2`) ATAYLAB kiritilmaydi.
// - root'dan boshqa muhitlarga `runuser -u <egasi>` orqali murojaat
//   qilinadi: shunda tasodifan yangi daemon ko'tarilsa ham u root emas,
//   o'z egasi nomidan ishlaydi va fayllari root'niki bo'lib qolmaydi.
// - Daemon ishlamayotgan muhit (pm2.pid yo'q / jarayon o'lik) o'tkazib
//   yuboriladi — aks holda `pm2 jlist` o'zi yangi daemon ko'tarib yuboradi.

// `spawn` — jonli log oqimi uchun (`streamLogs`). `execFile` kabi u ham
// shellsiz ishlaydi, ya'ni buyruq in'ektsiyasi mumkin emas.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('./config');

const ROOT_HOME = '/root/.pm2';
const SRV_DIR = '/srv';
// /srv ostida bo'lsa ham ko'rsatilmasin desangiz — egasining nomini shu yerga.
const EXCLUDED_OWNERS = new Set(['claudeweb']);

// sandbox (claudeuz): faqat O'Z PM2 daemon'i — boshqa foydalanuvchilarnikiga
// ACL baribir yo'l bermaydi. `pm2` to'g'ridan-to'g'ri (runuser'siz) chaqiriladi.
const SELF_HOME = process.env.PM2_HOME || path.join(os.homedir(), '.pm2');
const SELF_TARGET = { home: SELF_HOME, owner: 'self' };
const DEFAULT_TARGET = config.IS_ROOT ? { home: ROOT_HOME, owner: 'root' } : SELF_TARGET;

function ownerOf(home) {
  const uid = fs.statSync(home).uid;
  if (uid === 0) return 'root';
  try {
    for (const line of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
      const parts = line.split(':');
      if (Number(parts[2]) === uid) return parts[0];
    }
  } catch { /* pastda null qaytadi */ }
  return null;
}

function daemonAlive(home) {
  try {
    const pid = Number(fs.readFileSync(path.join(home, 'pm2.pid'), 'utf8').trim());
    if (!pid) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Hozir ishlab turgan PM2 muhitlari: [{ home, owner }]
function discoverHomes() {
  if (!config.IS_ROOT) return daemonAlive(SELF_HOME) ? [SELF_TARGET] : [];
  const homes = [];
  if (daemonAlive(ROOT_HOME)) homes.push({ home: ROOT_HOME, owner: 'root' });
  let entries = [];
  try { entries = fs.readdirSync(SRV_DIR, { withFileTypes: true }); } catch { /* /srv yo'q */ }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const home = path.join(SRV_DIR, e.name, '.pm2');
    let owner;
    try { owner = ownerOf(home); } catch { continue; } // .pm2 yo'q
    if (!owner || owner === 'root' || EXCLUDED_OWNERS.has(owner)) continue;
    if (!daemonAlive(home)) continue;
    homes.push({ home, owner });
  }
  return homes;
}

// `pm2 <args>` ni berilgan muhitda ishga tushirish uchun buyruq + argumentlar.
function pm2Command(target, args) {
  if (target.home === ROOT_HOME || target.owner === 'self') return { cmd: 'pm2', argv: args };
  return {
    cmd: 'runuser',
    argv: ['-u', target.owner, '--', 'env', `PM2_HOME=${target.home}`, 'pm2', ...args],
  };
}

function run(target, args, opts = {}) {
  const { cmd, argv } = pm2Command(target, args);
  return new Promise((resolve, reject) => {
    execFile(cmd, argv, { timeout: opts.timeout || 10000, maxBuffer: 5 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr && stderr.trim() ? stderr.trim() : err.message));
      resolve(stdout);
    });
  });
}

// PM2 process nomlari harflar/raqam/`-`/`_`/`.` bilan cheklangan bo'ladi —
// bundan tashqari belgi kelsa (shell metasimvoli, bo'shliq va h.k.) rad
// etamiz, chunki bu haqiqiy PM2 nomi emasligini bildiradi.
const VALID_NAME = /^[a-zA-Z0-9_.-]+$/;

function assertValidName(name) {
  if (typeof name !== 'string' || !VALID_NAME.test(name)) {
    throw new Error("Noto'g'ri PM2 process nomi");
  }
}

// Oxirgi `list()` natijasidan: nom -> [muhit]. `streamLogs` sinxron
// bo'lgani uchun shu keshdan foydalanadi (UI loglarni ochishdan oldin
// ro'yxatni yuklagan bo'ladi).
let nameIndex = new Map();

async function listHome(target) {
  const stdout = await run(target, ['jlist']);
  let raw;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new Error(`PM2 javobini o'qib bo'lmadi (jlist, ${target.owner})`);
  }
  return raw
    // Boshqa muhitlardagi modullar (har birida o'z pm2-logrotate'i bor)
    // ro'yxatni to'ldirib yubormasin — faqat root'nikini qoldiramiz.
    .filter((p) => target.home === ROOT_HOME || !(p.pm2_env && p.pm2_env.pmx_module))
    .map((p) => ({
      name: p.name,
      pmId: p.pm_id,
      status: p.pm2_env && p.pm2_env.status,
      restarts: p.pm2_env && p.pm2_env.restart_time,
      uptime: p.pm2_env && p.pm2_env.pm_uptime,
      cpu: p.monit && p.monit.cpu,
      memory: p.monit && p.monit.memory,
      namespace: p.pm2_env && p.pm2_env.namespace,
      // Qaysi PM2 muhitiga tegishli (root, poster, rasm, ...).
      owner: target.owner,
      pm2Home: target.home,
      // Bot papkasi — "shu bot bilan suhbat" tugmasi uchun. PM2 jarayonning
      // ish papkasini o'zi biladi, ya'ni "T loyihani top" deb Claude'ga
      // qidirtirish shart emas: papka shu yerdan olinadi.
      cwd: (p.pm2_env && (p.pm2_env.pm_cwd || p.pm2_env.PWD)) || null,
      script: (p.pm2_env && p.pm2_env.pm_exec_path) || null,
    }));
}

async function list() {
  const homes = discoverHomes();
  const results = await Promise.allSettled(homes.map(listHome));
  const all = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') all.push(...r.value);
    else errors.push(`${homes[i].owner}: ${r.reason && r.reason.message}`);
  });
  // Bitta muhit javob bermasa qolganlari baribir ko'rinsin; hammasi
  // yiqilgandagina xato qaytaramiz.
  if (!all.length && errors.length) throw new Error(errors.join('; '));

  const idx = new Map();
  for (const p of all) {
    const arr = idx.get(p.name) || [];
    if (!arr.some((t) => t.home === p.pm2Home)) arr.push({ home: p.pm2Home, owner: p.owner });
    idx.set(p.name, arr);
  }
  nameIndex = idx;
  return all;
}

function pickTarget(name, targets) {
  if (!targets || !targets.length) throw new Error(`"${name}" nomli PM2 jarayoni topilmadi`);
  if (targets.length > 1) {
    throw new Error(`"${name}" nomi bir nechta PM2'da bor (${targets.map((t) => t.owner).join(', ')}) — terminal orqali boshqaring`);
  }
  return targets[0];
}

// Amal (restart/stop/logs) uchun muhitni aniqlash — har doim yangi ro'yxat
// bo'yicha, eskirgan kesh bilan noto'g'ri jarayonga tegib ketmaslik uchun.
async function resolve(name) {
  await list();
  return pickTarget(name, nameIndex.get(name));
}

async function restart(name) {
  assertValidName(name);
  await run(await resolve(name), ['restart', name]);
}

async function stop(name) {
  assertValidName(name);
  await run(await resolve(name), ['stop', name]);
}

async function logs(name, lines) {
  assertValidName(name);
  const n = Math.max(1, Math.min(500, Number(lines) || 50));
  // `--nostream` bo'lmasa pm2 logs abadiy tugamaydi (tail -f kabi) — bu
  // yerda bitta so'rov uchun bitta natija kerak.
  const stdout = await run(await resolve(name), ['logs', name, '--lines', String(n), '--nostream', '--raw']);
  return stdout;
}

// ---------------- jonli loglar (tail -f) ----------------
//
// `logs()` bitta suratni oladi (`--nostream`). Bot xatosini kuzatayotganda
// esa oqim kerak: qayta-qayta so'rov yubormasdan yangi qatorlar kelib
// tursin. Bu yerda `pm2 logs` `--nostream`SIZ ishga tushiriladi, ya'ni
// `tail -f` kabi abadiy oqadi — shuning uchun uni to'xtatish MAJBURIY
// (qaytariladigan funksiya orqali).

// Bir vaqtda ochilgan oqimlar soni. Har biri alohida `pm2` jarayoni
// demak — cheklamasak, ochiq qolgan tablar serverni jarayonlar bilan
// to'ldirib yuborishi mumkin.
const MAX_CONCURRENT_STREAMS = 4;
let activeStreams = 0;

function streamLogs(name, onData, onEnd) {
  assertValidName(name);
  // Sinxron funksiya — muhit oxirgi ro'yxat keshidan olinadi. Kesh bo'sh
  // bo'lsa (server endi ko'tarilgan) avvalgidek root'niki ishlatiladi.
  const cached = nameIndex.get(name);
  const target = cached ? pickTarget(name, cached) : DEFAULT_TARGET;
  if (activeStreams >= MAX_CONCURRENT_STREAMS) {
    throw new Error("Juda ko'p jonli log oqimi ochiq — birini yoping");
  }
  activeStreams += 1;

  // `--lines 20` — ulanish paytida oxirgi bir necha qator darhol ko'rinsin.
  const { cmd, argv } = pm2Command(target, ['logs', name, '--raw', '--lines', '20']);
  const child = spawn(cmd, argv, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let closed = false;
  const finish = (reason) => {
    if (closed) return;
    closed = true;
    activeStreams = Math.max(0, activeStreams - 1);
    try { child.kill('SIGTERM'); } catch { /* allaqachon o'lgan bo'lishi mumkin */ }
    if (onEnd) onEnd(reason);
  };

  child.stdout.on('data', (d) => onData(d.toString('utf8')));
  child.stderr.on('data', (d) => onData(d.toString('utf8')));
  child.on('error', (err) => finish(err.message));
  child.on('exit', () => finish(null));

  // Chaqiruvchi ulanish uzilganda shuni chaqirishi SHART, aks holda
  // `pm2 logs` jarayoni abadiy qolib ketadi.
  return finish;
}

module.exports = { list, restart, stop, logs, streamLogs };
