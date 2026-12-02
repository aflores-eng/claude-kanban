'use strict';

const COLS = {
  activa: { name: 'Activa', hint: 'Claude está trabajando ahora', empty: 'Ninguna sesión trabajando ahora.' },
  esperando: { name: 'Esperándote', hint: 'Terminó o te preguntó algo en los últimos días', empty: 'Nada esperando tu respuesta.' },
  olvidada: { name: 'Olvidada', hint: 'Sin actividad desde hace días', empty: 'No hay sesiones olvidadas.' },
  terminada: { name: 'Terminada', hint: 'Arrastra aquí lo que ya cerraste', empty: 'Arrastra aquí las sesiones que ya cerraste.' },
};
const ORIGIN = {
  cli: { name: 'CLI', icon: 'terminal-2' },
  'claude-desktop': { name: 'App de escritorio', icon: 'device-desktop' },
  'claude-vscode': { name: 'VS Code', icon: 'brand-vscode' },
};
const DONE_VISIBLE = 8;

const state = { data: { sessions: [] }, origin: '', openId: null, lastFocus: null, doneExpanded: false, firstPaint: true };
const $ = (id) => document.getElementById(id);

// ---------- utilidades ----------
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ic');
  svg.innerHTML = (window.TABLER && window.TABLER[name]) || ''; // contenido estático de icons.js
  return svg;
}
function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}
const money = (n) => '$' + (n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = (n) => Math.round(n).toLocaleString('es-MX');
function tokens(n) {
  if (n >= 1e6) return (n / 1e6).toLocaleString('es-MX', { maximumFractionDigits: 1 }) + ' M';
  if (n >= 1e3) return Math.round(n / 1e3).toLocaleString('es-MX') + ' k';
  return String(n);
}
function modelName(id) {
  const m = id.match(/claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  if (!m) return id;
  return m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '');
}
function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'ayer' : `hace ${d} días`;
}
function dayKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function lastDays(n) {
  const out = [];
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) out.push(dayKey(new Date(d.getTime() - i * 86400000)));
  return out;
}
function resumeCmd(s) {
  return `cd '${(s.cwd || '').replace(/'/g, "'\\''")}' && claude --resume ${s.id}`;
}
let toastTimer;
function toast(msg, isError) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('error', Boolean(isError));
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), isError ? 4000 : 1800);
}
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function hydrateIcons(root) {
  for (const n of root.querySelectorAll('[data-icon]')) if (!n.firstChild || n.firstChild.nodeType !== 1 || n.firstChild.tagName !== 'svg') n.prepend(icon(n.dataset.icon));
}

// Contador animado (idea de Magic UI NumberTicker). Solo en la primera carga y sin movimiento reducido.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function ticker(node, value, format) {
  if (!state.firstPaint || reduceMotion.matches || !value) {
    node.textContent = format(value);
    return;
  }
  const start = performance.now();
  const dur = 700;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
    node.textContent = format(value * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  node.textContent = format(0);
  requestAnimationFrame(step);
}

