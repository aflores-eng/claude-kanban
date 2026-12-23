// Servidor local del tablero. Sin dependencias: solo Node >= 18.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { scanAll, PROJECTS_DIR, UUID_RE } = require('./scanner');
const { createBoard } = require('./board');

const PORT = Number(process.env.PORT || 4777);
const HOST = '127.0.0.1';
const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.KANBAN_DATA_DIR || path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');

// Reglas (en horas/días) para clasificar automáticamente.
const ACTIVE_MINUTES = Number(process.env.ACTIVE_MINUTES || 15);
const FORGOTTEN_DAYS = Number(process.env.FORGOTTEN_DAYS || 3);
const OLD_DAYS = Number(process.env.OLD_DAYS || 30);

const COLUMNS = ['activa', 'esperando', 'olvidada', 'terminada'];

// ---------- estado manual (columna, notas) ----------
const board = createBoard(DATA_DIR);
board.read(); // si hay que recuperar el archivo, o no se puede leer, mejor saberlo al arrancar

// ---------- info de git por carpeta (con caché) ----------
const gitCache = new Map(); // cwd -> { at, info }
function git(cwd, args) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { timeout: 3000 }, (err, stdout) => resolve(err ? null : stdout.trim()));
  });
}
async function gitInfo(cwd) {
  if (!cwd) return null;
  const c = gitCache.get(cwd);
  if (c && Date.now() - c.at < 60_000) return c.info;
  let info = null;
  if (fs.existsSync(cwd)) {
    const top = await git(cwd, ['rev-parse', '--show-toplevel']);
    if (top) {
      const [branch, status, remote] = await Promise.all([
        git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']),
        git(cwd, ['status', '--porcelain']),
        git(cwd, ['remote', 'get-url', 'origin']),
      ]);
      info = {
        root: top,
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
  gitCache.set(cwd, { at: Date.now(), info });
  return info;
}

// ---------- clasificación ----------
function autoColumn(s, now) {
  const ageMs = now - Date.parse(s.updated);
  if (ageMs < ACTIVE_MINUTES * 60_000 && !s.askId && !(s.lastRole === 'assistant' && s.lastStopReason === 'end_turn')) return 'activa';
  if (ageMs < FORGOTTEN_DAYS * 86_400_000) return 'esperando';
  return 'olvidada';
}

function projectLabel(cwd) {
  if (!cwd) return 'Desconocido';
  if (cwd.includes('/Application Support/Claude/scratch-workspaces/')) return 'Sin carpeta';
  return path.basename(cwd);
}

async function buildSessions() {
  const now = Date.now();
  const sessions = scanAll();
  const cwds = [...new Set(sessions.map((s) => s.cwd).filter(Boolean))];
  const gits = Object.fromEntries(await Promise.all(cwds.map(async (c) => [c, await gitInfo(c)])));

  const saved = board.read().sessions;

  return sessions
    .map((s) => {
      const m = saved[s.id] || {};
      const auto = autoColumn(s, now);
      // Una columna puesta a mano vale hasta que la sesión tenga actividad nueva.
      const manualValid = m.column && m.columnAt && Date.parse(s.updated) <= Date.parse(m.columnAt) + 5_000;
      const column = manualValid ? m.column : auto;
      const old = now - Date.parse(s.updated) > OLD_DAYS * 86_400_000;
      return {
        id: s.id,
        title: s.customTitle || s.agentName || s.aiTitle || (s.firstPrompt || '').slice(0, 80) || 'Sin título',
        project: projectLabel(s.cwd),
        cwd: s.cwd,
        branch: s.gitBranch,
        entrypoint: s.entrypoint,
        created: s.created,
        updated: s.updated,
        firstPrompt: s.firstPrompt,
        lastPrompt: s.lastPrompt,
        summary: s.awaySummary,
        summaryAt: s.awaySummaryAt,
        lastAssistantText: s.lastAssistantText,
        lastRole: s.lastRole,
        turnId: s.turnId,
        asking: Boolean(s.askId),
        messages: s.userMessages + s.assistantMessages,
        costUSD: s.costUSD,
        costByDay: s.costByDay,
        models: s.models,
        linesAdded: s.linesAdded,
        linesRemoved: s.linesRemoved,
        git: gits[s.cwd] || null,
        column,
        autoColumn: auto,
        manual: Boolean(manualValid),
        old,
        notes: m.notes || '',
        pinned: Boolean(m.pinned),
      };
    })
    .sort((a, b) => (b.pinned - a.pinned) || b.updated.localeCompare(a.updated));
}

// ---------- abrir sesión en Terminal (macOS) ----------
function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}
function openInTerminal(session) {
  const cmd = `cd ${shellQuote(session.cwd)} && claude --resume ${session.id}`;
  const script = `tell application "Terminal"\n activate\n do script ${JSON.stringify(cmd)}\nend tell`;
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script], { timeout: 5000 }, (err) => (err ? reject(err) : resolve()));
  });
}

