'use strict';

const COLS = {
  activa: { name: 'Activa', tone: 'info', icon: 'bolt', hint: 'Claude está trabajando ahora', empty: 'Ninguna sesión trabajando ahora.' },
  esperando: { name: 'Esperándote', tone: 'warn', icon: 'message-circle', hint: 'Terminó o te preguntó algo en los últimos días', empty: 'Nada esperando tu respuesta.' },
  olvidada: { name: 'Olvidada', tone: 'danger', icon: 'clock-hour-4', hint: 'Sin actividad desde hace días', empty: 'No hay sesiones olvidadas.' },
  terminada: { name: 'Terminada', tone: 'ok', icon: 'circle-check', hint: 'Arrastra aquí lo que ya cerraste', empty: 'Arrastra aquí las sesiones que ya cerraste.' },
};
const ORIGIN = {
  cli: { name: 'CLI', icon: 'terminal-2' },
  'claude-desktop': { name: 'App de escritorio', icon: 'device-desktop' },
  'claude-vscode': { name: 'VS Code', icon: 'brand-vscode' },
};
// Colores de avatar: todos dan al menos 4.5:1 con texto blanco.
const AVATAR_COLORS = ['#1868db', '#206a83', '#4c6b1f', '#803fa5', '#943d73', '#9e4c00', '#ae2e24', '#505258'];

