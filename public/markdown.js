'use strict';
// Convierte Markdown en un árbol de nodos { tag, attrs, children }; los textos son strings.
// No genera HTML: app.js crea los elementos uno por uno, así que el HTML que venga en el texto
// se muestra tal cual y nunca se ejecuta. Solo hay enlaces http, https y mailto, y las imágenes
// quedan como enlace para no pedir nada a internet al abrir una sesión.
const parseMarkdown = (() => {
  const MAX_DEPTH = 8;
  const node = (tag, children = [], attrs = {}) => ({ tag, attrs, children });

  const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/;
  const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
  const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const QUOTE = /^ {0,3}> ?/;
  const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
  const DELIMITER = /^:?-+:?$/;

  const blank = (l) => !l.trim();
  const indentOf = (l) => l.length - l.trimStart().length;

  // ---------- texto dentro de un bloque ----------
  const INLINE = new RegExp([
    /\\([!-/:-@[-`{-~])/, // 1: carácter escapado
    /(?<!`)(`+)(?!`)([\s\S]*?[^`])\2(?!`)/, // 2-3: código
    /!?\[((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*(<[^<>\n]*>|(?:[^\s()]|\([^\s()]*\))*)(?:\s+"[^"]*")?\s*\)/, // 4-5: enlace o imagen
    /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/, // 6: negrita
    /(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/, // 7: negrita
    /(?<!\*)\*(?![\s*])((?:[^*]|\*\*[^*]+\*\*)*?[^\s*]|\*\*[^*]+\*\*)\*(?!\*)/, // 8: cursiva
    /(?<![\p{L}\p{N}_])_(?![\s_])([^_]*[^\s_])_(?![\p{L}\p{N}_])/, // 9: cursiva
    /~~(?=\S)([\s\S]*?\S)~~/, // 10: tachado
    /<?(https?:\/\/[^\s<>`]+)>?/, // 11: dirección suelta
    /(\n)/, // 12: salto de línea
  ].map((r) => r.source).join('|'), 'gu');

  function safeHref(url) {
    try {
      const u = new URL(url);
      return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
    } catch { return null; } // ruta relativa: aquí no lleva a ningún lado
  }
  const link = (href, children) => node('a', children, { href, target: '_blank', rel: 'noopener noreferrer' });

  function inline(text, depth = 0, inLink = false) {
    if (depth > MAX_DEPTH) return [text];
    const out = [];
    const push = (x) => {
      if (typeof x === 'string' && typeof out[out.length - 1] === 'string') out[out.length - 1] += x;
      else if (x !== '') out.push(x);
    };
    const inner = (t) => inline(t, depth + 1, inLink);
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
      push(text.slice(last, m.index));
      last = m.index + m[0].length;
      if (m[1]) push(m[1]);
      else if (m[2]) {
        const code = m[3].replace(/\n/g, ' ');
        push(node('code', [/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code]));
      } else if (m[5] != null) {
        const target = m[5].replace(/^<|>$/g, '');
        const href = safeHref(target);
        const label = inline(m[4] || target, depth + 1, true);
        if (href && !inLink) push(link(href, label));
        else push(node('span', label, target ? { class: 'ref', title: target } : {}));
      } else if (m[6] || m[7]) push(node('strong', inner(m[6] || m[7])));
      else if (m[8] || m[9]) push(node('em', inner(m[8] || m[9])));
      else if (m[10]) push(node('del', inner(m[10])));
      else if (m[11]) {
        // La puntuación del final es de la frase, no de la dirección.
        let url = m[11].replace(/[.,;:!?'"*_~]+$/, '');
        while (url.endsWith(')') && url.split(')').length > url.split('(').length) url = url.slice(0, -1);
        const href = safeHref(url);
        const closed = m[0].startsWith('<') && m[0].endsWith('>');
        push(href && !inLink ? link(href, [url]) : url);
        push(m[11].slice(url.length) + (m[0].endsWith('>') && !closed ? '>' : ''));
      } else push(node('br'));
    }
    push(text.slice(last));
    return out;
  }

  // ---------- tablas ----------
  function cells(line) {
    const parts = line.trim().replace(/^\|/, '').split(/(?<!\\)\|/);
    if (parts.length > 1 && blank(parts[parts.length - 1])) parts.pop();
    return parts.map((c) => c.trim().replace(/\\\|/g, '|'));
  }
  function tableAt(lines, i) {
    if (!lines[i].includes('|') || !lines[i + 1]?.includes('-')) return null;
    const marks = cells(lines[i + 1]);
    const head = cells(lines[i]);
    if (marks.length !== head.length || !marks.every((c) => DELIMITER.test(c))) return null;
    if (marks.length === 1 && !lines[i + 1].includes('|')) return null;
    return { head, align: marks.map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : null)) };
  }

  // ---------- bloques ----------
  const startsBlock = (lines, i) => {
    const l = lines[i];
    const item = l.match(ITEM);
    return FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || !!tableAt(lines, i)
      // Un número solo abre lista si es 1: "2026. Fue un buen año" es texto.
      || !!(item && item[3] && (!/\d/.test(item[2]) || parseInt(item[2], 10) === 1));
  };

  function list(lines, start, depth) {
    const first = lines[start].match(ITEM);
    const base = first[1].length;
    const kind = first[2].slice(-1); // "-", "*", "+", "." o ")"
    const ordered = /\d/.test(first[2]);
    const items = [];
    let loose = false;
    let i = start;
    while (i < lines.length) {
      const m = lines[i].match(ITEM);
      if (!m || m[1].length > base + 1 || m[1].length < base || m[2].slice(-1) !== kind || RULE.test(lines[i])) break;
      const width = m[0].length;
      const own = [lines[i].slice(width)];
      i++;
      let gap = false;
      while (i < lines.length) {
        const l = lines[i];
        if (blank(l)) { own.push(''); gap = true; i++; continue; }
        const nested = indentOf(l) >= base + 2;
        if (!nested && (gap || ITEM.test(l) || startsBlock(lines, i))) break;
        if (gap) loose = true;
        gap = false;
        own.push(l.slice(Math.min(indentOf(l), width)));
        i++;
      }
      if (gap && i < lines.length) {
        const n = lines[i].match(ITEM);
        if (n && n[1].length >= base && n[1].length <= base + 1 && n[2].slice(-1) === kind) loose = true;
      }
      items.push(own);
    }
    const children = items.map((own) => {
      const task = own[0].match(/^\[([ xX])\]\s+/);
      if (task) own[0] = own[0].slice(task[0].length);
      let kids = blocks(own, depth + 1);
      if (!loose) kids = kids.flatMap((k) => (k.tag === 'p' ? k.children : [k]));
      if (!task) return node('li', kids);
      const done = task[1] !== ' ';
      return node('li', [node('input', [], { type: 'checkbox', disabled: true, checked: done, 'aria-label': done ? 'Hecho' : 'Pendiente' }), ...kids], { class: 'task' });
    });
    const n = parseInt(first[2], 10);
    return { next: i, node: node(ordered ? 'ol' : 'ul', children, ordered && n !== 1 ? { start: n } : {}) };
  }

  function blocks(lines, depth = 0) {
    if (depth > MAX_DEPTH) return [node('p', [lines.join('\n').trim()])];
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (blank(l)) { i++; continue; }
      let m;
      if ((m = l.match(FENCE))) {
        const [, mark] = m;
        const close = new RegExp(`^ {0,3}\\${mark[0]}{${mark.length},}\\s*$`);
        const pad = indentOf(l);
        const code = [];
        // Si falta el cierre, el código llega hasta el final.
        for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i].slice(Math.min(indentOf(lines[i]), pad)));
        i++;
        out.push(node('pre', [node('code', [code.join('\n')])], { tabindex: '0' }));
      } else if ((m = l.match(HEADING))) {
        // El detalle ya usa h2 y h3, así que los títulos de la respuesta empiezan en h4.
        const text = m[2].replace(/(^|\s)#+\s*$/, '').trim();
        out.push(node(`h${Math.min(6, Math.max(4, m[1].length + 2))}`, inline(text)));
        i++;
      } else if (RULE.test(l)) {
        out.push(node('hr'));
        i++;
      } else if (QUOTE.test(l)) {
        const own = [];
        while (i < lines.length && !blank(lines[i]) && (QUOTE.test(lines[i]) || !startsBlock(lines, i))) own.push(lines[i++].replace(QUOTE, ''));
        out.push(node('blockquote', blocks(own, depth + 1)));
      } else if ((m = tableAt(lines, i))) {
        const row = (tag, vals) => node('tr', m.head.map((_, c) => node(tag, inline(vals[c] || ''), { scope: tag === 'th' ? 'col' : null, class: m.align[c] })));
        const head = node('thead', [row('th', m.head)]);
        const rows = [];
        for (i += 2; i < lines.length && !blank(lines[i]) && lines[i].includes('|'); i++) rows.push(row('td', cells(lines[i])));
        out.push(node('div', [node('table', rows.length ? [head, node('tbody', rows)] : [head])], { class: 'table-wrap', tabindex: '0' }));
      } else if (ITEM.test(l)) {
        const r = list(lines, i, depth);
        out.push(r.node);
        i = r.next;
      } else {
        const own = [l.trim()];
        for (i++; i < lines.length && !blank(lines[i]) && !startsBlock(lines, i); i++) own.push(lines[i].trim());
        out.push(node('p', inline(own.join('\n'))));
      }
    }
    return out;
  }

  return (text) => blocks(String(text || '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/^[ \t]+/, (w) => w.replace(/\t/g, '    '))));
})();
if (typeof module !== 'undefined') module.exports = { parseMarkdown };