// ---------- eventos en vivo (SSE) ----------
const clients = new Set();
let debounce = null;
let firstPending = 0;
// Espera una pausa de 800 ms, pero nunca más de 5 s: si otra sesión escribe sin parar, el aviso sale igual.
function notifyChange() {
  clearTimeout(debounce);
  firstPending = firstPending || Date.now();
  debounce = setTimeout(() => {
    firstPending = 0;
    for (const res of clients) res.write('event: change\ndata: {}\n\n');
  }, Math.min(800, Math.max(0, firstPending + 5000 - Date.now())));
}
try {
  fs.watch(PROJECTS_DIR, { recursive: true }, (_e, file) => {
    if (file && file.endsWith('.jsonl')) notifyChange();
  });
} catch (e) {
  console.warn('No se pudo vigilar', PROJECTS_DIR, e.message);
}
// Refresco periódico para que las columnas por tiempo se muevan solas.
setInterval(notifyChange, 60_000);

// ---------- HTTP ----------
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 100_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch (e) {
        reject(e);
      }
    });
  });
}
// Evita que otra página web en tu navegador mande peticiones a este servidor.
function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return false;
  return !origin || origin === `http://${host}`;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'origen no permitido' });
    if (req.method === 'GET' && !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return send(res, 403, { error: 'host no permitido' });

    if (req.method === 'GET' && url.pathname === '/api/sessions') {
      return send(res, 200, { columns: COLUMNS, config: { ACTIVE_MINUTES, FORGOTTEN_DAYS, OLD_DAYS }, sessions: await buildSessions() });
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    const m = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/open)?$/);
    if (m && req.method === 'POST') {
      const id = m[1];
      if (!UUID_RE.test(id)) return send(res, 400, { error: 'id inválido' });

      if (m[2]) {
        const s = (await buildSessions()).find((x) => x.id === id);
        if (!s || !s.cwd) return send(res, 404, { error: 'sesión no encontrada' });
        if (!fs.existsSync(s.cwd)) return send(res, 409, { error: 'la carpeta de la sesión ya no existe' });
        await openInTerminal(s);
        return send(res, 200, { ok: true });
      }

      const body = await readJson(req);
      if ('column' in body && body.column !== null && !COLUMNS.includes(body.column)) return send(res, 400, { error: 'columna inválida' });
      board.update(id, (entry) => {
        if (body.column === null) {
          delete entry.column;
          delete entry.columnAt;
        } else if (body.column) {
          entry.column = body.column;
          entry.columnAt = new Date().toISOString();
        }
        if ('notes' in body) entry.notes = String(body.notes).slice(0, 5000);
        if ('pinned' in body) entry.pinned = Boolean(body.pinned);
      });
      notifyChange();
      return send(res, 200, { ok: true });
    }

    if (req.method === 'GET') {
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const fp = path.join(PUBLIC_DIR, file);
      if (!fp.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(fp)) return send(res, 404, 'No encontrado', 'text/plain');
      return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || 'application/octet-stream');
    }

    send(res, 404, { error: 'no encontrado' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message });
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`El puerto ${PORT} ya está en uso: probablemente el tablero ya está corriendo en http://localhost:${PORT}`);
    console.error(`Para usar otro puerto: PORT=4778 npm start`);
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, HOST, () => {
  console.log(`Tablero de sesiones en http://localhost:${PORT}`);
  console.log(`Leyendo ${PROJECTS_DIR}`);
});
