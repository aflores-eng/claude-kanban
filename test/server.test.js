const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ID = '11111111-1111-4111-8111-111111111111';
const PORT = 20000 + (process.pid % 20000);
const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000).toISOString();

// Servidor real con una sesión inventada y su propia carpeta de datos.
async function start(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-server-'));
  const file = path.join(base, 'projects', 'x', `${ID}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const say = (h) => fs.appendFileSync(file, JSON.stringify({ type: 'user', uuid: String(h), cwd: base, timestamp: hoursAgo(h), message: { role: 'user', content: 'hola' } }) + '\n');
  say(5);
  const child = spawn(process.execPath, [path.join(__dirname, '../src/server.js')], { env: { ...process.env, PORT, CLAUDE_PROJECTS_DIR: path.join(base, 'projects'), KANBAN_DATA_DIR: path.join(base, 'data') } });
  t.after(() => { child.kill(); fs.rmSync(base, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('el servidor no arrancó'))); });
  const url = `http://127.0.0.1:${PORT}/api/sessions`;
  return {
    say,
    get: async () => (await (await fetch(url)).json()).sessions[0],
    post: async (body) => (await fetch(`${url}/${ID}`, { method: 'POST', body: JSON.stringify(body) })).status,
  };
}

test('mover, deshacer y vencer una columna puesta a mano', async (t) => {
  const s = await start(t);
  const see = async () => { const { column, manual, columnAt } = await s.get(); return { column, manual, columnAt }; };
  assert.deepEqual(await see(), { column: 'esperando', manual: false, columnAt: null });

  // Estaba en automático: deshacer la regresa a su regla.
  await s.post({ column: 'terminada' });
  assert.equal((await see()).column, 'terminada');
  await s.post({ column: null });
  assert.deepEqual(await see(), { column: 'esperando', manual: false, columnAt: null });

  // Estaba puesta a mano: deshacer conserva la fecha que tenía.
  const at = hoursAgo(4);
  await s.post({ column: 'olvidada', columnAt: at });
  await s.post({ column: 'terminada' });
  assert.notEqual((await see()).columnAt, at);
  await s.post({ column: 'olvidada', columnAt: at });
  assert.deepEqual(await see(), { column: 'olvidada', manual: true, columnAt: at });

  // Hubo actividad después de esa fecha, así que manda la regla automática.
  s.say(3);
  assert.deepEqual(await see(), { column: 'esperando', manual: false, columnAt: null });

  // Una fecha futura o inválida no deja la tarjeta fija para siempre.
  for (const bad of [hoursAgo(-48), 'x', null]) {
    await s.post({ column: 'terminada', columnAt: bad });
    assert.ok(Date.parse((await see()).columnAt) <= Date.now());
  }
  assert.equal(await s.post({ column: 'otra' }), 400);
});
