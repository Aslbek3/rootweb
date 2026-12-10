# Claude Code Web — loyiha qoidalari (shablon)

> Bu fayl — Claude Code ishlaydigan papkada turadigan `CLAUDE.md` uchun **umumiy shablon**. O'z VPS'ingizga o'rnatgach uni `CLAUDE.md` nomi bilan nusxalab, `<...>` belgilarini o'zingizniki bilan to'ldiring:
>
> ```bash
> cp CLAUDE.public.md CLAUDE.md
> ```
>
> `CLAUDE.md` `.gitignore`da: parol, domen va shaxsiy ma'lumotlar bor fayl repoga tushmasin. Quyidagi `<...>` belgilari: `<O'RNATISH_PAPKASI>` — loyiha papkasi (masalan `/home/foydalanuvchi/claude-code-web`), `<DOMEN>` — saytingiz domeni, `<PM2_NOMI>` — pm2 jarayon nomi, `<FOYDALANUVCHI>` — ilovani ishga tushiruvchi tizim foydalanuvchisi.

Telefon/brauzer uchun Claude Code veb-interfeysi. Express + WebSocket server, `@anthropic-ai/claude-agent-sdk` orqali ishlaydi. Ikki xil o'rnatma rejimi bor (`INSTANCE_MODE`, `server/config.js`): `root` (to'liq VPS boshqaruvi) va `sandbox` (kod yozish muhiti). Kod bir xil, farq faqat `.env` va ilovani ishga tushiruvchi foydalanuvchi huquqlarida.

## ⛔ QAT'IY QOIDA: testlar haqiqiy hisoblarga tegmaydi

**Testlar, sinov skriptlari va tekshiruvlar HECH QACHON haqiqiy `~/.claude/.credentials.json`, `server/data/accounts/*.json` yoki jonli config bilan ishlamasin. Faqat soxta credentials va `/tmp`dagi alohida `CLAUDE_CONFIG_DIR`. Haqiqiy hisob bilan sinash kerak bo'lsa — avval foydalanuvchidan so'ra.**

Nega: eskirgan tokenni yangilashga bir vaqtda bir necha jarayon (sinov skripti, sahifaning limit tekshiruvi, terminaldagi `claude`) urinsa, bir refresh token ustida poyga bo'ladi. Yutqazgan jarayon jonli faylni bo'sh qoldirishi mumkin, yutganining yangi tokeni esa hech qayerga saqlanmay qolishi mumkin, ya'ni hisobni qayta ulashga to'g'ri keladi. Xuddi shunday, sinov skripti bo'sh tokenlarni saqlangan hisob fayli ustiga yozib yuborishi mumkin.

Amalda:

- Unit testlar `createAccounts({ credentialsPath, dataDir })`ga `/tmp` yo'llarini beradi; `npm test` `test/helpers/unitGuard.js` bilan ishga tushadi (haqiqiy `~/.claude` va `server/data`ga murojaat `HIMOYA:` xatosi bilan to'xtatiladi).
- Server modullarini yuklaydigan testlar `test/helpers/isolatedServer.js` orqali ishlaydi (`server/`ning `/tmp` nusxasi + soxta SDK).
- e2e testlar (`npm run test:e2e`) `test/e2e/tempServer.js` bilan `/tmp`da vaqtinchalik server ochadi: soxta SDK (`test/fakeSdk`), soxta parol, soxta hisob slotlari, alohida `CLAUDE_CONFIG_DIR`.
- Haqiqiy hisob bilan faqat `RUN_LIVE=1 npm run test:live` — buni faqat foydalanuvchi roziligi bilan ishga tushir.
- Yangi test yoki skript yozishda ham shunday qil.

## Manzil va kirish

- **URL:** `https://<DOMEN>`
- **Parol:** `.env` dagi `APP_PASSWORD` (qiymati faqat serverdagi `.env`da, hech qachon repoda, logda yoki chatda ko'rsatilmaydi).
- nginx + certbot HTTPS orqali lokal portga proksi qiladi. Server o'zi faqat `127.0.0.1`da tinglaydi (`HOST=127.0.0.1`).
- Qo'shimcha himoya: `fail2ban` (nginx logidagi `/api/login` 401 javoblarini sanaydi; README, 9-bo'lim).
- ⚠️ **Ilovaning o'z login cheklovi ham bor**: standart 4 urinish / 15 daqiqa (`LOGIN_MAX_FAILED`, `LOGIN_WINDOW_MS`), chegarada **429** qaytariladi (401 emas) — shunda parolni adashib teruvchi haqiqiy foydalanuvchi fail2ban tomonidan banlanmaydi. Bu qiymat o'zgarsa, fail2ban `maxretry` ham qayta ko'rilishi SHART (fail2ban chegarasi doim ilova chegarasidan yuqori turishi kerak).
- Sessiya cookie'si 24 soat amal qiladi va **bekor qilinadi**: "Chiqish" tugmasi diskdagi `sessionVersion`ni oshirib barcha mavjud cookie'larni darhol yaroqsiz qiladi.
- Tashqi CDN bog'liqligi YO'Q (`highlight.js` `public/vendor/`da) — CSP `script-src 'self'` qat'iy.
- WebSocket ulanishi `Origin` sarlavhasini tekshiradi (CSWSH himoyasi): `PUBLIC_ORIGIN` yoki, u bo'sh bo'lsa, `Host` sarlavhasi bilan solishtiriladi.

> Batafsil: [`docs/xavfsizlik-tuzatishlari.md`](docs/xavfsizlik-tuzatishlari.md) — xavfsizlik auditi va tuzatilgan xatolar ro'yxati (CSWSH, sessiya bekor qilish, Bash allowlist, XSS, audit-log qamrovi).

## Xavfsizlik chegaralari (o'zgartirmang)

Quyidagi qismlarga tegish xavfsizlikka bevosita ta'sir qiladi. Ularni o'zgartirishdan oldin foydalanuvchidan so'rang:

- Sayt paroli bilan kirish (`server/auth.js`, `/api/login`), sessiya cookie'si va login cheklovi.
- Bash siyosati (`server/bashPolicy.js`) va ruxsat so'rash mexanizmi (`canUseTool`, `server/sessionManager.js`).
- `Origin` tekshiruvi.
- Credentials (tokenlar) hech qachon klientga yuborilmaydi va logga yozilmaydi; hisoblar `server/data/accounts/` da `600` ruxsat bilan saqlanadi.

## Rejimlar: root va sandbox

| | `INSTANCE_MODE=root` | `INSTANCE_MODE=sandbox` |
|---|---|---|
| Yangi suhbat ruxsat rejimi | "avto" (`acceptEdits`) | "manual" (`default`) |
| Favqulodda amallar (`/api/emergency/*`) | yoqilgan | o'chirilgan |
| Mo'ljallangan | VPS egasi uchun, butun serverni boshqaradi | kod yozish muhiti |

- **`INSTANCE_MODE` o'zi izolyatsiya qilmaydi** — u faqat standartlarni o'zgartiradi. Claude ilovani ishga tushirgan foydalanuvchi huquqi bilan buyruq bajaradi.
- Root rejimda ilova odatda root (yoki keng huquqli foydalanuvchi) bilan ishlaydi: **ACL yo'q**. Fayl-brauzer/muharrir faqat qulaylik uchun boshlang'ich nuqta, **Bash toolining o'zi hech qanday papkaga qamalmagan** (`cd` yoki absolyut yo'l bilan butun tizimga yetadi). Bu xavfsizlik chegarasi emas.
- Haqiqiy izolyatsiya kerak bo'lsa: ilovani alohida tizim foydalanuvchisi (`<FOYDALANUVCHI>`) bilan ishga tushiring va unga faqat o'z papkasiga huquq bering (ACL). Resurs cheklovlari: [`docs/resurs-cheklovi.md`](docs/resurs-cheklovi.md), `deploy/systemd-limits-*.conf`.
- Claude hisobi ilovani ishga tushirgan foydalanuvchining `~/.claude/` konfiguratsiyasida turadi, ya'ni ilova va shu foydalanuvchining terminal `claude` sessiyalari **bir xil obuna/limitni baham ko'radi**. Hisoblar sahifasida (A/B) almashtirish ikkalasiga ham ta'sir qiladi.

## Ruxsat rejimlari va Bash siyosati

`server/sessionManager.js`da har bir yangi sessiya `DEFAULT_PERMISSION_MODE` (`server/config.js`) bilan boshlanadi: root'da "avto" (`acceptEdits`), sandbox'da "manual".

"Avto" rejimda:

- Write/Edit/NotebookEdit — so'rovsiz.
- Bash — **allowlist + denylist** (`server/bashPolicy.js`). Buyruq so'rovsiz bajarilishi uchun **ikkala** shart kerak: har bir segmenti allowlist'da bo'lsin VA denylist'ga tushmasin. Shell buyrug'ini faqat regex bilan filtrlash ishonchli emas (`base64 -d | sh`, `find -delete`, `curl -F f=@~/.ssh/id_rsa ...` kabilar o'tib ketardi), shuning uchun allowlist asos.
- So'rovsiz qoladi (kundalik ish): `git status/diff/log/add/commit/push` (force'siz), `pm2 list/logs/restart`, `npm install/run/test`, `systemctl status/restart/reload`, `nginx -t`, `ls/cat/tail/grep/find`, fayl tahrirlash, `/etc` ichini **o'qish**.
- So'raydi: `$( )`/backtick, `sh -c`, `node -e`, `python -c`, `curl -F/-d/-T` (eksfiltratsiya), `/etc`/`/usr/bin`/`.ssh` ichiga **yozish**, `docker`, `psql`, `chmod`, va allowlist'da yo'q boshqa buyruqlar.
- ⚠️ **Hech narsa rad etilmaydi** — allowlist'ga tushmagan buyruq shunchaki chatda ruxsat kartochkasini chiqaradi.
- Siyosat testlar bilan qoplangan (`test/bashPolicy.test.js`). Kundalik buyruq keraksiz so'ray boshlasa — `ALLOWLIST`ga qo'shing va testga qator qo'shing.
- `bypassPermissions` HECH QACHON ishlatilmaydi.
- `[manual]/[plan]/[avto]` tugmasi composer ustida — istalgan payt qo'lda almashtirsa bo'ladi. Tanlangan rejim diskda saqlanadi va restartdan keyin tiklanadi.

## Loyihalar ("loyihalar" paneli)

Standart loyiha — `.env` dagi `PROJECT_DIR` (label "workspace"). Qo'shimcha loyihalar "loyihalar" panelidagi "+ yo'l bo'yicha qo'shish" orqali istalgan payt qo'shiladi. Loyihalar ro'yxati `server/data/projects.json` da.

## Fayllar paneli

Fayllar API'si (`server/index.js`) `projectId` YOKI to'g'ridan-to'g'ri absolyut `root` query-parametri bilan ishlaydi (`resolveBrowseRoot()`):

- **Fayl/papka boshqaruvi** — har bir qatorda yuklab olish, nomini o'zgartirish va o'chirish (tasdiqlash bilan). Server: `fileApi.deleteEntry`/`renameEntry` (`../` chiqishdan va loyiha/papka ILDIZINI o'chirishdan himoyalangan), `DELETE /api/file`, `POST /api/file/rename`.
- **"Yuqoriga" (`..`) qatori** — `currentDir !== '.'` bo'lganda fayl ro'yxatining boshida chiqadi.
- **Tezkor ildizga o'tish tugmasi** — `browseRoot` (client-side, `public/files.js`) o'rnatiladi va fayllar paneli sakraydi; `switch_project` YUBORILMAYDI, faol suhbat buzilmaydi.
- Barcha o'zgartiruvchi fayl amallari (`file_write`, `file_delete`, `file_rename`, `file_mkdir`, `file_upload`) audit-logga (`server/data/audit.log`) yoziladi.
- Yuklangan fayl mavjudini **qayta yozmaydi** — `nom-1.txt`, `nom-2.txt` ... (jimgina bosib ketish `.env` uchun real xavf edi).

## Boshqarish

```bash
cd <O'RNATISH_PAPKASI>
pm2 list                                   # holatni ko'rish
pm2 logs <PM2_NOMI> --lines 50
pm2 restart <PM2_NOMI> --update-env        # kod yoki .env o'zgargandan keyin
pm2 save                                   # saqlash
```

Test: `npm test` (unit) va `npm run test:e2e` (brauzer, soxta SDK bilan). Ikkalasi ham haqiqiy hisobga tegmaydi (yuqoridagi QAT'IY QOIDAga qarang).

## Xavf/eslatmalar

- Claude hisob/rate-limit terminal bilan UMUMIY (bir foydalanuvchi ostida).
- Bu — internetdan kira oladigan, bitta statik parol (+ fail2ban) bilan himoyalangan **VPS'ga shell kirish**. Allowlist/denylist buyruqlarni filtrlaydi, parolni o'g'irlashdan himoya qilmaydi.
- Fayl-brauzerning papkaga "cheklanishi" kosmetik — xavfsizlik chegarasi emas.

## Muhim texnik eslatmalar

- `.env`dagi `PROJECT_DIR` papkasi mavjud bo'lishi shart — bo'lmasa "native binary failed to launch" degan chalg'ituvchi xato chiqadi.
- `server/index.js` boshida `CLAUDE_*`/`CLAUDECODE`/`AI_AGENT` env o'zgaruvchilari tozalanadi (ichki `claude` binary'ni chalg'itmasligi uchun). Config papkasini almashtirish kerak bo'lsa, `ROOTWEB_CLAUDE_CONFIG_DIR` ishlating.
- `npm install` Node 20+ bilan bajarilishi kerak. nvm ishlatilsa, `PATH`da nvm'ning `bin` papkasi birinchi tursin — aks holda shebang orqali eski tizim node ishlatilib, "Cannot find module 'node:path'" xatosi chiqadi.
- Hisoblar (A/B): `claude auth login` (eski `claude login` emas) bir vaqtda bitta hisobga ulanadi; hisoblar sahifasi har bir hisobni `server/data/accounts/` da saqlab, almashtirishda jonli `~/.claude/.credentials.json` ni shu nusxaga almashtiradi.

## claudeuz (ikkinchi sayt) — alohida repo, shu repo faqat yangilanish manbai

`https://claudeuz.duckdns.org` — shu kodning `INSTANCE_MODE=sandbox` o'rnatmasi. U `/root/vps/claudeweb/app/`
da, **alohida `Aslbek3/claudeweb` repo'si** (PRIVATE, `origin`) bilan ishlaydi; egasi `claudeweb`, alohida PM2
daemoni, port 3210. Bu repo (`Aslbek3/rootweb`) u yerda `upstream` — **faqat o'qish** (push manzili
`PUSH_TAQIQLANGAN`). claudeuz'dan rootweb'ga hech qachon push qilinmaydi.

**claudeuz'ni rootweb'dan yangilash** (batafsil: `/root/vps/claudeweb/CLAUDE.md`): `git fetch upstream` →
`yangilash-YYYYMMDD` branchi → `git merge upstream/main` (ziddiyatda claudeuz o'zgarishlarini saqlab) →
`npm22 ci` → `npm test` (soxta SDK) → 3299 portda sinov → main'ga birlashtirib `pm2 restart claude-code-web`.

Farqlar faqat `.env`/`data`da — kodda `INSTANCE_MODE` bo'yicha shartli joylar:
`server/config.js` (standart ruxsat rejimi), `sessionManager.js` (sandbox'da "avto" Bash faqat denylist bilan),
`pm2Manager.js` (sandbox faqat o'z PM2 daemoni), `index.js` (favqulodda amallar faqat root).
Sandbox'ga xos sozlamalar (standart — o'chiq): `PROXIES=/savdo:3212,/kassa:XXXX`, `STATIC_MOUNTS=/prefiks:/abs/yo'l`.
⚠️ Bu repo'ga qilingan HAR o'zgarish keyingi yangilashda claudeuz'ga ham o'tadi: sandbox'ni ham ko'zda tuting
(`test/e2e/sandbox.e2e.js` shuni tekshiradi). claudeuz'ning `app/`, `.env`, `server/data`siga rootweb'dan tegmang.

## Qaysi fayl nima qiladi (fayl xaritasi)

Frontend — vanilla JS, bundler yo'q. `public/index.html` oddiy `<script defer>` fayllarni
**quyidagi tartibda** yuklaydi; hammasi bitta `window.App` obyektini bo'lishadi
(har fayl o'z IIFE'si ichida; boshqa fayllarga kerak bo'lgan funksiya/konstantalar
fayl oxirida `Object.assign(App, {...})` bilan eksport qilinadi, o'zgaruvchan holat
— `App.ws`, `App.busy`, `App.activeProjectId`, `App.currentDir`... — to'g'ridan-to'g'ri
`App.` orqali o'qiladi/yoziladi). Ilgari bitta `app.js` edi; endi:

| Fayl (tartib bilan) | Nima qiladi |
|---|---|
| `bash-explain.js`, `ui-core.js` | (avval yuklanadi) Bash buyruq izohi + `window.RW`: overlay stek, confirm/prompt/formDialog |
| `app-core.js` | DOM havolalari, umumiy holat (`ws`, `busy`, `activeProjectId`, ...), skroll boshqaruvi. `window.App` shu yerda yaratiladi |
| `markdown.js` | nusxa olish, kod ranglari (highlight.js), markdown + GFM jadval |
| `chat-bubbles.js` | `addBubble`, xabar holati (🕓→✓→✓✓), per-turn nusxa, tizim izohi |
| `tool-cards.js` | tool kartochkalari (Bash/Edit/...), natija, diff |
| `permission-cards.js` | ruxsat so'rovi va savol (AskUserQuestion) kartochkalari |
| `streaming.js` | "generating" faollik ko'rsatkichi, delta streaming, `setBusy` |
| `outbox.js` | `send`, outbox (localStorage), ack/retry, yuklash kuzatuvi |
| `connection.js` | WebSocket ulanish, heartbeat (ping/pong), qayta ulanish |
| `messages.js` | tarixni chizish, `handleMessage` (serverdan kelgan barcha voqealar), forma yuborish |
| `composer.js` | navbatdagi xabarlar, Enter rejimi, kiritish maydoni, to'xtatish/tozalash/chiqish |
| `settings.js` | mavzu, limit belgisi, bildirishnoma, sozlamalar paneli, drawer ochish/yopish, tezkor tugmalar |
| `composer-tools.js` | rasm/fayl biriktirish, ruxsat rejimi va Enter menyusi (pill menyu) |
| `projects.js` | drawer tablari, loyihalar paneli, "+ Loyiha", papka/fayl yuklash tugmalari |
| `files.js` | fayllar paneli (`loadFiles`), fayl ko'rish/tahrirlash |
| `bots.js` | botlar (PM2) ro'yxati, polling (ko'rinib turganda) |
| `logs-status.js` | jonli loglar, VPS holati, favqulodda amallar (unban/SSH) |
| `bot-chat.js` | bot bilan suhbat, tezkor loyiha almashtirgich |
| `search-nav.js` | chatdan qidirish, drawer swipe, keng ekran yon paneli, ⋯ menyu |
| `slash-menu.js` | "/" buyruq/skill menyusi |
| `main.js` | service worker ro'yxatga olish, instance config, ishga tushirish (`fetchProjects`, `connect`) |

Boshqa frontend: `style.css` (bitta fayl, oxirida "Dizayn-2" bloki), `theme-boot.js` (FOUC'siz
mavzu), `sw.js` (kesh ro'yxati — yangi `.js` qo'shsangiz `SHELL`ga yozing va `CACHE_VERSION`ni
oshiring), `login.js`, `accounts.html`/`accounts.js` (A/B hisoblar sahifasi), `telegram.html`/`telegram.js`.

**Qoida:** yangi frontend fayl qo'shsangiz — `index.html`da tartibga mos joyga `<script defer>`,
`sw.js` `SHELL`ga yozing. Fayllar aynan shu tartibda yuklanadi: yuklanish paytidagi (top-level)
kod faqat OLDINGI fayllardagi narsalarni ishlatishi mumkin; funksiya ichida esa istalgan
faylniki (`App.nom`) mumkin.

Backend (`server/`): `index.js` — Express + WS (auth, Origin tekshiruvi, marshrutlar),
`sessionManager.js` — SDK sessiyalari, `canUseTool`, ack/outbox serveri, `chatHandler.js` —
`{type:'chat'}` qabul qilish, `bashPolicy.js` — Bash siyosati, `auth.js` — sayt paroli/sessiya,
`authManager.js` + `accounts.js` + `accountUsage.js` + `pendingEvict.js` — Claude hisoblari (A/B),
tokenlar, limitlar, `projects.js` — loyihalar, `fileApi.js` — fayllar API, `pm2Manager.js` — botlar,
`systemStatus.js` + `emergency.js` — VPS holati/favqulodda, `telegramTool.js`/`telegramListener.js` —
Telegram, `slashCommands.js` — "/" ro'yxati, `atomicFile.js`, `auditLog.js`, `config.js`, `claudeBin.js` — yordamchilar.
**Mavzular:** `settings.js` (THEME_ORDER/THEME_LABEL/`applyTheme`) + `style.css` (`:root[data-theme="..."]` bloklari; "Havo" — oxiridagi katta blok) + `theme-boot.js` (FOUC'siz). Yangi mavzu: shu uchala joyga + `index.html`dagi `#themeCards` kartochkasi. "Havo" faqat shu mavzuda `vendor/highlight-github-light.min.css`ni dinamik ulaydi. `login.html`da `theme-boot.js` ishlamaydi (u auth'ning ochiq ro'yxatida yo'q) — mavzu `login.js` boshida qo'llanadi.

Testlar: `test/*.test.js` (unit, soxta SDK), `test/e2e/*.e2e.js` (Playwright, `tempServer`), `test/fakeSdk/`.
