'use strict';
// Decide qué sesiones acaban de pasar a esperarte, comparando dos lecturas del tablero.
// prev: Map id -> { column, turnId } de la lectura anterior, o null en la primera.
// Se compara turnId y no solo la columna: un turno corto puede empezar y terminar entre dos lecturas.
function findWaiting(prev, sessions, { now = Date.now(), recentMs = 15 * 60_000 } = {}) {
  const next = new Map(sessions.map((s) => [s.id, { column: s.column, turnId: s.turnId || null }]));
  const found = [];
  if (prev) {
    for (const s of sessions) {
      if (s.column !== 'esperando' || s.manual) continue;
      const before = prev.get(s.id);
      const newTurn = s.turnId && s.turnId !== before?.turnId;
      if (!before && now - Date.parse(s.updated) > recentMs) continue; // apareció un archivo viejo
      if (newTurn) found.push({ session: s, reason: s.asking ? 'pregunta' : 'termino' });
      else if (before?.column === 'activa') found.push({ session: s, reason: 'inactiva' });
    }
  }
  return { next, found };
}
if (typeof module !== 'undefined') module.exports = { findWaiting };