const state = { data: { sessions: [] }, origin: '', openId: null, lastFocus: null, doneExpanded: false, stale: false };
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
// Los nodos vienen de markdown.js; los textos entran como texto, nunca como HTML.
const toDom = (n) => (typeof n === 'string' ? n : el(n.tag, n.attrs, n.children.map(toDom)));
const richText = (text) => el('div', { class: 'textbox md' }, parseMarkdown(text).map(toDom));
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
let toastUndo = null; // función del botón "Deshacer" mientras se ve
function toast(msg, isError, undo) {
  const t = $('toast');
  toastUndo = undo || null;
  t.replaceChildren(msg, ...(undo ? [el('button', { type: 'button', title: 'También con Cmd+Z o Ctrl+Z', onclick: runUndo }, icon('arrow-back-up'), 'Deshacer')] : []));
  t.classList.toggle('error', Boolean(isError));
  placeToast();
  hideToastIn(undo ? 8000 : isError || msg.length > 60 ? 5000 : 1800);
}
// Popover: así el aviso se ve encima del detalle. Va dentro del diálogo mientras está abierto,
// porque un diálogo modal bloquea los clics en todo lo que queda fuera.
function placeToast() {
  const t = $('toast');
  if (t.matches(':popover-open')) t.hidePopover();
  const home = $('detail').open ? $('detail') : document.body;
  if (t.parentNode !== home) home.append(t);
  t.showPopover();
}
function hideToastIn(ms) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    const t = $('toast');
    // No lo quita mientras tienes el mouse o el foco en "Deshacer".
    if (toastUndo && (t.matches(':hover') || t.contains(document.activeElement))) return hideToastIn(1000);
    hideToast();
  }, ms);
}
function hideToast() {
  clearTimeout(toastTimer);
  toastUndo = null;
  if ($('toast').matches(':popover-open')) $('toast').hidePopover();
}
function runUndo() {
  const undo = toastUndo;
  hideToast();
  if (undo) undo();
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

function avatar(project) {
  let h = 0;
  for (const ch of project) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const a = el('span', { class: 'avatar', 'aria-hidden': 'true' }, (project.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase());
  a.style.background = AVATAR_COLORS[h % AVATAR_COLORS.length];
  return a;
}
function originIcon(entrypoint) {
  const o = ORIGIN[entrypoint] || { name: entrypoint || 'Origen desconocido', icon: 'terminal-2' };
  return el('span', { class: `type ${ORIGIN[entrypoint] ? entrypoint : ''}`, title: o.name }, icon(o.icon), el('span', { class: 'sr-only' }, o.name));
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
      const hay = [s.title, s.firstPrompt, s.lastPrompt, s.summary, s.notes, s.project, s.worktree, s.branch].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

// Terminada muestra solo lo que cerraste hoy, salvo que pidas todas o estés buscando.
function onlyToday() {
  return !state.doneExpanded && !$('q').value.trim();
}
function finishedToday(s) {
  return Boolean(s.columnAt) && dayKey(new Date(s.columnAt)) === dayKey(new Date());
}
function shownIn(key, list) {
  return list.filter((s) => s.column === key && (key !== 'terminada' || !onlyToday() || finishedToday(s)));
}

// ---------- proyectos ----------
function selectProject(p) {
  $('project').value = p;
  render();
}
function renderSide() {
  const cur = $('project').value;
  const side = $('side');
  const focused = side.contains(document.activeElement) ? document.activeElement.dataset.project : null;
  const scroll = side.scrollTop;
  const open = new Map();
  const latest = new Map();
  for (const s of state.data.sessions) {
    if (!latest.has(s.project) || s.updated > latest.get(s.project)) latest.set(s.project, s.updated);
    if (s.column !== 'terminada' && !hiddenByAge(s)) open.set(s.project, (open.get(s.project) || 0) + 1);
  }
  const names = [...latest.keys()].sort((a, b) => latest.get(b).localeCompare(latest.get(a)));
  const item = (p) => {
    const n = open.get(p);
    return el('button', { type: 'button', 'data-project': p, title: p, 'aria-current': cur === p ? 'true' : null, onclick: () => selectProject(p) },
      avatar(p), el('span', { class: 'trunc' }, p),
      n ? el('span', { class: 'n' }, n, el('span', { class: 'sr-only' }, n === 1 ? ' sesión abierta' : ' sesiones abiertas')) : null);
  };
  const withOpen = names.filter((p) => open.has(p));
  const others = names.filter((p) => !open.has(p));
  side.replaceChildren(
    el('button', { type: 'button', 'data-project': '', 'aria-current': cur ? null : 'true', onclick: () => selectProject('') },
      el('span', { class: 'avatar all' }, icon('folder')), el('span', { class: 'trunc' }, 'Todos los proyectos')),
    ...(withOpen.length ? [el('h2', null, 'Con sesiones abiertas'), ...withOpen.map(item)] : []),
    ...(others.length ? [el('h2', null, 'Otros proyectos'), ...others.map(item)] : []));
  side.scrollTop = scroll;
  if (focused != null) [...side.querySelectorAll('button')].find((b) => b.dataset.project === focused)?.focus();
}

// ---------- indicadores y resumen ----------
function tile(iconName, label, value, ...context) {
  return el('div', { class: 'tile' }, el('div', { class: 'label' }, icon(iconName), label), el('div', { class: 'value' }, value), el('div', { class: 'context' }, context.flat()));
}
function box(iconName, title, help, ...children) {
  return el('section', { class: 'box' }, el('h2', null, icon(iconName), title), el('p', { class: 'help' }, help), ...children);
}
// Lista con barra proporcional. rows: [nombre, valor, texto]
function dist(rows, total) {
  return el('ul', { class: 'dist' }, rows.map(([name, v, text]) => {
    const fill = el('i');
    fill.style.width = `${(v / (total || 1)) * 100}%`;
    return el('li', null, el('span', { class: 'trunc', title: name }, name), el('span', { class: 'v' }, text), el('span', { class: 'track', 'aria-hidden': 'true' }, fill));
  }));
}

// Las tarjetas (#tiles) se ven en las dos vistas; los paneles (#summary), solo en Resumen.
function renderSummary() {
  const list = scoped(); // el costo cuenta todas las sesiones, aunque estén ocultas por antigüedad
  const onBoard = list.filter((s) => !hiddenByAge(s));
  const count = (c) => onBoard.filter((s) => s.column === c).length;
  const waiting = count('esperando');
  const forgotten = count('olvidada');
  const active = count('activa');

  // Costo por día: últimos 7 días contra los 7 anteriores
  const days14 = lastDays(14);
  const perDay = Object.fromEntries(days14.map((d) => [d, 0]));
  for (const s of list) for (const [d, v] of Object.entries(s.costByDay || {})) if (d in perDay) perDay[d] += v;
  const vals = days14.map((d) => perDay[d]);
  const prev = vals.slice(0, 7).reduce((a, b) => a + b, 0);
  const cur = vals.slice(7).reduce((a, b) => a + b, 0);
  const pct = prev > 0.01 ? Math.round(((cur - prev) / prev) * 100) : null;
  const trend = pct == null
    ? ['Sin gasto en los 7 días anteriores']
    : [el('span', { class: pct > 0 ? 'up' : pct < 0 ? 'down' : '' }, `${pct > 0 ? '+' : ''}${pct} %`), ` contra los 7 anteriores (${money(prev)})`];

  // Costo de 30 días por proyecto y modelo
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
  const desc = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);
  const projects = desc(byProject);
  const top = projects.slice(0, 5);
  const rest = projects.slice(5);
  if (rest.length) top.push([`Otros ${rest.length}`, rest.reduce((a, [, v]) => a + v, 0)]);
  const models = desc(byModel).filter(([, v]) => v / (total30 || 1) >= 0.005);

  // Cambios sin commit en repos de sesiones abiertas
  const repos = new Map();
  for (const s of onBoard) if (s.column !== 'terminada' && s.git && s.git.root && s.git.dirty) repos.set(s.git.root, [s.worktree ? `${s.project} / ${s.worktree}` : s.project, s.git.dirty]);
  const repoRows = [...repos.values()].sort((a, b) => b[1] - a[1]);
  const files = repoRows.reduce((a, [, n]) => a + n, 0);

  const max = Math.max(...vals, 0.01);
  const dayName = (d) => new Date(d + 'T12:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
  const bars = el('div', { class: 'bars', role: 'img', 'aria-label': `Costo por día, últimos 14 días: ${days14.map((d, i) => `${dayName(d)} ${money(vals[i])}`).join(', ')}` },
    days14.map((d, i) => {
      const b = el('span', { class: i >= 7 ? 'cur' : '', title: `${dayName(d)}: ${money(vals[i])}` });
      b.style.height = `${(vals[i] / max) * 100}%`;
      return b;
    }));
  const none = (text) => el('p', { class: 'help' }, text);

  $('tiles').replaceChildren(
    tile('message-circle', 'Pendientes', int(waiting + forgotten), `${waiting} esperándote, ${forgotten} ${forgotten === 1 ? 'olvidada' : 'olvidadas'}, ${active} trabajando`),
    tile('coins', 'Costo estimado, 7 días', money(cur), trend),
    tile('calendar', 'Costo estimado, 30 días', money(total30), total30 ? `En ${projects.length} ${projects.length === 1 ? 'proyecto' : 'proyectos'}` : 'Sin gasto en este periodo'),
    tile('file-diff', 'Archivos sin commit', int(files), repos.size ? `En ${repos.size} ${repos.size === 1 ? 'repo' : 'repos'} con sesiones abiertas` : 'Repos de sesiones abiertas limpios'));
  $('summary').replaceChildren(
    el('div', { class: 'panels' },
      box('chart-bar', 'Costo por día', `Últimos 14 días. El día más alto fue de ${money(Math.max(...vals))}.`, bars,
        el('div', { class: 'bars-axis', 'aria-hidden': 'true' }, days14.map((d) => el('span', null, Number(d.slice(8))))),
        el('div', { class: 'legend' }, el('span', null, el('i', { class: 'cur' }), 'Últimos 7 días'), el('span', null, el('i'), '7 días anteriores'))),
      box('folder', 'Costo por proyecto', 'Últimos 30 días.', top.length ? dist(top.map(([p, v]) => [p, v, money(v)]), total30) : none('Sin gasto en este periodo.')),
      box('cpu', 'Costo por modelo', 'Últimos 30 días.', models.length ? dist(models.map(([m, v]) => [m, v, `${money(v)} (${Math.round((v / total30) * 100)} %)`]), total30) : none('Sin gasto en este periodo.')),
      box('git-branch', 'Archivos sin commit', 'En los repos de tus sesiones abiertas.', repoRows.length ? dist(repoRows.slice(0, 6).map(([r, n]) => [r, n, `${n} ${n === 1 ? 'archivo' : 'archivos'}`]), files) : none('No hay cambios pendientes.'))),
    el('p', { class: 'help footnote' }, 'El costo es una estimación de Claude Code: lo que costarían los tokens de cada sesión a precio de API. Con un plan Pro o Max no es lo que pagas, pero sirve para comparar sesiones y proyectos.'));
}

// ---------- tablero ----------
function renderBoard() {
  const list = visible();
  const board = $('board');
  const focusedId = document.activeElement?.closest?.('.card')?.dataset.id;
  const scrolls = Object.fromEntries([...board.querySelectorAll('.col')].map((c) => [c.dataset.col, c.querySelector('.col-list').scrollTop]));
  const scrollX = board.scrollLeft;
  board.replaceChildren();

  for (const [key, col] of Object.entries(COLS)) {
    const items = list.filter((s) => s.column === key);
    const shown = shownIn(key, list);
    const today = key === 'terminada' && onlyToday();
    const headId = `col-${key}`;
    const listEl = el('div', { class: 'col-list', role: 'list', 'aria-labelledby': headId });
    if (!shown.length) {
      const [emptyIcon, text] = items.length ? [col.icon, 'Hoy no has terminado ninguna sesión.']
        : filtersActive() ? ['search', 'Ninguna sesión coincide con los filtros.'] : [col.icon, col.empty];
      listEl.append(el('p', { class: 'empty' }, icon(emptyIcon), text));
    }
    for (const s of shown) listEl.append(card(s));
    let more = null;
    if (key === 'terminada' && !$('q').value.trim() && (state.doneExpanded || shown.length < items.length)) {
      more = el('button', { type: 'button', class: 'more', onclick: toggleDone }, state.doneExpanded ? 'Mostrar solo las de hoy' : `Mostrar todas (${items.length})`);
    }

    const section = el('section', { class: 'col', 'data-col': key },
      el('div', { class: 'col-head', title: col.hint }, el('span', { class: `col-icon ${col.tone}` }, icon(col.icon)), el('h2', { id: headId }, col.name), el('span', { class: 'count' }, shown.length), today ? el('span', { class: 'help' }, 'Hoy') : null),
      listEl, more);
    board.append(section);
    listEl.scrollTop = scrolls[key] || 0;
  }
  board.scrollLeft = scrollX;
  if (focusedId) board.querySelector(`.card[data-id="${focusedId}"]`)?.focus({ preventScroll: true });
}

function toggleDone() {
  state.doneExpanded = !state.doneExpanded;
  renderBoard();
  const col = $('board').querySelector('[data-col="terminada"]');
  col.querySelector('.col-list').scrollTop = 0;
  col.querySelector('.more')?.focus({ preventScroll: true }); // el botón se volvió a crear
}

function card(s) {
  const flags = [];
  if (s.lastRole === 'assistant' && (s.column === 'esperando' || s.column === 'olvidada')) flags.push(el('span', { class: 'lozenge warn' }, icon('message-circle'), 'Tu turno'));
  if (s.git && s.git.dirty && s.column !== 'terminada') flags.push(el('span', { class: 'lozenge danger' }, icon('file-diff'), `${s.git.dirty} sin commit`));
  if (s.git && s.git.missing) flags.push(el('span', { class: 'lozenge neutral' }, icon('alert-triangle'), 'Carpeta borrada'));
  if (s.branch && s.branch !== 'HEAD') flags.push(el('span', { class: 'lozenge plain', title: `Rama ${s.branch}` }, icon('git-branch'), el('span', { class: 'trunc' }, s.branch)));

  // La rama de un worktree casi siempre lleva su nombre; si no, se muestra aparte.
  if (s.worktree && !(s.branch || '').includes(s.worktree)) flags.push(el('span', { class: 'lozenge plain', title: `Worktree ${s.worktree}` }, icon('folder'), el('span', { class: 'trunc' }, s.worktree)));

  const summary = s.notes || s.summary || s.lastPrompt;
  const c = el('article', {
    class: 'card', tabindex: '0', role: 'listitem', draggable: 'true', 'data-id': s.id,
    'aria-label': `${s.title}. ${s.project}. ${COLS[s.column].name}, ${ago(s.updated)}`,
  },
  el('div', { class: 'card-title' }, s.pinned ? icon('pinned') : null, el('span', null, s.title)),
  summary ? el('div', { class: 'card-summary' }, summary) : null,
  flags.length ? el('div', { class: 'flags' }, flags) : null,
  el('div', { class: 'card-foot' },
    originIcon(s.entrypoint),
    el('span', { class: 'trunc', title: s.project }, s.project),
    el('span', { class: 'when' }, ago(s.updated)),
    avatar(s.project)));

  c.addEventListener('click', () => openDetail(s.id, c));
  c.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(s.id, c); }
  });
  c.addEventListener('dragstart', (e) => startDrag(e, s, c));
  return c;
}

