'use strict';
// Soxta `@anthropic-ai/claude-agent-sdk` — FAQAT testlar uchun.
//
// Haqiqiy Claude'ga, `claude` CLI'ga yoki credentials fayllariga hech qachon
// murojaat qilmaydi. `test/e2e/tempServer.js` va `test/helpers/isolatedServer.js`
// vaqtinchalik server nusxasining `node_modules/@anthropic-ai/claude-agent-sdk`
// joyiga shu papkani qo'yadi — server kodi o'zgarmaydi, u odatdagidek
// `require('@anthropic-ai/claude-agent-sdk')` qiladi.
//
// Xatti-harakat (haqiqiy SDK'ga o'xshatilgan, sessionManager ishlatadigan qismi):
//   - birinchi xabarda `system:init` (skills, slash_commands);
//   - har bir xabarga javob: `message_start` + matn bo'laklari
//     (`content_block_delta`), yakuniy `assistant`, so'ng `result`;
//   - xabarda `TOOL:<Nom>:<buyruq>` bo'lsa — avval `tool_use`, `canUseTool`
//     orqali ruxsat so'raladi, keyin `tool_result` (soxta chiqish);
//   - javob matni: "1 dan 40 gacha" -> 1..40 so'z bilan (streaming testi);
//     aks holda xabardagi birinchi '...' ichidagi so'z; bo'lmasa "ok".
//
// Kechikishlar env bilan sozlanadi (ms):
//   FAKE_SDK_FIRST_MS   — xabar olingandan birinchi bo'lakkacha (standart 1200)
//   FAKE_SDK_CHUNK_MS   — bo'laklar orasida (standart 30)
//   FAKE_SDK_CHUNK_CHARS — bitta bo'lakdagi belgilar soni (standart 12)
const crypto = require('crypto');

function envNum(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : def;
}
const FIRST_MS = envNum('FAKE_SDK_FIRST_MS', 1200);
const CHUNK_MS = envNum('FAKE_SDK_CHUNK_MS', 30);
const CHUNK_CHARS = Math.max(1, envNum('FAKE_SDK_CHUNK_CHARS', 12));

const SKILLS = ['pdf', 'docx', 'xlsx'];
const COMMANDS = [
  { name: 'compact', description: 'Suhbatni qisqacha xulosaga aylantirish', argumentHint: '<ixtiyoriy ko\'rsatma>' },
  { name: 'context', description: 'Kontekst hajmi', argumentHint: '' },
  { name: 'cost', description: 'Sarf', argumentHint: '' },
  { name: 'init', description: 'CLAUDE.md yaratish', argumentHint: '' },
  { name: 'review', description: 'Kod ko\'rib chiqish', argumentHint: '' },
  { name: 'security-review', description: 'Xavfsizlik tekshiruvi', argumentHint: '' },
  { name: 'pdf', description: 'PDF bilan ishlash (skill)', argumentHint: '' },
  { name: 'docx', description: 'Word hujjatlari (skill)', argumentHint: '' },
  { name: 'xlsx', description: 'Jadvallar (skill)', argumentHint: '' },
];

const ONES = ['', 'bir', 'ikki', 'uch', "to'rt", 'besh', 'olti', 'yetti', 'sakkiz', "to'qqiz"];
const TENS = ['', "o'n", 'yigirma', "o'ttiz", 'qirq'];
function uzNumber(n) {
  const t = Math.floor(n / 10);
  const o = n % 10;
  return [TENS[t], ONES[o]].filter(Boolean).join(' ');
}
function numbersReply() {
  const lines = [];
  for (let i = 1; i <= 40; i += 1) lines.push(`${i} — ${uzNumber(i)}`);
  return lines.join('\n');
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
}

// "RICH" — bitta navbatda: matn -> tool -> markdown (jadval + kod bloki).
const RICH_TEXT = [
  'Natija:',
  '',
  '| Nom | Narx | Soni |',
  '|:----|-----:|:----:|',
  '| olma | 1200 | 3 |',
  '| nok | 2500 | 12 |',
  '',
  '```js',
  'const a = 1;',
  'function f(x) { return x + a; }',
  '```',
].join('\n');

function planFor(text) {
  if (/\bRICH\b/.test(text)) {
    return { preText: 'Avval jadval va kodni tayyorlayman.', tool: { name: 'Bash', command: 'echo salom' }, text: RICH_TEXT };
  }
  if (/1 dan 40 gacha/.test(text)) return { text: numbersReply() };
  const tool = text.match(/TOOL:([A-Za-z]+):([^\n]+)/);
  if (tool) return { tool: { name: tool[1], command: tool[2].trim() }, text: 'Bajarildi.' };
  const quoted = text.match(/'([^'\n]{1,40})'/);
  return { text: quoted ? quoted[1] : 'ok' };
}

