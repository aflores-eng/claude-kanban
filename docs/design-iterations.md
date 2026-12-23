# Iteraciones de diseño

Las reglas vienen de [impeccable](https://github.com/pbakaus/impeccable) y de la skill `frontend-design` de [anthropics/skills](https://github.com/anthropics/skills). La superficie es una herramienta de trabajo (modo **Operate** en impeccable): aquí importan más la lectura rápida y la consistencia que la expresión.

## Iteración 1: `critique` + `audit` del diseño original

Puntuación con las 10 heurísticas de Nielsen (0–4 cada una):

| Heurística | Nota | Por qué |
|---|---|---|
| Visibilidad del estado | 2 | No se ve cuánto cuestan las sesiones ni cuántas están pendientes |
| Coincidencia con el mundo real | 3 | Columnas claras; "tu turno" se entiende |
| Control y libertad | 2 | Solo se puede mover una tarjeta arrastrando con el mouse |
| Consistencia | 3 | Los chips se ven todos iguales, sin importar su peso |
| Prevención de errores | 2 | Mover una tarjeta no se puede deshacer de forma evidente |
| Reconocer antes que recordar | 3 | El detalle muestra el contexto completo |
| Flexibilidad y eficiencia | 1 | No funciona con teclado: las tarjetas son `div` sin foco |
| Estética y minimalismo | 2 | 4–5 chips por tarjeta compiten entre sí |
| Recuperación de errores | 2 | Los errores salen en un toast genérico |
| Ayuda | 2 | No se explica qué significa "costo" |
| **Total** | **22/40** | Aceptable |

Problemas, del más grave al menos grave:

- **P1** La paleta crema (#f6f5f2) con acento terracota (#c4623a) es justo el patrón "warm cream + terracotta" que `frontend-design` lista como cara genérica de IA.
- **P1** Barra de color en un solo lado de una tarjeta redondeada: impeccable la rechaza.
- **P1** Emoji (📌) y glifos Unicode (⎇, ×) usados como íconos.
- **P1** Sin foco de teclado visible; las tarjetas no son alcanzables con Tab y no hay otra forma de cambiar de columna sin arrastrar.
- **P2** Exceso de chips con el mismo peso: proyecto, rama, origen, "sin commit" y "tu turno" se ven iguales.
- **P2** Los filtros dependen del placeholder como etiqueta.
- **P2** Títulos de columna en mayúsculas con tracking amplio (estilo eyebrow).
- **P2** No hay datos agregados (costo, pendientes, repos sucios).
- **P3** Texto secundario de 12–12.5px; demasiado chico.
- **P3** Estado vacío genérico ("Nada por aquí") igual en todas las columnas y sin distinguir "no hay" de "los filtros lo ocultan".
- **P3** Terminada crece sin límite y entierra el tablero.
- **P3** Sin ruta para `prefers-reduced-motion`.

## Iteración 2: rediseño (`colorize`, `typeset`, `layout`, `distill`, `clarify`)

- **colorize:** paleta nueva en OKLCH con neutros fríos apenas teñidos y un solo acento índigo para acciones y foco. El modo oscuro se compone por separado, no es una inversión. El estado de cada columna lleva punto de color **y** texto, así el color nunca es la única señal.
- **typeset:** fuente del sistema (SF Pro en macOS), cuatro tamaños (12, 13, 14 y 20px más el de KPI) y dos pesos; cifras tabulares en KPIs y costos.
- **layout:** escala de espaciado base 4px; agrupación por proximidad; elevación declarada una sola vez (borde, sin sombra) excepto en el panel lateral.
- **distill:** tarjeta con título, resumen y una sola línea de meta; las marcas ("Tu turno", "N sin commit") solo aparecen cuando aplican y llevan ícono más texto.
- **clarify:** estados vacíos distintos por columna y por filtro; etiquetas reales en los filtros; botón "Usar columna automática" en lugar de "Volver a automática".
- Íconos de [Tabler](https://github.com/tabler/tabler-icons) en SVG en línea.
- Contador animado en los KPIs, idea tomada de Magic UI (`NumberTicker`), hecho en JS sin React.
- Control segmentado para el origen, patrón de Mantine.

## Iteración 3: `polish` + `audit`

Lo que se encontró al revisar el rediseño en el navegador, y cómo se corrigió:

- **P1** Los KPIs "Pendientes" (70) y "Archivos sin commit" (51) contaban sesiones de más de 30 días que el tablero oculta, así que no cuadraban con las columnas. Ahora usan la misma regla de antigüedad que el tablero (6 y 8). El costo sí cuenta todas las sesiones.
- **P3** En las tarjetas el nombre del proyecto se recortaba antes que la rama. Ahora la rama cede espacio primero.
- **P3** En móvil, "VS Code" se partía en dos líneas y el placeholder de búsqueda quedaba cortado: se ocultan los íconos del control segmentado y el placeholder pasó a "Buscar sesiones".
- **P3** La última respuesta larga se cortaba a la mitad sin aviso: ahora empieza con "…".

Verificado:

- Teclado: Tab llega a las tarjetas, Enter abre el detalle con el foco en "Cerrar", Esc lo cierra y devuelve el foco a la tarjeta, "/" enfoca la búsqueda. La columna se puede cambiar desde el detalle sin arrastrar.
- Contraste (WCAG) de todos los pares de texto en ambos modos: mínimo 4.55:1 (texto terciario sobre el fondo, modo claro).
- Sin desborde horizontal a 375px y sin errores en consola.
- `prefers-reduced-motion` desactiva transiciones y el contador animado.

Puntuación estimada tras el rediseño: 32/40 (Bueno). Lo que falta para subir: deshacer un movimiento desde el toast y atajos para mover tarjetas con el teclado sin abrir el detalle.

## Iteración 4: estilo Jira

Reemplaza la paleta índigo y la distribución de las iteraciones 2 y 3. Los tokens y sus fuentes están en [DESIGN.md](../DESIGN.md).

- Los proyectos pasan de una lista desplegable a un panel izquierdo. En pantallas de menos de 900px se vuelve a la lista desplegable.
- Los indicadores pasan a la pestaña Resumen, para que el tablero quede visible sin bajar. Se quitó el contador animado.
- Cada columna tiene su propio scroll y lo conserva al actualizarse en vivo.
- El detalle es un diálogo modal de dos columnas; el control segmentado de columna pasa a una lista desplegable de estado.
- Contraste de los pares de tokens de texto en ambos modos: mínimo 5.2:1.