// from: rectángulo donde soltaste la tarjeta, si la arrastraste.
async function moveTo(id, column, from) {
  const s = state.data.sessions.find((x) => x.id === id);
  if (!s || s.column === column) return;
  const before = { column: s.column, manual: s.manual, columnAt: s.columnAt };
  hideToast(); // el "Deshacer" anterior ya no aplica
  animateMove(id, () => { s.column = column; s.manual = true; s.columnAt = new Date().toISOString(); render(); }, from);
  try {
    await api(`/api/sessions/${id}`, { column });
    toast(`Movida a ${COLS[column].name}`, false, () => undoMove(id, before));
  } catch (e) {
    animateMove(id, () => { Object.assign(s, before); render(); });
    toast(`No se pudo mover la sesión: ${e.message}`, true);
  }
}

// Regresa la tarjeta a como estaba: a su regla automática, o a mano con la fecha que tenía.
async function undoMove(id, before) {
  const show = (values) => {
    const s = state.data.sessions.find((x) => x.id === id); // la lista pudo recargarse mientras tanto
    if (!s) return null;
    const old = { column: s.column, manual: s.manual, columnAt: s.columnAt };
    animateMove(id, () => { Object.assign(s, values); render(); });
    if (state.openId === id) openDetail(id);
    else setTimeout(() => { // mientras vuela está oculta y no acepta el foco
      if (document.activeElement === document.body) cardEl(id)?.focus({ preventScroll: true });
    }, MOVE_MS + 20);
    return old;
  };
  const moved = show(before);
  if (!moved) return;
  try {
    await api(`/api/sessions/${id}`, before.manual ? { column: before.column, columnAt: before.columnAt } : { column: null });
    toast(`De vuelta en ${COLS[before.column].name}`);
  } catch (e) {
    show(moved);
    toast(`No se pudo deshacer: ${e.message}`, true);
  }
}

