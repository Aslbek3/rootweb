// "/" menyusi uchun skill va slash buyruqlar ro'yxati.
//
// Manbalar (sdk.d.ts, @anthropic-ai/claude-agent-sdk 0.3.226):
//  - `SDKSystemMessage` (type:'system', subtype:'init') — `skills: string[]`
//    va `slash_commands: string[]`. Bu ASOSIY manba: qaysi nom skill, qaysi
//    oddiy buyruq ekanini faqat shu aytadi. LEKIN init xabari faqat birinchi
//    foydalanuvchi xabari yuborilgandan keyin keladi (VPS'da tekshirilgan).
//  - `Query.supportedCommands(): SlashCommand[]` ({name, description,
//    argumentHint, aliases?}) — sessiya ochilishi bilan ~1.5s da javob
//    beradi. Undan tavsiflar olinadi va init kelguncha ro'yxat shundan
//    tuziladi, shunda menyu yangi ochilgan loyihada ham bo'sh turmaydi.
//  - `SDKCommandsChangedMessage` (subtype:'commands_changed') — sessiya
//    o'rtasida yangilangan to'liq ro'yxat (tavsiflar bilan).
//
// Toza funksiya (holat yo'q) — `test/slashCommands.test.js`.

const MAX_DESC = 240;

function cleanName(n) {
  return String(n == null ? '' : n).trim().replace(/^\/+/, '');
}

// `init` — {skills, slash_commands} yoki null (hali kelmagan).
// `info`  — SlashCommand[] (supportedCommands / commands_changed) yoki null.
// `knownSkills` — init kelmaganda turini taxmin qilish uchun avvalgi
//   (shu server jarayonidagi) init'dan ma'lum skill nomlari.
function buildCommandList(init, info, knownSkills) {
  const infoMap = new Map();
  for (const c of Array.isArray(info) ? info : []) {
    const name = cleanName(c && c.name);
    if (name) infoMap.set(name, c);
  }
  let names;
  let skillSet;
  if (init) {
    const skills = (Array.isArray(init.skills) ? init.skills : []).map(cleanName).filter(Boolean);
    const slash = (Array.isArray(init.slash_commands) ? init.slash_commands : []).map(cleanName).filter(Boolean);
    skillSet = new Set(skills);
    names = [...new Set([...slash, ...skills])];
  } else {
    skillSet = new Set(knownSkills || []);
    names = [...infoMap.keys()];
  }
  const list = [];
  for (const name of names) {
    // `__` bilan boshlanadigan nomlar — CLI'ning ichki buyruqlari.
    if (name.startsWith('__')) continue;
    const c = infoMap.get(name) || {};
    const desc = typeof c.description === 'string' ? c.description.trim() : '';
    list.push({
      name,
      kind: skillSet.has(name) ? 'skill' : 'command',
      description: desc.length > MAX_DESC ? `${desc.slice(0, MAX_DESC - 1)}…` : desc,
      argumentHint: typeof c.argumentHint === 'string' ? c.argumentHint : '',
    });
  }
  // Skill'lar birinchi (ular foydalanuvchining o'zi o'rnatganlari), keyin
  // buyruqlar; har guruh ichida alifbo tartibida.
  list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : (a.kind === 'skill' ? -1 : 1)));
  return list;
}

module.exports = { buildCommandList, cleanName };
