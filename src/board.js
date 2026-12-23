// Guarda lo que pones a mano (columnas, notas, fijadas) en board.json, sin perderlo:
// - cada cambio toma un candado y relee el archivo, así dos servidores abiertos no se pisan
// - se escribe en un temporal y se renombra, así nunca queda a medias
// - guarda la versión anterior y una copia por día; si el archivo se daña, usa la más nueva que sirva
const fs = require('node:fs');
const path = require('node:path');

const KEEP_DAYS = 14;
const LOCK_WAIT_MS = 3000; // cuánto espera su turno
const LOCK_STALE_MS = 10_000; // un candado más viejo es de un proceso que murió a la mitad
const DAILY_RE = /^board-\d{4}-\d{2}-\d{2}\.json$/;

function parse(raw) {
  const b = JSON.parse(raw);
  const ok = (x) => x && typeof x === 'object' && !Array.isArray(x);
  if (!ok(b) || !ok(b.sessions)) throw new Error('no tiene el formato esperado');
  return b;
}

function createBoard(dir, log = console.warn) {
  const file = path.join(dir, 'board.json');
  const backups = path.join(dir, 'backups');
  const previous = path.join(backups, 'anterior.json');
  let cache = null; // { key, board }

  function write(target, text) {
    const tmp = `${target}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, target);
  }

  function dailies() {
    try {
      return fs.readdirSync(backups).filter((f) => DAILY_RE.test(f)).sort().reverse();
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  }

  // Turno exclusivo entre procesos: crear el archivo con 'wx' falla si ya existe.
  function locked(fn) {
    fs.mkdirSync(dir, { recursive: true });
    const lock = path.join(dir, 'board.lock');
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lock, 'wx'));
        break;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(lock);
          continue;
        }
      } catch (e) {
        if (e.code !== 'ENOENT') throw e; // ENOENT: lo acaban de soltar
      }
      if (Date.now() > deadline) throw new Error('otro proceso está usando board.json; intenta de nuevo');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); // pausa de 5 ms
    }
    try {
      return fn();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }

  // Devuelve null si no hay ninguna copia que sirva.
  function fromBackup() {
    for (const f of [previous, ...dailies().map((d) => path.join(backups, d))]) {
      try {
        return { board: parse(fs.readFileSync(f, 'utf8')), from: f };
      } catch {}
    }
    return null;
  }

  function load() {
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (e) {
      // Otro error (permisos, disco) no significa "vacío": se avisa en vez de seguir y sobrescribir.
      if (e.code !== 'ENOENT') throw e;
      const b = fromBackup();
      if (!b) return { sessions: {} };
      log(`Falta ${file}; se recuperó de ${b.from}`);
      write(file, JSON.stringify(b.board, null, 2));
      return b.board;
    }
    try {
      return parse(raw);
    } catch (e) {
      const aside = path.join(dir, `board-danado-${Date.now()}.json`);
      fs.renameSync(file, aside);
      const b = fromBackup();
      log(`${file} está dañado (${e.message}). Se apartó en ${aside} y ${b ? `se recuperó de ${b.from}` : 'no había respaldo, así que empieza vacío'}`);
      const board = b ? b.board : { sessions: {} };
      write(file, JSON.stringify(board, null, 2));
      return board;
    }
  }

  function stamp() {
    try {
      const st = fs.statSync(file);
      return `${st.ino}:${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  // Para leer: solo vuelve a abrir el archivo si cambió. No modifiques lo que devuelve.
  function read() {
    const key = stamp();
    if (!cache || !key || cache.key !== key) {
      locked(() => {
        const board = load();
        cache = { key: stamp(), board };
      });
    }
    return cache.board;
  }

  function update(id, change) {
    locked(() => apply(id, change));
  }
  function apply(id, change) {
    const board = load();
    const before = JSON.stringify(board, null, 2);
    const entry = board.sessions[id] || {};
    change(entry);
    board.sessions[id] = entry;

    fs.mkdirSync(backups, { recursive: true });
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const daily = path.join(backups, `board-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`);
    if (fs.existsSync(file)) {
      if (!fs.existsSync(daily)) {
        write(daily, before);
        for (const old of dailies().slice(KEEP_DAYS)) fs.unlinkSync(path.join(backups, old));
      }
      write(previous, before);
    }
    write(file, JSON.stringify(board, null, 2));
    cache = null;
  }

  return { read, update };
}

module.exports = { createBoard };