// ---------- arrastrar y soltar ----------
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const MOVE_MS = 260;
const GAP_MS = 160;
let drag = null; // { id, card, dx, dy, width, height, col, gap }

const cardEl = (id) => $('board').querySelector(`.card[data-id="${id}"]`);
function cloneCard(c, width) {
  const k = c.cloneNode(true);
  for (const n of ['data-id', 'tabindex', 'role', 'aria-label', 'draggable']) k.removeAttribute(n);
  k.setAttribute('aria-hidden', 'true');
  k.classList.remove('dragging');
  k.style.width = `${width}px`;
  return k;
}

function startDrag(e, s, c) {
  const r = c.getBoundingClientRect();
  drag = { id: s.id, card: c, dx: e.clientX - r.left, dy: e.clientY - r.top, width: r.width, height: r.height, col: null, gap: null };
  e.dataTransfer.setData('text/plain', s.id);
  e.dataTransfer.effectAllowed = 'move';
  // La imagen que sigue al cursor: una copia inclinada, con margen para que no se corten las esquinas.
  const ghost = el('div', { class: 'drag-ghost' }, cloneCard(c, r.width));
  document.body.append(ghost);
  e.dataTransfer.setDragImage(ghost, drag.dx + 24, drag.dy + 24);
  setTimeout(() => ghost.remove());
  c.classList.add('dragging');
}

