const test = require('node:test');
const assert = require('node:assert');
const { buildCommandList } = require('../server/slashCommands');

const info = [
  { name: 'review', description: 'Kodni ko\'rib chiqadi', argumentHint: '<pr>' },
  { name: 'compact', description: 'Suhbatni siqadi', argumentHint: '' },
  { name: 'pdf', description: 'PDF bilan ishlash', argumentHint: '' },
  { name: '__internal', description: 'ichki', argumentHint: '' },
];

test('init yo\'q: ro\'yxat supportedCommands\'dan, ichki buyruqlarsiz', () => {
  const list = buildCommandList(null, info, []);
  assert.deepStrictEqual(list.map((c) => c.name), ['compact', 'pdf', 'review']);
  assert.ok(list.every((c) => c.kind === 'command'));
  assert.strictEqual(list.find((c) => c.name === 'review').argumentHint, '<pr>');
});

test('init bor: skills/slash_commands asosiy manba, tavsif supportedCommands\'dan', () => {
  const list = buildCommandList({ skills: ['pdf'], slash_commands: ['/compact', 'review', 'pdf', 'yangi'] }, info, []);
  assert.deepStrictEqual(list.map((c) => [c.name, c.kind]), [
    ['pdf', 'skill'], ['compact', 'command'], ['review', 'command'], ['yangi', 'command'],
  ]);
  assert.strictEqual(list[0].description, 'PDF bilan ishlash');
  assert.strictEqual(list[3].description, '');
});

test('init kelmaganda oldingi init\'dagi skill nomlari turini beradi', () => {
  const list = buildCommandList(null, info, ['pdf']);
  assert.strictEqual(list[0].name, 'pdf');
  assert.strictEqual(list[0].kind, 'skill');
});

test('uzun tavsif qisqartiriladi, noto\'g\'ri kirish yiqitmaydi', () => {
  const list = buildCommandList(null, [{ name: 'x', description: 'a'.repeat(500) }, null, {}], null);
  assert.strictEqual(list.length, 1);
  assert.ok(list[0].description.length <= 240);
  assert.deepStrictEqual(buildCommandList({}, null, null), []);
});
