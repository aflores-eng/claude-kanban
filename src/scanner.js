// Lee las sesiones de Claude Code desde ~/.claude/projects/<proyecto>/<sessionId>.jsonl
// Funciona igual para CLI, app de escritorio y VS Code: todas escriben ahí.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const PROJECTS_DIR = process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Herramientas con las que Claude se detiene hasta que contestas.
const ASK_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

const cache = new Map(); // filePath -> { mtimeMs, size, session }

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n');
}

// Mensajes del usuario que no son algo que el usuario escribió de verdad.
function isNoiseUserText(t) {
  if (!t) return true;
  const s = t.trimStart();
  return (
    s.startsWith('<local-command') ||
    s.startsWith('<command-name>') ||
    s.startsWith('<command-message>') ||
    s.startsWith('<system-reminder>') ||
    s.startsWith('<task-notification>') ||
    s.startsWith('<side-sessions-event>') ||
    s.startsWith('<ci-monitor-event>') ||
    s.startsWith('[Request interrupted')
  );
}

function cleanPrompt(t) {
  return t
    .replace(/<ide_[a-z_]+>[\s\S]*?<\/ide_[a-z_]+>/g, '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, '[texto pegado]')
    .trim();
}

function localDay(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addUsage(acc, u) {
  acc = acc || { costUSD: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  acc.costUSD += u.costUSD || 0;
  acc.inputTokens += u.inputTokens || 0;
  acc.outputTokens += u.outputTokens || 0;
  acc.cacheReadTokens += u.cacheReadInputTokens || 0;
  acc.cacheWriteTokens += u.cacheCreationInputTokens || 0;
  return acc;
}

function parseFile(filePath) {
  const sessionId = path.basename(filePath, '.jsonl');
  const s = {
    id: sessionId,
    file: filePath,
    projectDir: path.basename(path.dirname(filePath)),
    cwd: null,
    gitBranch: null,
    entrypoint: null,
    version: null,
    customTitle: null,
    agentName: null,
    aiTitle: null,
    firstPrompt: null,
    lastPrompt: null,
    awaySummary: null,
    awaySummaryAt: null,
    lastAssistantText: null,
    lastRole: null, // 'user' | 'assistant'
    lastStopReason: null,
    turnId: null, // mensaje con el que Claude te dejó el turno: terminó o te preguntó algo
    askId: null, // pregunta sin contestar
    created: null,
    updated: null,
    userMessages: 0,
    assistantMessages: 0,
    costUSD: null,
    costByDay: {}, // 'YYYY-MM-DD' (hora local) -> USD gastado ese día
    models: {}, // modelo -> { costUSD, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }
    linesAdded: null,
    linesRemoved: null,
  };
  let lastTs = null;
  let prevCost = 0;

  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  for (const line of raw.split('\n')) {
    if (!line) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d.isSidechain) continue;

    if (d.cwd) s.cwd = d.cwd;
    if (d.gitBranch) s.gitBranch = d.gitBranch;
    if (d.entrypoint && !s.entrypoint) s.entrypoint = d.entrypoint;
    if (d.version) s.version = d.version;
    if (d.timestamp) {
      lastTs = d.timestamp;
      if (!s.created || d.timestamp < s.created) s.created = d.timestamp;
      if (!s.updated || d.timestamp > s.updated) s.updated = d.timestamp;
    }

    switch (d.type) {
      case 'custom-title':
        if (d.customTitle) s.customTitle = d.customTitle;
        break;
      case 'agent-name':
        if (d.agentName) s.agentName = d.agentName;
        break;
      case 'ai-title':
        if (d.aiTitle) s.aiTitle = d.aiTitle;
        break;
      case 'last-prompt':
        if (d.lastPrompt) s.lastPrompt = d.lastPrompt;
        break;
      case 'cost-state': {
        // totalCostUSD es acumulado; la diferencia con el anterior se asigna al día de la última actividad.
        const total = Number(d.totalCostUSD) || 0;
        const delta = total >= prevCost ? total - prevCost : total;
        prevCost = total;
        if (delta > 0 && lastTs) {
          const day = localDay(lastTs);
          s.costByDay[day] = (s.costByDay[day] || 0) + delta;
        }
        if (d.modelUsage) {
          s.models = {};
          for (const [m, u] of Object.entries(d.modelUsage)) {
            s.models[m.replace(/\[1m\]$/, '')] = addUsage(s.models[m.replace(/\[1m\]$/, '')], u);
          }
        }
        s.costUSD = d.totalCostUSD ?? s.costUSD;
        s.linesAdded = d.totalLinesAdded ?? s.linesAdded;
        s.linesRemoved = d.totalLinesRemoved ?? s.linesRemoved;
        break;
      }
      case 'system':
        if (d.subtype === 'away_summary' && d.content) {
          s.awaySummary = String(d.content).replace(/\s*\(disable recaps in \/config\)\s*$/, '');
          s.awaySummaryAt = d.timestamp || null;
        }
        break;
      case 'user': {
        if (d.isMeta || !d.message) break;
        const content = d.message.content;
        if (s.askId && Array.isArray(content) && content.some((c) => c && c.type === 'tool_result' && c.tool_use_id === s.askId)) s.askId = null;
        // Los resultados de herramientas llegan como mensajes "user"; no cuentan.
        if (Array.isArray(content) && content.some((c) => c && c.type === 'tool_result')) break;
        const t = textOf(content);
        if (isNoiseUserText(t)) break;
        const clean = cleanPrompt(t);
        if (!clean) break;
        s.userMessages++;
        if (!s.firstPrompt) s.firstPrompt = clean;
        s.lastPrompt = clean;
        s.lastRole = 'user';
        s.lastStopReason = null;
        s.askId = null;
        break;
      }
      case 'assistant': {
        if (!d.message) break;
        const t = textOf(d.message.content).trim();
        if (t) {
          s.lastAssistantText = t;
          s.assistantMessages++;
        }
        s.lastRole = 'assistant';
        s.lastStopReason = d.message.stop_reason || s.lastStopReason;
        const ask = Array.isArray(d.message.content) && d.message.content.find((c) => c && c.type === 'tool_use' && ASK_TOOLS.has(c.name));
        if (ask) s.askId = s.turnId = ask.id;
        else if (d.message.stop_reason === 'end_turn') s.turnId = d.message.id || d.uuid || null;
        break;
      }
    }
  }

  // La app de escritorio guarda el título que pones a mano en <sessionId>/custom-title.json
  try {
    const ct = JSON.parse(fs.readFileSync(path.join(path.dirname(filePath), sessionId, 'custom-title.json'), 'utf8'));
    if (ct.customTitle) s.customTitle = ct.customTitle;
  } catch {}

  if (!s.firstPrompt && !s.assistantMessages) return null; // sesión vacía (solo /clear, etc.)
  return s;
}

function scanAll() {
  let dirs = [];
  try {
    dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const dir of dirs) {
    const full = path.join(PROJECTS_DIR, dir.name);
    let files = [];
    try {
      files = fs.readdirSync(full).filter((f) => f.endsWith('.jsonl') && UUID_RE.test(f.slice(0, -6)));
    } catch {
      continue;
    }
    for (const f of files) {
      const fp = path.join(full, f);
      seen.add(fp);
      let st;
      try {
        st = fs.statSync(fp);
      } catch {
        continue;
      }
      const c = cache.get(fp);
      let session;
      if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) {
        session = c.session;
      } else {
        session = parseFile(fp);
        cache.set(fp, { mtimeMs: st.mtimeMs, size: st.size, session });
      }
      if (session) {
        if (!session.updated) session.updated = new Date(st.mtimeMs).toISOString();
        out.push(session);
      }
    }
  }
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  return out;
}

module.exports = { scanAll, PROJECTS_DIR, UUID_RE };