function closeGap(gap) {
  if (!gap) return;
  if (reduceMotion.matches) return gap.remove();
  gap.animate([{ height: `${gap.offsetHeight}px`, marginBottom: '0px' }, { height: '0px', marginBottom: '-6px' }], { duration: GAP_MS, easing: EASE, fill: 'forwards' });
  setTimeout(() => gap.remove(), GAP_MS);
}
// Abre el hueco donde la tarjeta va a quedar. El orden lo decide el tablero (fijadas y recientes), no la altura del cursor.
function openGap(col) {
  const key = col.dataset.col;
  const list = col.querySelector('.col-list');
  const all = visible();
  const index = shownIn(key, all.slice(0, all.findIndex((s) => s.id === drag.id))).length;
  const gap = el('div', { class: 'gap', 'aria-hidden': 'true' });
  gap.style.height = `${drag.height}px`;
  list.insertBefore(gap, list.querySelectorAll('.card')[index] || null);
  if (!reduceMotion.matches) gap.animate([{ height: '0px', marginBottom: '-6px' }, { height: `${drag.height}px`, marginBottom: '0px' }], { duration: GAP_MS, easing: EASE });
  return gap;
}
function setOver(col) {
  if (drag.col === col) return;
  drag.col?.classList.remove('over');
  closeGap(drag.gap);
  drag.col = col;
  drag.gap = null;
  if (!col || col.contains(drag.card)) return;
  col.classList.add('over');
  drag.gap = openGap(col);
}
function endDrag() {
  if (!drag) return;
  setOver(null);
  drag.card.classList.remove('dragging');
  drag = null;
  if (state.stale) refresh();
}
// También cuenta el espacio vacío debajo de una columna corta.
function columnAt(e) {
  if (!$('board').contains(e.target)) return null;
  return e.target.closest('.col') || [...$('board').children].find((c) => {
    const r = c.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top;
  }) || null;
}
document.addEventListener('dragover', (e) => {
  if (!drag) return;
  const col = columnAt(e);
  setOver(col);
  if (col) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
});
document.addEventListener('drop', (e) => {
  if (!drag) return;
  const col = columnAt(e);
  if (!col) return;
  e.preventDefault();
  const { id, dx, dy, width, height } = drag;
  const from = { left: e.clientX - dx, top: e.clientY - dy, width, height };
  const s = state.data.sessions.find((x) => x.id === id);
  if (s && s.column !== col.dataset.col) moveTo(id, col.dataset.col, from);
  else animateMove(id, () => {}, from);
  endDrag();
});
document.addEventListener('dragend', endDrag);

// Aplica un cambio al tablero: la tarjeta movida vuela a su lugar y las demás se acomodan.
function animateMove(id, change, from) {
  if (reduceMotion.matches || $('board').hidden) return change();
  const rects = new Map([...$('board').querySelectorAll('.card')].map((c) => [c.dataset.id, c.getBoundingClientRect()]));
  const old = cardEl(id);
  const start = from || rects.get(id);
  const flyer = old && cloneCard(old, start.width);
  change();
  const target = cardEl(id);
  if (target) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const c of $('board').querySelectorAll('.card')) {
    const a = rects.get(c.dataset.id);
    if (!a || c === target) continue;
    const dy = a.top - c.getBoundingClientRect().top;
    if (dy) c.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: MOVE_MS, easing: EASE });
  }
  if (!flyer) return;
  // Vuela una copia sobre la página, porque el scroll de cada columna recortaría la tarjeta real.
  flyer.classList.add('flying');
  flyer.style.left = `${start.left}px`;
  flyer.style.top = `${start.top}px`;
  document.body.append(flyer);
  const tilt = from ? ' rotate(3deg)' : '';
  if (target) {
    const b = target.getBoundingClientRect();
    target.style.visibility = 'hidden';
    flyer.animate([{ transform: `translate(0, 0)${tilt}` }, { transform: `translate(${b.left - start.left}px, ${b.top - start.top}px)` }], { duration: MOVE_MS, easing: EASE, fill: 'forwards' });
  } else { // quedó fuera de la vista: filtrada, o terminada otro día
    flyer.animate([{ opacity: 1, transform: `scale(1)${tilt}` }, { opacity: 0, transform: 'scale(.95)' }], { duration: MOVE_MS, easing: EASE, fill: 'forwards' });
  }
  setTimeout(() => {
    flyer.remove();
    if (target) target.style.visibility = '';
  }, MOVE_MS);
}

// ---------- panel de detalle ----------
function block(iconName, title, ...children) {
  return el('section', { class: 'block' }, el('h3', null, icon(iconName), title), ...children);
}

