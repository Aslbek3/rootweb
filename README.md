# Claude Code Web

Telefon (yoki istalgan brauzer) orqali o'z VPS'ingizdagi Claude Code bilan ishlash uchun veb-interfeys. Xabar yozasiz, Claude fayllarni o'qiydi/yozadi, buyruq bajaradi. Xavfli amal bo'lsa, ekranda **Ruxsat berish / Rad etish** tugmalari chiqadi.

Bu qo'llanma **yangi, bo'sh VPS**dan boshlab hamma narsani qadam-baqadam tushuntiradi.

> ⚠️ **Xavfsizlik haqida avval o'qing.** Bu ilova internetdan kira oladigan, **bitta parol bilan himoyalangan "VPS'ga shell kirish"** demak. Kuchli parol qo'ying, HTTPS va fail2ban'ni albatta sozlang ([9-bo'lim](#9-fail2ban-tavsiya-etiladi)), va [INSTANCE_MODE](#10-instance_mode-root-va-sandbox-farqi-va-xavfi) bo'limini o'qing.

## Mundarija

1. [Talablar](#1-talablar)
2. [O'rnatish](#2-ornatish)
3. [.env faylini to'ldirish](#3-env-faylini-toldirish)
4. [Claude'ga kirish (`claude auth login`)](#4-claudega-kirish-claude-auth-login)
5. [Sinab ishga tushirish](#5-sinab-ishga-tushirish)
6. [Doimiy ishlatish: PM2 (yoki systemd)](#6-doimiy-ishlatish-pm2-yoki-systemd)
7. [nginx + HTTPS (certbot)](#7-nginx--https-certbot)
8. [Firewall](#8-firewall)
9. [fail2ban (tavsiya etiladi)](#9-fail2ban-tavsiya-etiladi)
10. [INSTANCE_MODE: root va sandbox, farqi va xavfi](#10-instance_mode-root-va-sandbox-farqi-va-xavfi)
11. [Hisoblar sahifasi (A/B)](#11-hisoblar-sahifasi-ab)
12. [Telegram sozlamalari](#12-telegram-sozlamalari)
13. [Yangilash](#13-yangilash)
14. [Testlar](#14-testlar)
15. [Muammo bo'lsa](#15-muammo-bolsa)
16. [Loyiha tuzilishi](#16-loyiha-tuzilishi)

---

## 1. Talablar

| Nima | Qanday |
|---|---|
| Server | VPS, **Ubuntu 24.04**. Kamida 2 GB xotira (har bir ochiq Claude sessiyasi ~300–400 MB oladi, standart cheklov — 3 ta sessiya) |
| Node.js | **20 yoki yangi** (22 tavsiya etiladi) |
| Domen | HTTPS uchun domen kerak (masalan `claude.mening-domenim.uz`). Domenning **A yozuvi** VPS IP manzilingizga qarab turishi kerak. Pulsiz variant: DuckDNS kabi bepul subdomen |
| Claude | Claude **Pro/Max obunasi** YOKI Anthropic **API kaliti** |
| Foydalanuvchi | `sudo` huquqli foydalanuvchi bilan SSH orqali kirasiz |

Domeningiz bo'lmasa, ilova baribir ishlaydi, lekin HTTPS'siz parol tarmoqda ochiq ketadi — buni tavsiya etmaymiz.

## 2. O'rnatish

VPS'ga SSH orqali kiring va quyidagilarni bajaring.

**Tizim paketlari va Node.js:**

```bash
sudo apt update
sudo apt install -y git curl nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v      # v20 yoki undan yuqori chiqishi kerak
```

**Kodni olish va bog'liqliklarni o'rnatish:**

```bash
git clone <REPO_MANZILI> ~/claude-code-web
cd ~/claude-code-web
npm install --omit=dev
```

`<REPO_MANZILI>` o'rniga shu repozitoriyning o'z manzilini yozing. Bundan keyingi barcha buyruqlar `~/claude-code-web` papkasida bajariladi.

## 3. .env faylini to'ldirish

```bash
cp .env.example .env
chmod 600 .env          # parol bor — boshqalar o'qimasin
nano .env
```

Kamida mana bu qiymatlarni to'ldiring:

| O'zgaruvchi | Nima uchun | Nima yozish kerak |
|---|---|---|
| `APP_PASSWORD` | Brauzerdan kirishda so'raladigan parol | **Uzun, noyob parol.** Namunadagi `change-me` ni albatta almashtiring. Vergul bilan bir nechta parol berish mumkin |
| `SESSION_SECRET` | Cookie'ni imzolash kaliti | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` chiqargan satr. Bo'sh qolsa, har restartda hamma chiqib ketadi |
| `HOST` | Server qaysi manzilda tinglaydi | nginx ishlatsangiz `127.0.0.1` (tashqaridan portga to'g'ridan-to'g'ri kirib bo'lmaydi). Koddagi standart `0.0.0.0` — ya'ni hammaga ochiq, shuning uchun uni **aniq yozing** |
| `PORT` | Server porti | `3210` (nginx shu portga yo'naltiradi) |
| `TRUST_PROXY` | nginx orqasida ishlayotganini bildiradi | nginx ishlatsangiz `1`. Shunda cookie'ga `Secure` qo'yiladi va login cheklovi haqiqiy IP bo'yicha ishlaydi |
| `PUBLIC_ORIGIN` | Sayt manzili, WebSocket `Origin` tekshiruvi uchun (begona saytlar nomingizdan ulana olmasin) | `https://sizning-domeningiz.uz` (oxirida `/` siz). Bo'sh qolsa, `Host` sarlavhasi ishlatiladi |
| `PROJECT_DIR` | Claude standart ishlaydigan papka | **Mavjud** papka yo'li. Masalan `mkdir -p ~/workspace` qilib, `PROJECT_DIR=/home/<foydalanuvchi>/workspace` yozing. Papka yo'q bo'lsa, "native binary failed to launch" degan chalg'ituvchi xato chiqadi |
| `INSTANCE_MODE` | `root` yoki `sandbox` | [10-bo'limga](#10-instance_mode-root-va-sandbox-farqi-va-xavfi) qarang. Bilmasangiz — `sandbox` |

Qolganlari ixtiyoriy (standart qiymatlari ishlaydi). To'liq ro'yxat va izohlar [`.env.example`](.env.example) ichida: `MAX_SESSIONS`, `SESSION_IDLE_MINUTES`, `LOGIN_MAX_FAILED`, `LOGIN_WINDOW_MS`, `SESSION_MAX_AGE_MS`, `BUSY_WATCHDOG_MS` va boshqalar.

`.env` faylini hech qachon git'ga qo'shmang (u `.gitignore`da).

## 4. Claude'ga kirish (`claude auth login`)

Server Claude bilan o'sha foydalanuvchi nomidan ishlaydi, shu foydalanuvchining `~/.claude` papkasida kirish ma'lumotlari saqlanadi. Shuning uchun kirishni **serverni ishga tushiradigan foydalanuvchi bilan** bajaring.

Ikki yo'l bor, bittasini tanlang:

**A) Obuna (Pro/Max) bilan — `claude auth login`.**
`claude` dasturi `npm install` bilan birga keladi. U `node_modules` ichida turadi:

```bash
./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude auth login
```

(Xohlasangiz `npm install -g @anthropic-ai/claude-code` bilan umumiy `claude` buyrug'ini ham o'rnatishingiz mumkin, keyin shunchaki `claude auth login`.)

Buyruq havola chiqaradi. Uni **o'z kompyuteringiz brauzerida** oching, Claude hisobingiz bilan tasdiqlang, chiqqan kodni terminalga yopishtiring. Tekshirish:

```bash
./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude auth status
```

`"loggedIn": true` chiqsa — tayyor. (Eski `claude login` buyrug'i endi ishlatilmaydi — `claude auth login` yozing.)

> Serverni ishga tushirgandan keyin shu ishni brauzerdan ham qilish mumkin: [Hisoblar sahifasi](#11-hisoblar-sahifasi-ab), "Qayta ulash".

**B) API kalit bilan.** `.env` ga `ANTHROPIC_API_KEY=sk-ant-...` qo'shing, `claude auth login` kerak emas. Bu holda to'lov API tarifi bo'yicha bo'ladi.

## 5. Sinab ishga tushirish

```bash
npm start
```

Konsolda `... manzilida ishga tushdi` yozuvi chiqsa, server ishlayapti. Boshqa oynada tekshiring:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3210/login.html    # 200
```

To'xtatish: `Ctrl+C`. Keyingi qadamda uni doimiy ishlaydigan qilamiz.

**Brauzerdan ham sinab ko'rmoqchimisiz?** `HOST=127.0.0.1` bo'lgani uchun VPS IP manzili orqali ochilmaydi. O'z kompyuteringizdan SSH tunnel oching:

```bash
ssh -L 3210:127.0.0.1:3210 foydalanuvchi@VPS_IP
```

va brauzerda `http://localhost:3210` ni oching. Bu paytda `.env` dagi `PUBLIC_ORIGIN` ni vaqtincha bo'sh qoldiring (yoki `http://localhost:3210` deb yozing), aks holda chat (WebSocket) `Origin` tekshiruvidan o'tmaydi. HTTPS tayyor bo'lgach uni haqiqiy domen bilan almashtirasiz.

> `APP_PASSWORD` yo'q bo'lsa server shunday xato bilan to'xtaydi: *"APP_PASSWORD ko'rsatilmagan"* — `.env` fayli to'g'ri papkada ekanini tekshiring.

## 6. Doimiy ishlatish: PM2 (yoki systemd)

Terminalni yopsangiz yoki VPS qayta yonsa ham server ishlab turishi kerak.

### Variant 1: PM2 (tavsiya etiladi)

```bash
sudo npm install -g pm2
cd ~/claude-code-web
pm2 start server/index.js --name claude-web
pm2 save                      # joriy ro'yxatni saqlaydi
pm2 startup                   # chiqargan "sudo env PATH=... pm2 startup ..." qatorini nusxalab ishga tushiring
pm2 save
```

`pm2 startup` oxirida o'zi bitta `sudo ...` buyrug'ini chiqaradi — **uni nusxalab ishga tushirish shart**, aks holda VPS qayta yonganda server ko'tarilmaydi.

Kundalik buyruqlar:

```bash
pm2 list                                # holat
pm2 logs claude-web --lines 50          # loglar
pm2 restart claude-web --update-env     # kod yoki .env o'zgargandan keyin
```

### Variant 2: systemd

PM2 kerak bo'lmasa, tayyor shablon bor: [`deploy/claude-code-web.service`](deploy/claude-code-web.service).

```bash
which node       # ExecStart dagi yo'l shunga mos bo'lsin (odatda /usr/bin/node)
sudo cp deploy/claude-code-web.service /etc/systemd/system/
sudo nano /etc/systemd/system/claude-code-web.service   # USERNAME va yo'llarni to'g'rilang
sudo systemctl daemon-reload
sudo systemctl enable --now claude-code-web
sudo systemctl status claude-code-web
```

`User=` — 4-bo'limda `claude auth login` qilgan foydalanuvchingiz bo'lsin. Loglar: `journalctl -u claude-code-web -f`.

## 7. nginx + HTTPS (certbot)

Brauzer nginx'ga (80/443 port), nginx esa ilovaga (127.0.0.1:3210) ulanadi. Shablon: [`deploy/nginx.conf`](deploy/nginx.conf).

Avval domeningizning A yozuvi VPS IP manzilingizga qarab turganini tekshiring (`ping sizning-domeningiz.uz`).

```bash
sudo cp deploy/nginx.conf /etc/nginx/sites-available/claude-code-web
sudo nano /etc/nginx/sites-available/claude-code-web     # server_name qatoridagi DOMAIN so'zini o'z domeningizga almashtiring
sudo ln -s /etc/nginx/sites-available/claude-code-web /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

HTTPS sertifikatini bepul olish:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d sizning-domeningiz.uz
```

certbot nginx sozlamasiga HTTPS'ni o'zi qo'shadi va sertifikatni avtomatik yangilab turadi. Keyin `.env` dagi `PUBLIC_ORIGIN=https://sizning-domeningiz.uz` ekanini tekshirib, `pm2 restart claude-web --update-env` qiling va saytni oching.

> `/ws` bloki (WebSocket) shablonda bor — uni o'chirmang, aks holda chat ishlamaydi.

## 8. Firewall

Tashqariga faqat SSH va nginx ochiq bo'lsin, ilova porti (3210) esa yopiq qolsin:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

⚠️ `ufw enable` dan **oldin** `OpenSSH` ruxsat berilganiga ishonch hosil qiling, aks holda o'zingiz SSH'dan chiqib qolasiz.

## 9. fail2ban (tavsiya etiladi)

Parolni terib ko'ruvchi botlarni IP bo'yicha bloklaydi. Ilovaning o'zida ham cheklov bor (4 noto'g'ri urinish / 15 daqiqa, keyin `429`), fail2ban esa ikkinchi qatlam.

```bash
sudo apt install -y fail2ban
```

Filtr (`/etc/fail2ban/filter.d/claude-web-login.conf`):

```ini
[Definition]
failregex = ^<HOST> .* "POST /api/login HTTP/.*" 401
ignoreregex =
```

Jail (`/etc/fail2ban/jail.local` ichiga qo'shing):

```ini
[claude-web-login]
enabled  = true
port     = http,https
filter   = claude-web-login
logpath  = /var/log/nginx/access.log
maxretry = 5
findtime = 10m
bantime  = 24h
```

```bash
sudo systemctl restart fail2ban
sudo fail2ban-client status claude-web-login
```

**Muhim:** ilovaning o'z chegarasi (`LOGIN_MAX_FAILED`, standart 4) fail2ban'ning `maxretry` (5) qiymatidan **past** bo'lishi kerak. Ilova chegarada `401` emas, `429` qaytaradi, `429` esa fail2ban hisobiga kirmaydi. Shunda parolni adashib tergan egasi bloklanib qolmaydi, bot esa bloklanadi. `LOGIN_MAX_FAILED` ni oshirsangiz, `maxretry` ni ham oshiring.

O'zingiz bloklanib qolsangiz: boshqa IP'dan (yoki VPS konsolidan) `sudo fail2ban-client set claude-web-login unbanip <IP>`. `root` rejimida buni ilovaning ichidan ham qilish mumkin (pastga qarang).

## 10. INSTANCE_MODE: root va sandbox, farqi va xavfi

`.env` dagi `INSTANCE_MODE` ikki qiymatdan birini oladi. **U faqat ilovaning standart qiymatlarini o'zgartiradi, o'zi xavfsizlik chegarasi hosil qilmaydi.**

| | `root` | `sandbox` |
|---|---|---|
| Yangi suhbat ruxsat rejimi | **avto** (`acceptEdits`): fayl yozish/tahrirlash so'rovsiz, Bash esa ruxsat ro'yxati (allowlist) bo'yicha | **manual**: har bir o'zgarish ruxsat so'raydi |
| Favqulodda amallar (fail2ban'dan IP chiqarish, SSH holati, SSH'ga IP ruxsat) | yoqilgan | o'chirilgan |
| Mo'ljallangan | VPS egasi, butun serverni o'zi boshqaradi | kod yozish muhiti, boshqa odamlar yoki botlar yonida |

**Xavf (ikkala rejimda ham):**

- Claude **ilovani ishga tushirgan foydalanuvchi huquqi bilan** buyruq bajaradi. Ilova `root` bilan ishlasa, Claude butun VPS'ga to'liq kira oladi. Parolingizni bilgan odam ham shuni qila oladi.
- "Avto" rejimda xavfsiz deb topilgan buyruqlar (`ls`, `git status`, `npm test`...) so'rovsiz bajariladi. Ro'yxatda yo'q buyruq esa ruxsat so'raydi. Siyosat [`server/bashPolicy.js`](server/bashPolicy.js)da, testlar bilan qoplangan. Bu **filtr**, to'liq himoya emas: shell buyruqlarini regex bilan to'liq cheklab bo'lmaydi.
- Fayl brauzeri papkalarga kirishni qulay qiladi, lekin Bash'ni biror papkaga qamamaydi.

**Tavsiya:**

1. Shaxsiy VPS'ingizni o'zingiz boshqarsangiz — `root` mumkin, lekin ilovani **oddiy foydalanuvchi** bilan ishga tushirish xavfsizroq (kerak bo'lsa `sudo` bilan buyruq berasiz).
2. Haqiqiy izolyatsiya kerak bo'lsa (boshqalar uchun yoki xavfli ishlar uchun): **alohida tizim foydalanuvchisi** yarating (`sudo adduser claudeweb`), ilovani faqat shu nom bilan ishga tushiring, unga faqat o'z papkasiga huquq bering (fayl ruxsatlari/ACL), `INSTANCE_MODE=sandbox` qo'ying. Xotira/protsessor cheklovlari: [`docs/resurs-cheklovi.md`](docs/resurs-cheklovi.md).
3. Parol uzun va noyob bo'lsin, HTTPS va fail2ban bo'lsin.

Batafsil xavfsizlik hujjati: [`docs/xavfsizlik-tuzatishlari.md`](docs/xavfsizlik-tuzatishlari.md).

## 11. Hisoblar sahifasi (A/B)

Ikki Claude obunangiz bo'lsa (masalan biri limitga yetganda ikkinchisiga o'tish uchun), ularni ulab, bir tugma bilan almashtirishingiz mumkin.

Sahifa: **Sozlamalar → Claude hisoblari (A/B)** (`/accounts.html`).

- Har bir hisob uchun karta: kim ulangan, obuna turi, **5 soatlik va haftalik limit** foizi (yashil / sariq / qizil).
- **Qayta ulash** — hisobni ulash yoki tokeni eskirgan hisobni yangilash: ilova havola ko'rsatadi, uni brauzerda ochib tasdiqlaysiz, chiqqan kodni sahifadagi maydonga yopishtirasiz.
- **Shu hisobga o'tish** — faol hisobni almashtiradi. Ochiq sessiyalar yopiladi (band sessiyalar ish tugagach), keyingi xabar yangi hisob bilan ketadi.
- Almashtirish serverdagi `~/.claude` ni o'zgartiradi, ya'ni **shu foydalanuvchining terminaldagi `claude` ning o'ziga ham ta'sir qiladi**: ilova va terminal bir xil faol hisobni ishlatadi.
- Hisoblar `server/data/accounts/` ichida saqlanadi (ruxsat `600`). Token hech qachon brauzerga yuborilmaydi va logga yozilmaydi.
- Tokenning muddati o'tib ketgan bo'lsa sahifa "⚠️ eskirgan" deb ko'rsatadi, shu hisob uchun "Qayta ulash"ni bosing.

## 12. Telegram sozlamalari

Ixtiyoriy. Claude'ga chatda "buni Telegram'ga yubor" desangiz, u faylni/matnni sizga botingiz orqali yuboradi. Yuborish har safar ruxsat so'raydi.

1. Telegram'da **@BotFather**'ga yozing: `/newbot` → bot nomi → u sizga **bot tokenini** beradi.
2. O'zingizning **chat ID**ingizni biling (masalan **@userinfobot** ga yozib).
3. Yaratgan botingizga o'zingiz bitta xabar yozing (`/start`), aks holda u sizga yoza olmaydi.
4. Ilovada: **Sozlamalar → Telegram → Adminga yuborish**. Token va chat ID'ni kiriting, "Test" tugmasini bosing.

Token faqat serverda (`server/data/telegram.json`) saqlanadi va brauzerga qaytarilmaydi. Bot faqat **siz kiritgan chat ID** dan kelgan xabarlarni qabul qiladi, boshqalarni jimgina e'tiborsiz qoldiradi. Botga yuborgan fayllaringiz `<PROJECT_DIR>/fayl_telegram/` papkasiga tushadi.

## 13. Yangilash

```bash
cd ~/claude-code-web
git pull
npm install --omit=dev
pm2 restart claude-web --update-env       # systemd bo'lsa: sudo systemctl restart claude-code-web
```

`.env` va `server/data/` (hisoblar, suhbat tarixi, Telegram sozlamalari) git'da emas, yangilashda tegilmaydi. Katta yangilashdan oldin `server/data/` va `.env` nusxasini oling.

## 14. Testlar

```bash
npm test             # unit testlar
npm run test:e2e     # brauzer testlari (Playwright kerak, pastga qarang)
```

Oddiy testlar **haqiqiy Claude hisobiga, jonli kirish ma'lumotlariga va ishlab turgan saytga tegmaydi** — istalgan paytda xavfsiz ishga tushirish mumkin.

| Buyruq | Nima qiladi |
|---|---|
| `npm test` | Unit testlar. `test/helpers/unitGuard.js` har jarayonda `CLAUDE_CONFIG_DIR` ni vaqtinchalik papkaga qo'yadi va haqiqiy `~/.claude` yoki `server/data` ga har qanday fayl murojaatini `HIMOYA:` xatosi bilan to'xtatadi. Server modullari kerak bo'lsa, ular vaqtinchalik nusxadan soxta SDK bilan yuklanadi (`test/helpers/isolatedServer.js`). |
| `npm run test:e2e` | Brauzer/WebSocket testlari. Har to'plam `/tmp` da o'z vaqtinchalik serverini ochadi (`test/e2e/tempServer.js`): 3291–3298 portlar (3210/3211 taqiqlangan), tasodifiy soxta parol (`.env` dagi `APP_PASSWORD` ishlatilmaydi), `@anthropic-ai/claude-agent-sdk` o'rniga **soxta SDK** (`test/fakeSdk`). Server ishga tushishidan oldin va keyin tekshiriladi: haqiqiy `~/.claude` ko'rinib qolsa yoki soxta SDK yuklanmasa, test darhol `HIMOYA:` xatosi bilan to'xtaydi. |
| `RUN_LIVE=1 npm run test:live` | **Haqiqiy hisob bilan** bitta qisqa sinov. Ogohlantirish chiqaradi, `RUN_LIVE=1` siz ishlamaydi, token 10 daqiqadan kam qolgan bo'lsa boshlanmaydi. Claude'ga 1 ta xabar ketadi (limitdan sarflanadi). Faqat qo'lda; `npm test` va `test:e2e` uni hech qachon chaqirmaydi. |

**`test:e2e` uchun qo'shimcha:** Playwright va brauzer kerak (ilovaning o'z bog'liqligi emas, shuning uchun alohida o'rnatiladi):

```bash
npm install --no-save playwright-core
npx playwright-core install --with-deps chromium
```

Playwright boshqa papkada turgan bo'lsa, `PLAYWRIGHT_CORE=/yo'l/playwright-core` o'zgaruvchisini bering. Skrinshotlar `SHOTS_DIR` (standart `/tmp/...`) ga saqlanadi. Soxta SDK kechikishlarini `FAKE_SDK_FIRST_MS`, `FAKE_SDK_CHUNK_MS`, `FAKE_SDK_CHUNK_CHARS` bilan sozlash mumkin.

## 15. Muammo bo'lsa

**`APP_PASSWORD ko'rsatilmagan` deb to'xtaydi.**
`.env` yo'q yoki ilova boshqa papkadan ishga tushirilgan. `cp .env.example .env` qiling va serverni loyiha papkasidan ishga tushiring. PM2/systemd'da `WorkingDirectory` loyiha papkasi bo'lsin.

**Chatda "native binary ... failed to launch" xatosi.**
Ko'pincha `PROJECT_DIR` dagi papka mavjud emas. `mkdir -p` bilan yarating. Boshqa sabab: `node_modules` to'liq o'rnatilmagan (`npm install --omit=dev` ni qayta bajaring) yoki VPS arxitekturasiga mos SDK paketi yo'q (`ls node_modules/@anthropic-ai`).

**`npm install` dan keyin `Cannot find module 'node:path'`.**
Eski Node (v12 kabi) ishlatilayapti. `node -v` bilan tekshiring, 20+ bo'lishi shart. nvm ishlatsangiz, `npm`/`pm2` ni ham shu node bilan chaqiring (`PATH` da nvm'ning `bin` papkasi birinchi tursin).

**Sayt ochilmaydi (502 Bad Gateway).**
Ilova ishlamayapti yoki port mos emas. `pm2 list` / `pm2 logs claude-web`, va `.env` dagi `PORT` nginx'dagi `proxy_pass` porti bilan bir xilligini tekshiring.

**Login sahifasi ochiladi, lekin chat "ulanmoqda..." da qotib qoladi.**
Odatda WebSocket muammosi: (1) nginx'da `/ws` bloki yo'q yoki `Upgrade` sarlavhalari o'chirilgan; (2) `PUBLIC_ORIGIN` saytning haqiqiy manzili bilan bir xil emas (`https://` va oxirida `/` siz yozing).

**Kirgandan keyin darhol chiqib ketaveradi.**
`TRUST_PROXY=1` bo'lmasa (nginx orqasida) yoki `SESSION_SECRET` bo'sh bo'lsa, shunday bo'ladi. Ikkalasini ham to'ldirib, `pm2 restart claude-web --update-env` qiling.

**`429 Juda ko'p urinish`.**
Parol 4 marta noto'g'ri kiritilgan, 15 daqiqa kuting. Bu normal himoya.

**Claude javob bermaydi, "401" yoki "Invalid authentication".**
Kirish tokeni eskirgan yoki yo'q. `claude auth status` ni tekshiring; kerak bo'lsa `claude auth login` ni qayta bajaring yoki [Hisoblar sahifasi](#11-hisoblar-sahifasi-ab)dan "Qayta ulash"ni bosing.

**Limit tugadi.**
Ikkinchi hisob ulangan bo'lsa, Hisoblar sahifasidan unga o'ting. Yo'q bo'lsa — limit tiklanishini kuting (sahifada vaqti ko'rsatiladi).

**Xotira yetmayapti / server o'zi o'chib qoladi.**
`.env` da `MAX_SESSIONS` ni kamaytiring (masalan 2) va `SESSION_IDLE_MINUTES` ni qisqartiring. Qo'shimcha: [`docs/resurs-cheklovi.md`](docs/resurs-cheklovi.md).

**O'zim fail2ban'dan bloklanib qoldim.**
Boshqa IP/VPS konsolidan: `sudo fail2ban-client set claude-web-login unbanip <IP>`.

**pm2 buyrug'i "command not found".**
`sudo npm install -g pm2` ni bajaring. nvm ishlatsangiz, pm2 ham shu node bilan o'rnatilgan bo'lishi kerak.

**Ishdan chiqqan xato logi qayerda?**
PM2: `pm2 logs claude-web --err --lines 100` (fayllar `~/.pm2/logs/`). systemd: `journalctl -u claude-code-web -n 100`. Ilovaning o'z hodisalar jurnali: `server/data/audit.log`.

## 16. Loyiha tuzilishi

```
server/        — Express + WebSocket server (index.js), Claude Agent SDK bilan ishlash, xavfsizlik (auth, bashPolicy)
public/        — mobil-qulay interfeys (oddiy HTML/CSS/JS, PWA), tashqi CDN yo'q
deploy/        — nginx va systemd shablonlari, resurs cheklovi sozlamalari
docs/          — xavfsizlik va resurs cheklovi hujjatlari
test/          — unit va e2e testlar, soxta SDK
.env.example   — sozlamalar namunasi
CLAUDE.public.md — loyiha qoidalari shabloni (o'z CLAUDE.md fayliga asos qilib oling)
```
