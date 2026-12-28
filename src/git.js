// Info de git de la carpeta de una sesión, y a qué proyecto pertenece.
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const cache = new Map(); // cwd -> { at, info }
function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 3000 }, (err, stdout) => resolve(err ? null : stdout.trim()));
  });
}

async function gitInfo(cwd) {
  if (!cwd) return null;
  const c = cache.get(cwd);
  if (c && Date.now() - c.at < 60_000) return c.info;
  let info = null;
  if (fs.existsSync(cwd)) {
    const top = await git(cwd, ['rev-parse', '--show-toplevel']);
    if (top) {
      const [branch, status, remote, common] = await Promise.all([
        git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
        git(cwd, ['status', '--porcelain']),
        git(cwd, ['remote', 'get-url', 'origin']),
        git(cwd, ['rev-parse', '--git-common-dir']),
      ]);
      // Los worktrees comparten el .git del repositorio principal. En un submódulo la carpeta
      // común está en .git/modules/…, así que cuenta como repositorio aparte.
      const shared = common ? path.resolve(cwd, common) : null;
      info = {
        root: top,
        main: shared && path.basename(shared) === '.git' ? path.dirname(shared) : top,
        branch,
        dirty: status ? status.split('\n').filter(Boolean).length : 0,
        remote: remote ? remote.replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '') : null,
      };
    } else {
      info = { root: null };
    }
  } else {
    info = { missing: true };
  }
  cache.set(cwd, { at: Date.now(), info });
  return info;
}

// Los worktrees de Claude viven en <repo>/.claude/worktrees/<nombre>; la ruta basta aunque ya no existan.
const CLAUDE_WORKTREE = /^(.+?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)/;

// Un worktree o una subcarpeta cuentan como parte de su repositorio.
function projectOf(cwd, info) {
  if (!cwd) return { project: 'Desconocido', worktree: null };
  if (cwd.includes('/Application Support/Claude/scratch-workspaces/')) return { project: 'Sin carpeta', worktree: null };
  const m = cwd.match(CLAUDE_WORKTREE);
  if (info && info.main) {
    // realpath: en macOS git puede devolver una ruta sin enlaces simbólicos y la otra con ellos.
    const linked = real(info.root) !== real(info.main);
    return { project: path.basename(info.main), worktree: linked ? path.basename(info.root) : m ? m[2] : null };
  }
  if (m) return { project: path.basename(m[1]), worktree: m[2] };
  return { project: path.basename(cwd), worktree: null };
}
function real(p) {
  try { return fs.realpathSync(p); } catch { return p; }
}

module.exports = { gitInfo, projectOf };