function group(iconName, title, ...children) {
  return el('section', { class: 'group' }, el('h3', null, icon(iconName), title), el('div', { class: 'group-body' }, ...children));
}

function openDetail(id, trigger) {
  const s = state.data.sessions.find((x) => x.id === id);
  if (!s) return closeDetail();
  const wasOpen = state.openId != null;
  state.openId = id;
  if (trigger) state.lastFocus = id;
  $('dTitle').textContent = s.title;
  $('dCrumbs').replaceChildren(avatar(s.project), el('span', { class: 'trunc' }, s.project), el('span', { 'aria-hidden': 'true' }, '/'), originIcon(s.entrypoint), el('code', { title: s.id }, s.id.slice(0, 8)));
  const body = $('dBody');
  const side = $('dSide');
  const scrollers = [$('dScroll'), body.parentElement, side];
  const scrolls = wasOpen ? scrollers.map((x) => x.scrollTop) : [0, 0, 0];
  const focusKey = wasOpen ? document.activeElement?.dataset?.f : null;
  body.replaceChildren();
  side.replaceChildren();

  // Estado (alternativa a arrastrar, funciona con teclado)
  const sel = el('select', { 'aria-label': 'Columna', 'data-f': 'status' }, Object.entries(COLS).map(([k, c]) => el('option', { value: k }, c.name)));
  sel.value = s.column;
  sel.addEventListener('change', () => moveTo(s.id, sel.value).then(() => { if (state.openId === s.id) openDetail(s.id); }));
  side.append(el('div', null,
    el('div', { class: `status ${COLS[s.column].tone}` }, icon(COLS[s.column].icon), sel, icon('chevron-down')),
    s.manual
      ? el('p', { class: 'help' }, 'La pusiste a mano; vuelve a la regla automática cuando haya actividad nueva. ',
        el('button', { type: 'button', class: 'btn link', 'data-f': 'auto', onclick: () => api(`/api/sessions/${s.id}`, { column: null }).then(load).catch((e) => toast(e.message, true)) }, icon('arrow-back-up'), 'Usar columna automática'))
      : el('p', { class: 'help' }, 'Columna automática según la última actividad.')));

  // Retomar
  const bOpen = el('button', { type: 'button', class: 'btn primary', 'data-f': 'open', disabled: s.git && s.git.missing ? true : null }, icon('player-play'), 'Abrir en Terminal');
  bOpen.onclick = () => api(`/api/sessions/${s.id}/open`, {}).then(() => toast('Abriendo la sesión en Terminal')).catch((e) => toast(`No se pudo abrir la Terminal: ${e.message}`, true));
  const bCopy = el('button', { type: 'button', class: 'btn', 'data-f': 'copy' }, icon('copy'), 'Copiar comando');
  bCopy.onclick = () => navigator.clipboard.writeText(resumeCmd(s)).then(() => toast('Comando copiado'), () => toast('No se pudo copiar el comando', true));
  const bPin = el('button', { type: 'button', class: 'btn', 'data-f': 'pin' }, icon(s.pinned ? 'pinned' : 'pin'), s.pinned ? 'Quitar de arriba' : 'Fijar arriba');
  bPin.onclick = () => api(`/api/sessions/${s.id}`, { pinned: !s.pinned }).then(load).catch((e) => toast(e.message, true));
  body.append(block('terminal-2', 'Retomar',
    s.git && s.git.missing ? el('p', { class: 'help' }, 'La carpeta de esta sesión ya no existe, así que no se puede abrir.') : null,
    el('code', { class: 'cmd' }, resumeCmd(s)), el('div', { class: 'actions' }, bOpen, bCopy, bPin)));

  // Notas
  const ta = el('textarea', { id: 'notes', 'data-f': 'notes', placeholder: 'Qué quedó pendiente, siguiente paso, enlaces…' });
  ta.value = s.notes;
  state.saveNote = () => {
    const before = s.notes;
    if (ta.value === before) return;
    s.notes = ta.value;
    api(`/api/sessions/${s.id}`, { notes: ta.value }).then(() => { toast('Nota guardada'); renderBoard(); }).catch((e) => { s.notes = before; toast(`No se guardó la nota: ${e.message}`, true); });
  };
  ta.addEventListener('blur', () => state.saveNote());
  const notes = el('section', { class: 'block' }, el('h3', null, icon('pencil'), el('label', { for: 'notes' }, 'Mis notas')), el('p', { class: 'help' }, 'Se guardan al salir del campo.'), ta);
  body.append(notes);

  if (s.summary) body.append(block('sparkles', 'Resumen de Claude', el('p', { class: 'help' }, `Escrito ${ago(s.summaryAt || s.updated)}.`), richText(s.summary)));
  if (s.lastPrompt) body.append(block('user', 'Tu último mensaje', el('div', { class: 'textbox' }, s.lastPrompt)));
  if (s.lastAssistantText) body.append(block('message-circle', 'Última respuesta de Claude', richText(s.lastAssistantText)));

  // Costo de la sesión
  let costBox = null;
  const models = Object.entries(s.models || {}).filter(([, u]) => u.costUSD > 0.0005).sort((a, b) => b[1].costUSD - a[1].costUSD);
  if (s.costUSD != null) {
    const rows = models.map(([m, u]) => el('tr', null,
      el('td', null, modelName(m)), el('td', null, tokens(u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens)), el('td', null, tokens(u.outputTokens)), el('td', null, money(u.costUSD))));
    costBox = group('coins', 'Costo estimado',
      el('p', { class: 'help' }, 'Precio de API de los tokens de esta sesión' + (s.linesAdded != null ? `; cambió +${int(s.linesAdded)} y −${int(s.linesRemoved)} líneas.` : '.')),
      el('table', { class: 'models' },
        el('thead', null, el('tr', null, el('th', { scope: 'col' }, 'Modelo'), el('th', { scope: 'col' }, 'Entrada'), el('th', { scope: 'col' }, 'Salida'), el('th', { scope: 'col' }, 'Costo'))),
        el('tbody', null, rows, el('tr', { class: 'total' }, el('td', null, 'Total'), el('td'), el('td'), el('td', null, money(s.costUSD))))));
  }

  if (s.firstPrompt && s.firstPrompt !== s.lastPrompt) body.append(block('flag', 'Cómo empezó', el('div', { class: 'textbox' }, s.firstPrompt.slice(0, 3000))));

  // Datos
  const kv = el('dl', { class: 'kv' });
  const add = (k, v) => kv.append(el('dt', null, k), el('dd', null, v ?? '—'));
  add('Proyecto', s.project);
  if (s.worktree) add('Worktree', s.worktree);
  add('Carpeta', el('code', null, s.cwd || '—'));
  add('Rama de la sesión', s.branch || '—');
  if (s.git && s.git.remote) add('Repositorio', el('a', { href: s.git.remote, target: '_blank', rel: 'noopener' }, s.git.remote.replace(/^https?:\/\//, '')));
  if (s.git && s.git.root) add('Repo ahora', `${s.git.branch || '?'}, ${s.git.dirty ? `${s.git.dirty} archivos sin commit` : 'sin cambios'}`);
  add('Origen', (ORIGIN[s.entrypoint] || {}).name || s.entrypoint);
  add('Creada', new Date(s.created).toLocaleString('es-MX'));
  add('Última actividad', `${new Date(s.updated).toLocaleString('es-MX')} (${ago(s.updated)})`);
  add('Mensajes', String(s.messages));
  add('ID', el('code', null, s.id));
  side.append(group('info-circle', 'Detalles', kv));
  if (costBox) side.append(costBox);

  if (!wasOpen) {
    $('detail').showModal();
    $('dClose').focus();
  } else if (focusKey) $('detail').querySelector(`[data-f="${focusKey}"]`)?.focus({ preventScroll: true });
  scrollers.forEach((x, i) => { x.scrollTop = scrolls[i]; });
}

function closeDetail() {
  $('detail').close();
  afterClose();
}
function afterClose() {
  if (state.openId == null) return;
  state.openId = null;
  if (toastUndo) placeToast(); // que "Deshacer" no se cierre con el diálogo
  state.saveNote(); // por si quedó una nota a medias
  document.querySelector(`.card[data-id="${state.lastFocus}"]`)?.focus();
  if (state.stale) refresh();
}
$('detail').addEventListener('close', afterClose); // si el navegador cierra el diálogo por su cuenta
$('detail').addEventListener('cancel', (e) => { e.preventDefault(); closeDetail(); });
$('detail').addEventListener('mousedown', (e) => { if (e.target === $('detail')) closeDetail(); }); // clic en el fondo

// ---------- carga y eventos ----------
function render() {
  const oldDays = state.data.config?.OLD_DAYS ?? 30;
  $('oldDays').textContent = `${oldDays} ${oldDays === 1 ? 'día' : 'días'}`;
  $('pageTitle').textContent = $('project').value || 'Todos los proyectos';
  const list = scoped();
  const nProjects = new Set(list.map((s) => s.project)).size;
  $('totals').textContent = `${list.length} ${list.length === 1 ? 'sesión' : 'sesiones'}` + ($('project').value ? '' : ` en ${nProjects} ${nProjects === 1 ? 'proyecto' : 'proyectos'}`);
  renderSide();
  renderSummary();
  renderBoard();
}

function showView() {
  const view = location.hash === '#resumen' ? 'resumen' : 'tablero';
  $('board').hidden = $('searchRow').hidden = view !== 'tablero';
  $('summary').hidden = view !== 'resumen';
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.view === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

async function load() {
  const data = await api('/api/sessions');
  checkWaiting(data);
  apply(data);
}
function apply(data) {
  state.stale = false;
  state.data = data;
  const sel = $('project');
  const cur = sel.value;
  const projects = [...new Set(state.data.sessions.map((s) => s.project))].sort((a, b) => a.localeCompare(b, 'es'));
  sel.replaceChildren(el('option', { value: '' }, 'Todos los proyectos'), ...projects.map((p) => el('option', { value: p }, p)));
  sel.value = projects.includes(cur) ? cur : '';
  render();
  if (state.openId) openDetail(state.openId);
}

for (const id of ['q', 'project', 'showOld']) $(id).addEventListener('input', () => (id === 'q' ? renderBoard() : render()));
$('origin').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.origin = b.dataset.value;
  for (const x of $('origin').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  render();
});
$('dClose').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if (document.activeElement === $('q') && $('q').value) { $('q').value = ''; renderBoard(); }
  } else if (e.key === '/' && !typing && !$('detail').open) {
    e.preventDefault();
    if ($('board').hidden) { location.hash = '#tablero'; showView(); }
    $('q').focus();
  } else if (e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && toastUndo && !drag && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    runUndo();
  }
});