const rid = (p) => `${p}_fake_${crypto.randomBytes(6).toString('hex')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function query({ prompt, options = {} } = {}) {
  const sessionId = options.resume || crypto.randomUUID();
  const out = [];
  let wake = null;
  let closed = false;
  let interrupted = false;
  let initSent = false;

  const notify = () => { if (wake) { const w = wake; wake = null; w(); } };
  const push = (m) => { if (closed) return; out.push({ ...m, session_id: sessionId }); notify(); };

  async function respond(msg) {
    interrupted = false;
    const t0 = Date.now();
    const plan = planFor(textOf(msg && msg.message && msg.message.content));
    await sleep(FIRST_MS);
    if (closed) return;
    if (plan.preText) {
      push({ type: 'assistant', parent_tool_use_id: null, message: { id: rid('msg'), role: 'assistant', content: [{ type: 'text', text: plan.preText }] } });
    }
    if (plan.tool) {
      const id = rid('toolu');
      const input = { command: plan.tool.command, description: 'soxta tool chaqiruvi' };
      push({ type: 'assistant', parent_tool_use_id: null, message: { id: rid('msg'), role: 'assistant', content: [{ type: 'tool_use', id, name: plan.tool.name, input }] } });
      let decision = { behavior: 'allow' };
      if (typeof options.canUseTool === 'function') {
        try {
          decision = await options.canUseTool(plan.tool.name, input, { signal: new AbortController().signal, toolUseID: id, suggestions: [] });
        } catch (err) {
          decision = { behavior: 'deny', message: String(err && err.message) };
        }
      }
      if (closed) return;
      const allowed = !!decision && decision.behavior === 'allow';
      push({
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: !allowed, content: allowed ? `soxta natija: ${input.command}` : (decision && decision.message) || 'rad etildi' }] },
      });
    }
    const mid = rid('msg');
    push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id: mid } } });
    for (let i = 0; i < plan.text.length; i += CHUNK_CHARS) {
      if (closed || interrupted) break;
      push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: plan.text.slice(i, i + CHUNK_CHARS) } } });
      await sleep(CHUNK_MS);
    }
    if (closed) return;
    if (!interrupted) {
      push({ type: 'assistant', parent_tool_use_id: null, message: { id: mid, role: 'assistant', content: [{ type: 'text', text: plan.text }] } });
    }
    push({
      type: 'result',
      subtype: interrupted ? 'error_during_execution' : 'success',
      is_error: interrupted,
      ...(interrupted ? { errors: ['interrupted'] } : {}),
      num_turns: 1,
      duration_ms: Date.now() - t0,
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
  }

  // Xabarlar ketma-ket (haqiqiy SDK kabi bittadan) qayta ishlanadi.
  (async () => {
    for await (const msg of prompt) {
      if (closed) return;
      if (!initSent) {
        initSent = true;
        push({ type: 'system', subtype: 'init', cwd: options.cwd || process.cwd(), model: 'soxta-model', skills: SKILLS.slice(), slash_commands: COMMANDS.map((c) => c.name), tools: ['Bash', 'Read', 'Edit', 'Write'] });
      }
      await respond(msg);
    }
  })().catch(() => { /* prompt oqimi yopildi */ });

  async function* iterate() {
    while (true) {
      if (closed) return;
      if (out.length) { yield out.shift(); continue; }
      await new Promise((r) => { wake = r; });
    }
  }
  const q = iterate();
  return Object.assign(q, {
    async interrupt() { interrupted = true; },
    close() { closed = true; notify(); },
    async setPermissionMode() {},
    async setModel() {},
    async supportedCommands() { return COMMANDS.map((c) => ({ ...c })); },
    async supportedModels() { return []; },
    async mcpServerStatus() { return []; },
    async usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET() {
      return { session: { total_cost_usd: 0 }, subscription_type: null, rate_limits_available: false, rate_limits: null };
    },
  });
}

function createSdkMcpServer(opts = {}) {
  return { type: 'sdk', name: opts.name || 'soxta', instance: { fake: true } };
}

function tool(name, description, inputSchema, handler) {
  return { name, description, inputSchema, handler };
}

module.exports = { query, createSdkMcpServer, tool, FAKE_SDK: true };