// ---------- filtros ----------
function scoped() {
  const p = $('project').value;
  return state.data.sessions.filter((s) => (!p || s.project === p) && (!state.origin || s.entrypoint === state.origin));
}
function filtersActive() {
  return Boolean($('q').value.trim() || $('project').value || state.origin);
}
// Lo que el tablero muestra sin contar la búsqueda: los KPIs de estado usan esto para cuadrar con las columnas.
function hiddenByAge(s) {
  return !$('showOld').checked && s.old && !s.pinned && s.column !== 'activa' && !(s.manual && s.column !== 'terminada');
}
function visible() {
  const q = $('q').value.trim().toLowerCase();
  return scoped().filter((s) => {
    if (hiddenByAge(s)) return false;
    if (q) {
      const hay = [s.title, s.firstPrompt, s.lastPrompt, s.summary, s.notes, s.project, s.branch].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// ---------- KPIs ----------
function kpi(label, iconName, valueNode, ...rest) {
  return el('div', { class: 'kpi' }, el('div', { class: 'kpi-label' }, icon(iconName), label), valueNode, ...rest);
}

function renderKpis() {
  const list = scoped(); // el costo cuenta todas las sesiones, aunque estén ocultas por antigüedad
  const onBoard = list.filter((s) => !hiddenByAge(s));
  const wrap = $('kpis');
  wrap.replaceChildren();

  // 1. Pendientes
  const waiting = onBoard.filter((s) => s.column === 'esperando').length;
  const forgotten = onBoard.filter((s) => s.column === 'olvidada').length;
  const active = onBoard.filter((s) => s.column === 'activa').length;
  const v1 = el('div', { class: 'kpi-value' });
  ticker(v1, waiting + forgotten, int);
  wrap.append(
    kpi('Pendientes', 'message-circle', v1,
      el('div', { class: 'kpi-context' }, el('strong', null, waiting), ' esperándote y ', el('strong', null, forgotten), forgotten === 1 ? ' olvidada' : ' olvidadas'),
      el('div', { class: 'kpi-context' }, active ? `${active} trabajando ahora` : 'Ninguna trabajando ahora')),
  );

  // 2. Costo de los últimos 7 días, contra los 7 anteriores
  const days14 = lastDays(14);
  const perDay = Object.fromEntries(days14.map((d) => [d, 0]));
  for (const s of list) for (const [d, v] of Object.entries(s.costByDay || {})) if (d in perDay) perDay[d] += v;
  const vals = days14.map((d) => perDay[d]);
  const prev = vals.slice(0, 7).reduce((a, b) => a + b, 0);
  const cur = vals.slice(7).reduce((a, b) => a + b, 0);
  const v2 = el('div', { class: 'kpi-value' });
  ticker(v2, cur, money);
  let trend;
  if (prev > 0.01) {
    const pct = Math.round(((cur - prev) / prev) * 100);
    trend = el('div', { class: 'kpi-context' },
      el('span', { class: pct > 0 ? 'trend-up' : pct < 0 ? 'trend-down' : '' }, `${pct > 0 ? '+' : ''}${pct} %`),
      ` contra los 7 días anteriores (${money(prev)})`);
  } else {
    trend = el('div', { class: 'kpi-context' }, 'Sin gasto en los 7 días anteriores');
  }
  const max = Math.max(...vals, 0.01);
  const bars = el('div', { class: 'bars', role: 'img', 'aria-label': `Costo por día, últimos 14 días: ${days14.map((d, i) => `${d.slice(5)} ${money(vals[i])}`).join(', ')}` },
    days14.map((d, i) => {
      const b = el('span', { class: i >= 7 ? 'cur' : '', title: `${new Date(d + 'T12:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })}: ${money(vals[i])}` });
      b.style.height = `${Math.max(2, (vals[i] / max) * 100)}%`;
      return b;
    }));
  wrap.append(kpi('Costo estimado, 7 días', 'coins', v2, trend, bars,
    el('div', { class: 'bars-axis' }, el('span', null, 'hace 14 días'), el('span', null, 'hoy'))));

  // 3. Costo de los últimos 30 días por proyecto y modelo
  const days30 = new Set(lastDays(30));
  const byProject = {};
  const byModel = {};
  let total30 = 0;
  for (const s of list) {
    let c = 0;
    for (const [d, v] of Object.entries(s.costByDay || {})) if (days30.has(d)) c += v;
    if (c <= 0) continue;
    total30 += c;
    byProject[s.project] = (byProject[s.project] || 0) + c;
    const sTotal = Object.values(s.models || {}).reduce((a, m) => a + m.costUSD, 0);
    for (const [m, u] of Object.entries(s.models || {})) if (sTotal > 0) byModel[modelName(m)] = (byModel[modelName(m)] || 0) + c * (u.costUSD / sTotal);
  }
  const v3 = el('div', { class: 'kpi-value' });
  ticker(v3, total30, money);
  const top = Object.entries(byProject).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const models = Object.entries(byModel).filter(([, v]) => v / (total30 || 1) >= 0.005).sort((a, b) => b[1] - a[1]);
  wrap.append(kpi('Costo estimado, 30 días', 'coins', v3,
    models.length ? el('div', { class: 'kpi-context' }, models.map(([m, v]) => `${m} ${Math.round((v / total30) * 100)} %`).join(', ')) : el('div', { class: 'kpi-context' }, 'Sin gasto en este periodo'),
    top.length ? el('ul', { class: 'kpi-rows', 'aria-label': 'Proyectos con más costo' }, top.map(([p, v]) => el('li', null, el('span', { class: 'k' }, p), el('span', { class: 'v' }, money(v))))) : null));

  // 4. Cambios sin commit en repos de sesiones abiertas
  const repos = new Map();
  for (const s of onBoard) {
    if (s.column === 'terminada' || !s.git || !s.git.root || !s.git.dirty) continue;
    repos.set(s.git.root, s.git.dirty);
  }
  const files = [...repos.values()].reduce((a, b) => a + b, 0);
  const v4 = el('div', { class: 'kpi-value' });
  ticker(v4, files, int);
  const topRepos = [...repos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  wrap.append(kpi('Archivos sin commit', 'file-diff', v4,
    el('div', { class: 'kpi-context' }, repos.size ? `En ${repos.size} ${repos.size === 1 ? 'repo' : 'repos'} con sesiones abiertas` : 'Los repos de tus sesiones abiertas están limpios'),
    topRepos.length ? el('ul', { class: 'kpi-rows', 'aria-label': 'Repos con más cambios' }, topRepos.map(([r, n]) => el('li', null, el('span', { class: 'k' }, r.split('/').pop()), el('span', { class: 'v' }, `${n} ${n === 1 ? 'archivo' : 'archivos'}`)))) : null));
}

// ---------- tablero ----------
function renderBoard() {
  const list = visible();
  const board = $('board');
  const focusedId = document.activeElement?.closest?.('.card')?.dataset.id;
  board.replaceChildren();

  for (const [key, col] of Object.entries(COLS)) {
    const items = list.filter((s) => s.column === key);
    const shown = key === 'terminada' && !state.doneExpanded ? items.slice(0, DONE_VISIBLE) : items;
    const headId = `col-${key}`;
    const listEl = el('div', { class: 'col-list', role: 'list', 'aria-labelledby': headId });
    if (!items.length) listEl.append(el('p', { class: 'empty' }, filtersActive() ? 'Ninguna sesión coincide con los filtros.' : col.empty));
    for (const s of shown) listEl.append(card(s));
    if (shown.length < items.length) {
      listEl.append(el('button', { type: 'button', class: 'more', onclick: () => { state.doneExpanded = true; renderBoard(); } }, `Mostrar ${items.length - shown.length} más`));
    } else if (key === 'terminada' && state.doneExpanded && items.length > DONE_VISIBLE) {
      listEl.append(el('button', { type: 'button', class: 'more', onclick: () => { state.doneExpanded = false; renderBoard(); } }, 'Mostrar menos'));
    }

    const dot = el('span', { class: 'dot' });
    dot.style.background = `var(--s-${key})`;
    const section = el('section', { class: 'col', 'data-col': key },
      el('div', { class: 'col-head' }, dot, el('h2', { id: headId }, col.name), el('span', { class: 'count' }, items.length)),
      el('p', { class: 'col-hint' }, col.hint),
      listEl);
    section.addEventListener('dragover', (e) => { e.preventDefault(); section.classList.add('over'); });
    section.addEventListener('dragleave', (e) => { if (!section.contains(e.relatedTarget)) section.classList.remove('over'); });
    section.addEventListener('drop', (e) => {
      e.preventDefault();
      section.classList.remove('over');
      moveTo(e.dataTransfer.getData('text/plain'), key);
    });
    board.append(section);
  }
  if (focusedId) board.querySelector(`.card[data-id="${focusedId}"]`)?.focus();
}

function card(s) {
  const flags = [];
  if (s.lastRole === 'assistant' && (s.column === 'esperando' || s.column === 'olvidada')) flags.push(el('span', { class: 'badge warn' }, icon('message-circle'), 'Tu turno'));
  if (s.git && s.git.dirty && s.column !== 'terminada') flags.push(el('span', { class: 'badge danger' }, icon('file-diff'), `${s.git.dirty} sin commit`));
  if (s.git && s.git.missing) flags.push(el('span', { class: 'badge neutral' }, icon('alert-triangle'), 'Carpeta borrada'));

  const origin = ORIGIN[s.entrypoint] || { name: s.entrypoint || 'Origen desconocido', icon: 'terminal-2' };
  const summary = s.notes || s.summary || s.lastPrompt;
  const c = el('article', {
    class: 'card', tabindex: '0', role: 'listitem', draggable: 'true', 'data-id': s.id,
    'aria-label': `${s.title}. ${s.project}. ${COLS[s.column].name}, ${ago(s.updated)}`,
  },
  el('div', { class: 'card-title' }, s.pinned ? icon('pinned') : null, el('span', null, s.title)),
  summary ? el('div', { class: 'card-summary' }, summary) : null,
  flags.length ? el('div', { class: 'flags' }, flags) : null,
  el('div', { class: 'meta' },
    el('span', { class: 'trunc project', title: s.project }, icon('folder'), el('span', { class: 't' }, s.project)),
    s.branch && s.branch !== 'HEAD' ? el('span', { class: 'trunc branch', title: s.branch }, icon('git-branch'), el('span', { class: 't' }, s.branch)) : null,
    el('span', { title: origin.name }, icon(origin.icon), el('span', { class: 'sr-only' }, origin.name)),
    el('span', { class: 'when' }, ago(s.updated))));

  c.addEventListener('click', () => openDetail(s.id, c));
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(s.id, c); }
  });
  c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
  c.addEventListener('dragend', () => c.classList.remove('dragging'));
  return c;
}

async function moveTo(id, column) {
  const s = state.data.sessions.find((x) => x.id === id);
  if (!s || s.column === column) return;
  const before = { column: s.column, manual: s.manual };
  s.column = column;
  s.manual = true;
  render();
  try {
    await api(`/api/sessions/${id}`, { column });
    toast(`Movida a ${COLS[column].name}`);
  } catch (e) {
    Object.assign(s, before);
    render();
    toast(`No se pudo mover la sesión: ${e.message}`, true);
  }
}

// ---------- panel de detalle ----------
function block(title, ...children) {
  return el('section', { class: 'block' }, el('h3', null, title), ...children);
}

function openDetail(id, trigger) {
  const s = state.data.sessions.find((x) => x.id === id);
  if (!s) return closeDetail();
  const wasOpen = state.openId != null;
  state.openId = id;
  if (trigger) state.lastFocus = id;
  $('dTitle').textContent = s.title;
  const body = $('dBody');
  const scroll = body.scrollTop;
  body.replaceChildren();

  // Columna (alternativa a arrastrar, funciona con teclado)
  const seg = el('div', { class: 'segmented full', role: 'radiogroup', 'aria-label': 'Columna' },
    Object.entries(COLS).map(([k, c]) => el('button', {
      type: 'button', role: 'radio', 'aria-checked': String(s.column === k),
      onclick: () => moveTo(s.id, k).then(() => openDetail(s.id)),
    }, c.name)));
  const colHelp = s.manual
    ? el('p', { class: 'help' }, 'La pusiste a mano; vuelve a la regla automática cuando la sesión tenga actividad nueva. ',
      el('button', { type: 'button', class: 'btn link', onclick: () => api(`/api/sessions/${s.id}`, { column: null }).then(load).catch((e) => toast(e.message, true)) }, icon('arrow-back-up'), 'Usar columna automática'))
    : el('p', { class: 'help' }, 'Columna automática según la última actividad.');
  body.append(block('Columna', colHelp, seg));

  // Retomar
  const bOpen = el('button', { type: 'button', class: 'btn primary', disabled: s.git && s.git.missing ? true : null }, icon('player-play'), 'Abrir en Terminal');
  bOpen.onclick = () => api(`/api/sessions/${s.id}/open`, {}).then(() => toast('Abriendo la sesión en Terminal')).catch((e) => toast(`No se pudo abrir la Terminal: ${e.message}`, true));
  const bCopy = el('button', { type: 'button', class: 'btn' }, icon('copy'), 'Copiar comando');
  bCopy.onclick = () => navigator.clipboard.writeText(resumeCmd(s)).then(() => toast('Comando copiado'), () => toast('No se pudo copiar el comando', true));
  const bPin = el('button', { type: 'button', class: 'btn', 'aria-pressed': String(s.pinned) }, icon(s.pinned ? 'pinned' : 'pin'), s.pinned ? 'Quitar de arriba' : 'Fijar arriba');
  bPin.onclick = () => api(`/api/sessions/${s.id}`, { pinned: !s.pinned }).then(load).catch((e) => toast(e.message, true));
  body.append(block('Retomar',
    s.git && s.git.missing ? el('p', { class: 'help' }, 'La carpeta de esta sesión ya no existe, así que no se puede abrir.') : null,
    el('code', { class: 'cmd' }, resumeCmd(s)), el('div', { class: 'actions' }, bOpen, bCopy, bPin)));

  // Notas
  const ta = el('textarea', { id: 'notes', placeholder: 'Qué quedó pendiente, siguiente paso, enlaces…' });
  ta.value = s.notes;
  ta.addEventListener('blur', () => {
    if (ta.value === s.notes) return;
    api(`/api/sessions/${s.id}`, { notes: ta.value }).then(() => { s.notes = ta.value; toast('Nota guardada'); renderBoard(); }).catch((e) => toast(`No se guardó la nota: ${e.message}`, true));
  });
  const notes = el('section', { class: 'block' }, el('h3', null, el('label', { for: 'notes' }, 'Mis notas')), el('p', { class: 'help' }, 'Se guardan al salir del campo.'), ta);
  body.append(notes);

  if (s.summary) body.append(block('Resumen de Claude', el('p', { class: 'help' }, `Escrito ${ago(s.summaryAt || s.updated)}.`), el('div', { class: 'textbox' }, s.summary)));
  if (s.lastPrompt) body.append(block('Tu último mensaje', el('div', { class: 'textbox' }, s.lastPrompt)));
  if (s.lastAssistantText) body.append(block('Última respuesta de Claude', el('div', { class: 'textbox' }, s.lastAssistantText.length > 4000 ? '…' + s.lastAssistantText.slice(-4000) : s.lastAssistantText)));

  // Costo de la sesión
  const models = Object.entries(s.models || {}).filter(([, u]) => u.costUSD > 0.0005).sort((a, b) => b[1].costUSD - a[1].costUSD);
  if (s.costUSD != null) {
    const rows = models.map(([m, u]) => el('tr', null,
      el('td', null, modelName(m)), el('td', null, tokens(u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens)), el('td', null, tokens(u.outputTokens)), el('td', null, money(u.costUSD))));
    body.append(block('Costo estimado',
      el('p', { class: 'help' }, 'Precio de API de los tokens de esta sesión' + (s.linesAdded != null ? `; cambió +${int(s.linesAdded)} y −${int(s.linesRemoved)} líneas.` : '.')),
      el('table', { class: 'models' },
        el('thead', null, el('tr', null, el('th', { scope: 'col' }, 'Modelo'), el('th', { scope: 'col' }, 'Entrada'), el('th', { scope: 'col' }, 'Salida'), el('th', { scope: 'col' }, 'Costo'))),
        el('tbody', null, rows, el('tr', { class: 'total' }, el('td', null, 'Total'), el('td'), el('td'), el('td', null, money(s.costUSD)))))));
  }

  if (s.firstPrompt && s.firstPrompt !== s.lastPrompt) body.append(block('Cómo empezó', el('div', { class: 'textbox' }, s.firstPrompt.slice(0, 3000))));

  // Datos
  const kv = el('dl', { class: 'kv' });
  const add = (k, v) => kv.append(el('dt', null, k), el('dd', null, v ?? '—'));
  add('Proyecto', s.project);
  add('Carpeta', el('code', null, s.cwd || '—'));
  add('Rama de la sesión', s.branch || '—');
  if (s.git && s.git.remote) add('Repositorio', el('a', { href: s.git.remote, target: '_blank', rel: 'noopener' }, s.git.remote.replace(/^https?:\/\//, '')));
  if (s.git && s.git.root) add('Repo ahora', `${s.git.branch || '?'}, ${s.git.dirty ? `${s.git.dirty} archivos sin commit` : 'sin cambios'}`);
  add('Origen', (ORIGIN[s.entrypoint] || {}).name || s.entrypoint);
  add('Creada', new Date(s.created).toLocaleString('es-MX'));
  add('Última actividad', `${new Date(s.updated).toLocaleString('es-MX')} (${ago(s.updated)})`);
  add('Mensajes', String(s.messages));
  add('ID', el('code', null, s.id));
  body.append(block('Datos', kv));

  const panel = $('detail');
  panel.hidden = false;
  if (!wasOpen) {
    body.scrollTop = 0;
    $('dClose').focus();
  } else body.scrollTop = scroll;
}

function closeDetail() {
  if (state.openId == null) return;
  state.openId = null;
  $('detail').hidden = true;
  const back = state.lastFocus && document.querySelector(`.card[data-id="${state.lastFocus}"]`);
  if (back) back.focus();
}

// ---------- carga y eventos ----------
function render() {
  renderKpis();
  renderBoard();
}

async function load() {
  state.data = await api('/api/sessions');
  const sel = $('project');
  const cur = sel.value;
  const projects = [...new Set(state.data.sessions.map((s) => s.project))].sort((a, b) => a.localeCompare(b, 'es'));
  sel.replaceChildren(el('option', { value: '' }, 'Todos los proyectos'), ...projects.map((p) => el('option', { value: p }, p)));
  sel.value = projects.includes(cur) ? cur : '';
  $('totals').textContent = `${state.data.sessions.length} sesiones en ${projects.length} proyectos`;
  render();
  state.firstPaint = false;
  if (state.openId) openDetail(state.openId);
}

for (const id of ['q', 'project', 'showOld']) $(id).addEventListener('input', () => (id === 'q' ? renderBoard() : render()));
$('origin').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.origin = b.dataset.value;
  for (const x of $('origin').querySelectorAll('button')) x.setAttribute('aria-checked', String(x === b));
  render();
});
$('dClose').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if (document.activeElement === $('q') && $('q').value) { $('q').value = ''; renderBoard(); } else closeDetail();
  } else if (e.key === '/' && !typing) {
    e.preventDefault();
    $('q').focus();
  }
});

function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { $('live').classList.add('on'); $('liveText').textContent = 'En vivo'; };
  es.onerror = () => { $('live').classList.remove('on'); $('liveText').textContent = 'Reconectando'; };
  es.addEventListener('change', () => { if (document.activeElement?.tagName !== 'TEXTAREA') load().catch(() => {}); });
}

hydrateIcons(document);
load().catch((e) => {
  $('totals').textContent = 'No se pudieron leer las sesiones.';
  toast(`Error al cargar: ${e.message}`, true);
});
connect();
