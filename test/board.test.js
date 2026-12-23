const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createBoard } = require('../src/board');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const logs = [];
  return { dir, logs, file: path.join(dir, 'board.json'), backups: path.join(dir, 'backups'), open: () => createBoard(dir, (m) => logs.push(m)) };
}
const col = (c) => (e) => { e.column = c; };

test('sin archivo empieza vacío y guarda el primer cambio', (t) => {
  const x = setup(t);
  assert.deepEqual(x.open().read(), { sessions: {} });
  x.open().update('a', col('terminada'));
  assert.equal(x.open().read().sessions.a.column, 'terminada');
  assert.deepEqual(x.logs, []);
});

test('dos servidores abiertos conservan los cambios de ambos', (t) => {
  const x = setup(t);
  const one = x.open();
  const two = x.open();
  one.read();
  two.read();
  one.update('a', col('terminada'));
  two.update('b', col('olvidada'));
  one.update('c', col('activa'));
  for (const b of [one, two]) assert.deepEqual(Object.keys(b.read().sessions), ['a', 'b', 'c']);
});

test('un archivo dañado se aparta y se recupera del respaldo', (t) => {
  const x = setup(t);
  x.open().update('a', col('terminada'));
  x.open().update('b', col('olvidada'));
  fs.writeFileSync(x.file, '{"sessions": {"a"');
  const b = x.open();
  assert.deepEqual(Object.keys(b.read().sessions), ['a']); // la versión anterior al último cambio
  b.update('c', col('activa'));
  assert.deepEqual(Object.keys(x.open().read().sessions), ['a', 'c']);
  const aside = fs.readdirSync(x.dir).find((f) => f.startsWith('board-danado-'));
  assert.equal(fs.readFileSync(path.join(x.dir, aside), 'utf8'), '{"sessions": {"a"');
  assert.equal(x.logs.length, 1);
});

test('si el respaldo anterior tampoco sirve, usa el del día', (t) => {
  const x = setup(t);
  x.open().update('a', col('terminada'));
  x.open().update('b', col('olvidada'));
  fs.writeFileSync(x.file, '');
  fs.writeFileSync(path.join(x.backups, 'anterior.json'), 'null');
  assert.deepEqual(Object.keys(x.open().read().sessions), ['a']);
});

test('JSON válido con otra forma también cuenta como dañado', (t) => {
  const x = setup(t);
  for (const bad of ['null', '[]', '{}', '{"sessions":[]}']) {
    fs.writeFileSync(x.file, bad);
    assert.deepEqual(x.open().read(), { sessions: {} });
  }
  assert.equal(x.logs.length, 4);
});

test('un archivo borrado se recupera del respaldo', (t) => {
  const x = setup(t);
  x.open().update('a', col('terminada'));
  x.open().update('b', col('olvidada'));
  fs.unlinkSync(x.file);
  assert.deepEqual(Object.keys(x.open().read().sessions), ['a']);
});

test('un error de lectura no se toma como vacío', (t) => {
  const x = setup(t);
  fs.mkdirSync(x.file); // leer una carpeta da EISDIR
  assert.throws(() => x.open().read(), { code: 'EISDIR' });
  assert.throws(() => x.open().update('a', col('activa')), { code: 'EISDIR' });
});

test('guarda como máximo 14 respaldos diarios', (t) => {
  const x = setup(t);
  x.open().update('a', col('activa'));
  fs.mkdirSync(x.backups, { recursive: true });
  for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(x.backups, `board-2020-01-${String(i).padStart(2, '0')}.json`), '{"sessions":{}}');
  x.open().update('b', col('activa'));
  const left = fs.readdirSync(x.backups).filter((f) => f.startsWith('board-')).sort();
  assert.equal(left.length, 14);
  assert.equal(left[0], 'board-2020-01-08.json');
  assert.ok(!fs.readdirSync(x.dir).concat(fs.readdirSync(x.backups)).some((f) => f.endsWith('.tmp')));
});

test('procesos distintos escribiendo a la vez no pierden cambios', async (t) => {
  const x = setup(t);
  const code = `const b = require(${JSON.stringify(require.resolve('../src/board'))}).createBoard(process.argv[1]);
    for (let i = 0; i < 25; i++) b.update(process.argv[2] + i, (e) => { e.notes = 'x'; });`;
  const codes = await Promise.all(['a', 'b', 'c'].map((n) => new Promise((resolve) => {
    spawn(process.execPath, ['-e', code, x.dir, n], { stdio: 'inherit' }).on('close', resolve);
  })));
  assert.deepEqual(codes, [0, 0, 0]);
  assert.equal(Object.keys(x.open().read().sessions).length, 75);
});

test('un candado abandonado no bloquea para siempre', (t) => {
  const x = setup(t);
  const lock = path.join(x.dir, 'board.lock');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  x.open().update('a', col('activa'));
  assert.equal(x.open().read().sessions.a.column, 'activa');
  assert.ok(!fs.existsSync(lock));
});
