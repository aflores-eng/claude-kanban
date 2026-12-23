const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findWaiting } = require('../public/waiting');

const now = Date.parse('2026-01-01T12:00:00Z');
const s = (column, turnId, extra) => ({ id: 'a', column, turnId, updated: new Date(now).toISOString(), ...extra });
function step(before, after) {
  const { next } = findWaiting(null, before, { now });
  return findWaiting(next, after, { now }).found.map((f) => f.reason);
}

test('la primera lectura no avisa', () => {
  assert.deepEqual(findWaiting(null, [s('esperando', 't1')], { now }).found, []);
});
test('avisa al terminar un turno, una sola vez', () => {
  assert.deepEqual(step([s('activa', 't1')], [s('esperando', 't2')]), ['termino']);
  assert.deepEqual(step([s('esperando', 't2')], [s('esperando', 't2')]), []);
});
test('avisa aunque el turno empiece y termine entre dos lecturas', () => {
  assert.deepEqual(step([s('esperando', 't1')], [s('esperando', 't2')]), ['termino']);
});
test('distingue preguntas e inactividad', () => {
  assert.deepEqual(step([s('activa', 't1')], [s('esperando', 'q1', { asking: true })]), ['pregunta']);
  assert.deepEqual(step([s('activa', 't1')], [s('esperando', 't1')]), ['inactiva']);
});
test('no avisa si la moviste a mano ni al pasar a otra columna', () => {
  assert.deepEqual(step([s('activa', 't1')], [s('esperando', 't1', { manual: true })]), []);
  assert.deepEqual(step([s('esperando', 't1')], [s('olvidada', 't1')]), []);
});
test('una sesión nueva avisa solo si es reciente', () => {
  assert.deepEqual(step([], [s('esperando', 't1')]), ['termino']);
  assert.deepEqual(step([], [s('esperando', 't1', { updated: new Date(now - 3600_000).toISOString() })]), []);
});

test('el lector detecta fin de turno y preguntas sin contestar', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.CLAUDE_PROJECTS_DIR = dir;
  const { scanAll } = require('../src/scanner');
  fs.mkdirSync(path.join(dir, 'p'));
  const file = path.join(dir, 'p', '00000000-0000-4000-8000-000000000000.jsonl');
  const lines = [];
  const add = (type, message) => {
    lines.push(JSON.stringify({ type, timestamp: new Date(now + lines.length * 1000).toISOString(), cwd: dir, message }));
    fs.writeFileSync(file, lines.join('\n'));
    const x = scanAll()[0];
    return [x.turnId, x.askId];
  };
  assert.deepEqual(add('user', { content: 'hola' }), [null, null]);
  assert.deepEqual(add('assistant', { id: 'm1', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'b1', name: 'Bash' }] }), [null, null]);
  assert.deepEqual(add('assistant', { id: 'm2', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion' }] }), ['q1', 'q1']);
  assert.deepEqual(add('user', { content: [{ type: 'tool_result', tool_use_id: 'b1' }] }), ['q1', 'q1']);
  assert.deepEqual(add('user', { content: [{ type: 'tool_result', tool_use_id: 'q1' }] }), ['q1', null]);
  assert.deepEqual(add('assistant', { id: 'm3', stop_reason: 'end_turn', content: [{ type: 'text', text: 'listo' }] }), ['m3', null]);
});
