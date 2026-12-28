const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMarkdown } = require('../public/markdown.js');

// Forma corta y legible del árbol, solo para comparar en las pruebas.
const show = (n) => (typeof n === 'string' ? n : `<${n.tag}>${n.children.map(show).join('')}</${n.tag}>`);
const md = (t) => parseMarkdown(t).map(show).join('');
const all = (nodes, tag) => nodes.flatMap((n) => (typeof n === 'string' ? [] : [...(n.tag === tag ? [n] : []), ...all(n.children, tag)]));

test('negrita, cursiva, tachado y código', () => {
  assert.equal(md('**a *b* c** _d_ ~~e~~ `f**g**`'), '<p><strong>a <em>b</em> c</strong> <em>d</em> <del>e</del> <code>f**g**</code></p>');
  assert.equal(md('*a **b** c* y ***d***'), '<p><em>a <strong>b</strong> c</em> y <strong><em>d</em></strong></p>');
});

test('no toma como formato lo que no lo es', () => {
  for (const t of ['2 * 3 * 4', 'snake_case_largo y mi__var__x', 'src/**/*.js', '** suelto', '#123 sin espacio']) assert.equal(md(t), `<p>${t}</p>`);
  assert.equal(md('Fue en\n2026. Buen año'), '<p>Fue en<br></br>2026. Buen año</p>');
  assert.equal(md('\\*no\\*'), '<p>*no*</p>');
});

test('títulos, separador y saltos de línea', () => {
  assert.equal(md('# Uno\n### Dos ##\n\na\nb\n\n---'), '<h4>Uno</h4><h5>Dos</h5><p>a<br></br>b</p><hr></hr>');
});

test('listas anidadas, con número inicial y con párrafos', () => {
  assert.equal(md('Va:\n- a\n  - b\n- c'), '<p>Va:</p><ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(md('1. a\n\n   más\n2. b'), '<ol><li><p>a</p><p>más</p></li><li><p>b</p></li></ol>');
  assert.equal(parseMarkdown('4. x\n5. y')[0].attrs.start, 4);
  assert.equal(md('1. a\n   ```sh\n   ls\n   ```\n2. b'), '<ol><li>a<pre><code>ls</code></pre></li><li>b</li></ol>');
});

test('lista de tareas', () => {
  const boxes = all(parseMarkdown('- [x] a\n- [ ] b'), 'input');
  assert.deepEqual(boxes.map((b) => b.attrs.checked), [true, false]);
});

test('bloques de código: conservan el contenido y toleran que falte el cierre', () => {
  assert.equal(md('```js\n  a **b**\n\n<i>\n```\nfin'), '<pre><code>  a **b**\n\n<i></code></pre><p>fin</p>');
  assert.equal(md('````\n```\nx\n```\n````'), '<pre><code>```\nx\n```</code></pre>');
  assert.equal(md('```\nsin cierre'), '<pre><code>sin cierre</code></pre>');
});

test('tablas', () => {
  const t = parseMarkdown('| a | b |\n|---|--:|\n| `x\\|y` | 1 |\n| solo |');
  assert.equal(t.map(show).join(''), '<div><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td><code>x|y</code></td><td>1</td></tr><tr><td>solo</td><td></td></tr></tbody></table></div>');
  assert.equal(all(t, 'td')[1].attrs.class, 'right');
  assert.equal(md('a | b\nc'), '<p>a | b<br></br>c</p>');
});

test('citas', () => {
  assert.equal(md('> a\n> - b\n\nc'), '<blockquote><p>a</p><ul><li>b</li></ul></blockquote><p>c</p>');
});

test('enlaces: solo http, https y mailto', () => {
  const href = (t) => all(parseMarkdown(t), 'a').map((a) => a.attrs.href);
  assert.deepEqual(href('[x](https://a.com/b_(c)) y https://b.com/d.'), ['https://a.com/b_(c)', 'https://b.com/d']);
  assert.deepEqual(href('(ver https://a.com/x)'), ['https://a.com/x']);
  assert.deepEqual(href('[a](javascript:alert(1)) [b](JaVaScRiPt:x) [c](data:text/html,x) [d](file:///etc/passwd) [e](src/a.js:4)'), []);
  assert.deepEqual(href('[https://a.com](https://b.com)'), ['https://b.com/']); // sin enlaces anidados
  assert.equal(all(parseMarkdown('[a.js](src/a.js)'), 'span')[0].attrs.title, 'src/a.js');
});

test('el HTML queda como texto y las imágenes no se cargan', () => {
  assert.equal(md('<script>alert(1)</script>'), '<p><script>alert(1)</script></p>');
  assert.equal(typeof parseMarkdown('<img src=x onerror=alert(1)>')[0].children[0], 'string');
  const img = parseMarkdown('![foto](https://a.com/x.png)');
  assert.equal(all(img, 'img').length, 0);
  assert.equal(all(img, 'a')[0].children[0], 'foto');
});

test('textos vacíos, profundos o enormes no lo rompen', () => {
  assert.deepEqual(parseMarkdown(null), []);
  parseMarkdown('>'.repeat(5000) + ' x');
  parseMarkdown(Array.from({ length: 200 }, (_, i) => '  '.repeat(i) + '- x').join('\n'));
  const start = Date.now();
  for (const s of ['*', '**', '_', '`', '[', '![', '~~', '[a](', '*a ', '**a ', '| ', '<https://', '- ', '`a``', '(']) parseMarkdown(s.repeat(5000));
  assert.ok(Date.now() - start < 3000, `tardó ${Date.now() - start} ms`);
});
