// `claude` CLI binari: SDK bilan keladigan platforma paketi (`@anthropic-ai`
// ichida), topilmasa PATH'dagi `claude`. Avval `authManager.js` ichida edi —
// endi `accounts.js` (auth status) ham ishlatadi.
//
// Avval bu yo'l `claude-agent-sdk-linux-x64` deb qattiq yozilgan edi — arm64
// VPS'da yoki SDK binarni boshqa joyga qo'yganda ishlamay qolardi.
// ⚠️ Faqat bajariladigan faylni olamiz: masalan `...-linux-x64-musl` papkasi
// mavjud bo'lishi, lekin ichida binar bo'lmasligi mumkin (VPS'da shunday).
const fs = require('fs');
const path = require('path');

function resolveClaudeBin() {
  const scope = path.join(__dirname, '..', 'node_modules', '@anthropic-ai');
  try {
    for (const dir of fs.readdirSync(scope)) {
      if (!dir.startsWith('claude-agent-sdk-')) continue;
      const candidate = path.join(scope, dir, 'claude');
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch { /* bu papkada binar yo'q — keyingisi */ }
    }
  } catch { /* node_modules yo'q bo'lsa pastdagi zaxiraga tushamiz */ }
  return 'claude';
}

module.exports = { resolveClaudeBin };
