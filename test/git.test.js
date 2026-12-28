const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { gitInfo, projectOf } = require('../src/git.js');

function repo(t, name = 'mi-repo') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-git-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, name);
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe' });
  fs.mkdirSync(path.join(dir, 'api'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'api', 'a.txt'), 'a');
  git(dir, 'init', '-q');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'uno');
  return { base, dir, git };
}
const of = async (cwd) => projectOf(cwd, await gitInfo(cwd));

test('el repositorio y sus subcarpetas son el mismo proyecto', async (t) => {
  const { dir } = repo(t);
  assert.deepEqual(await of(dir), { project: 'mi-repo', worktree: null });
  assert.deepEqual(await of(path.join(dir, 'api')), { project: 'mi-repo', worktree: null });
});

test('un worktree pertenece a su repositorio, esté donde esté', async (t) => {
  const { base, dir, git } = repo(t);
  const inside = path.join(dir, '.claude', 'worktrees', 'tarea-1');
  const outside = path.join(base, 'otro-lado');
  git(dir, 'worktree', 'add', '-q', '-b', 'uno', inside);
  git(dir, 'worktree', 'add', '-q', '-b', 'dos', outside);
  assert.deepEqual(await of(inside), { project: 'mi-repo', worktree: 'tarea-1' });
  assert.deepEqual(await of(path.join(inside, 'api')), { project: 'mi-repo', worktree: 'tarea-1' });
  assert.deepEqual(await of(outside), { project: 'mi-repo', worktree: 'otro-lado' });
});

test('un submódulo es un proyecto aparte', async (t) => {
  const lib = repo(t, 'libreria');
  const { dir, git } = repo(t);
  git(dir, 'submodule', '--quiet', 'add', lib.dir, 'libreria');
  assert.deepEqual(await of(path.join(dir, 'libreria')), { project: 'libreria', worktree: null });
});

test('un worktree borrado se reconoce por su ruta', async () => {
  assert.deepEqual(await of('/no/existe/mi-repo/.claude/worktrees/tarea-1/api'), { project: 'mi-repo', worktree: 'tarea-1' });
  assert.deepEqual(await of('/no/existe/mi-repo'), { project: 'mi-repo', worktree: null });
});

test('sin git ni carpeta', async (t) => {
  const { base } = repo(t);
  assert.deepEqual(await of(base), { project: path.basename(base), worktree: null });
  assert.equal((await of(null)).project, 'Desconocido');
  assert.equal((await of('/x/Application Support/Claude/scratch-workspaces/a/b')).project, 'Sin carpeta');
});