// ---------- avisos ----------
const NOTIFY_KEY = 'kanban.avisos';
const canNotify = 'Notification' in window;
const notifyOn = () => canNotify && Notification.permission === 'granted' && localStorage.getItem(NOTIFY_KEY) === '1';
let lastSeen = null;

function checkWaiting(data) {
  const { next, found } = findWaiting(lastSeen, data.sessions);
  lastSeen = next;
  if (!found.length || !notifyOn()) return;
  // Si ya estás viendo el tablero basta con el aviso de la página.
  const here = document.visibilityState === 'visible' && document.hasFocus();
  if (here) return toast(found.length === 1 ? `Te espera: ${found[0].session.title}` : `${found.length} sesiones te esperan`);
  if (found.length > 3) return notify(`${found.length} sesiones te esperan`, found.map((f) => f.session.title).join(', '), 'varias');
  const minutes = data.config?.ACTIVE_MINUTES || 15;
  for (const { session: s, reason } of found) {
    const text = {
      pregunta: 'Claude te hizo una pregunta.',
      termino: (s.lastAssistantText || 'Claude terminó su turno.').replace(/[*`#]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140),
      inactiva: `Lleva ${minutes} min sin actividad; quizá espera un permiso.`,
    }[reason];
    notify(s.title, `${s.project}: ${text}`, `${s.id}:${s.turnId}:${reason}`, s.id);
  }
}
// tag: si tienes el tablero en varias pestañas, el navegador muestra un solo aviso.
function notify(title, body, tag, id) {
  const n = new Notification(title, { body, tag, icon: 'favicon.svg' });
  n.onclick = () => {
    window.focus();
    n.close();
    if (!id) return;
    closeDetail();
    location.hash = '#tablero';
    load().catch(() => {}).then(() => openDetail(id));
  };
}
function renderNotify() {
  const on = notifyOn();
  $('notify').hidden = !canNotify;
  $('notify').setAttribute('aria-pressed', String(on));
  $('notify').setAttribute('aria-label', 'Avisos');
  $('notify').title = on ? 'Te aviso cuando una sesión te espera, mientras esta pestaña esté abierta' : 'Avisarme cuando una sesión me espere';
  $('notify').replaceChildren(icon(on ? 'bell' : 'bell-off'), el('span', null, 'Avisos'));
}
$('notify').addEventListener('click', async () => {
  if (notifyOn()) {
    localStorage.setItem(NOTIFY_KEY, '0');
    toast('Avisos apagados');
  } else {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      localStorage.setItem(NOTIFY_KEY, '1');
      notify('Avisos encendidos', 'Te aviso cuando una sesión te espere, mientras la pestaña del tablero esté abierta.', 'prueba');
      toast('Avisos encendidos. Si no ves uno de prueba, revisa las notificaciones del navegador en Ajustes del Sistema');
    } else toast('El navegador tiene bloqueados los avisos de esta página. Permítelos desde el ícono junto a la dirección', true);
  }
  renderNotify();
});
window.addEventListener('storage', (e) => { if (e.key === NOTIFY_KEY) renderNotify(); });

window.addEventListener('hashchange', showView);
$('sideToggle').addEventListener('click', () => {
  const off = document.body.classList.toggle('side-off');
  $('sideToggle').setAttribute('aria-expanded', String(!off));
});

// Redibujar cortaría un arrastre, cerraría la lista de estado o borraría una nota a medias: se espera a que termines.
// Los avisos no esperan: se revisan con cada lectura.
async function refresh() {
  try {
    const data = await api('/api/sessions');
    checkWaiting(data);
    if (drag || /^(TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) state.stale = true;
    else apply(data);
  } catch {} // el servidor no responde; se reintenta con el siguiente cambio
}
function connect() {
  const es = new EventSource('/api/events');
  es.onopen = () => { $('live').classList.add('on'); $('liveText').textContent = 'En vivo'; };
  es.onerror = () => { $('live').classList.remove('on'); $('liveText').textContent = 'Reconectando'; };
  es.addEventListener('change', refresh);
}

hydrateIcons(document);
renderNotify();
showView();
load().catch((e) => {
  $('totals').textContent = 'No se pudieron leer las sesiones.';
  toast(`Error al cargar: ${e.message}`, true);
});
connect();
