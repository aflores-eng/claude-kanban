# Tablero de sesiones de Claude

Un kanban local con todas tus sesiones de Claude Code: terminal (CLI), app de escritorio y VS Code. Sirve para no olvidar sesiones que dejaste a medias.

## Uso

```bash
npm start
```

Luego abre http://localhost:4777. No necesita `npm install`, solo Node 18 o más nuevo.

## De dónde salen los datos

Todas las variantes de Claude Code guardan cada sesión en `~/.claude/projects/<carpeta>/<id>.jsonl`. El tablero solo **lee** esos archivos. Lo único que escribe está en `data/`: `board.json`, donde quedan tus notas, las columnas que cambias a mano y las sesiones fijadas, y sus respaldos.

Por cada sesión muestra:

- el título (el que le pusiste, o el que generó Claude) y el proyecto, la carpeta, la rama y el enlace al repo
- el origen: CLI, escritorio o VS Code
- el resumen de "dónde quedó" que Claude escribe cuando te alejas, si existe
- tu último mensaje y la última respuesta de Claude, con su formato (listas, tablas, código y enlaces)
- el estado actual del repo: cuántos archivos tiene sin commit
- el comando para retomarla (`claude --resume <id>`) y un botón que lo abre en Terminal

## Vistas

A la izquierda está la lista de proyectos; los que tienen sesiones abiertas van primero, con su contador. Los worktrees y las subcarpetas de un repositorio se agrupan con él; un submódulo cuenta como proyecto aparte. El proyecto y el origen que elijas filtran las dos vistas, y las dos muestran arriba los mismos indicadores:

- **Pendientes:** sesiones en Esperándote y Olvidada.
- **Costo estimado, 7 días:** comparado con los 7 días anteriores.
- **Costo estimado, 30 días.**
- **Archivos sin commit:** en los repos de sesiones que no están terminadas.

Debajo cambia lo que ves:

- **Tablero:** la búsqueda y las cuatro columnas. Clic en una tarjeta abre el detalle, donde también puedes cambiarla de columna sin arrastrar.
- **Resumen** (`#resumen`): el detalle de los indicadores, con el costo por día de las últimas dos semanas, el de 30 días por proyecto y por modelo, y los archivos sin commit por repo.

### Qué es el costo

Claude Code guarda en cada transcript un registro `cost-state` con `totalCostUSD`: lo que costarían los tokens de esa sesión a precio de API, más el detalle por modelo. El tablero reparte ese acumulado por día según cuándo hubo actividad. Si usas un plan Pro o Max, no es lo que pagas; sirve para comparar sesiones y proyectos.

## Diseño

Interfaz al estilo de Jira. Las reglas están en [DESIGN.md](DESIGN.md), basadas en el análisis de Bitbucket de [awesome-design-md](https://github.com/VoltAgent/awesome-design-md). El historial está en [docs/design-iterations.md](docs/design-iterations.md). Los íconos son de [Tabler Icons](https://github.com/tabler/tabler-icons) (MIT), en SVG en línea en `public/icons.js`.

## Columnas

| Columna | Regla automática |
|---|---|
| Activa | Actividad en los últimos 15 min y Claude no ha terminado su turno ni te hizo una pregunta |
| Esperándote | Menos de 3 días sin actividad |
| Olvidada | 3 días o más sin actividad |
| Terminada | Solo a mano (arrastra la tarjeta) |

Si mueves una tarjeta a mano, se queda ahí hasta que la sesión tenga actividad nueva; entonces vuelve a la regla automática. El mensaje que sale al moverla trae **Deshacer** durante 8 segundos; también sirve Cmd+Z o Ctrl+Z. Las sesiones con más de 30 días se ocultan, salvo que actives "Incluir sesiones de más de 30 días".

**Terminada** muestra solo lo que moviste ahí hoy; **Mostrar todas** trae las demás. Al buscar siempre se revisan todas.

Puedes cambiar los umbrales con variables de entorno:

```bash
ACTIVE_MINUTES=10 FORGOTTEN_DAYS=2 OLD_DAYS=60 PORT=4777 npm start
```

## Avisos

El botón **Avisos**, arriba a la derecha, prende las notificaciones del navegador. Llegan cuando una sesión pasa a Esperándote porque Claude terminó su turno, te hizo una pregunta o lleva 15 minutos sin actividad (quizá espera un permiso). Clic en el aviso abre esa sesión.

Necesitan una pestaña del tablero abierta, aunque esté en segundo plano. Si estás viendo el tablero, sale solo un mensaje en la página.

## Respaldos

`data/board.json` no se puede reconstruir, así que cada cambio deja una copia en `data/backups/`:

- `anterior.json`: cómo estaba justo antes del último cambio
- `board-AAAA-MM-DD.json`: cómo empezó cada día con cambios; se guardan los últimos 14

Si `board.json` falta o está dañado, el servidor usa la copia más nueva que sirva y lo avisa en la terminal. El archivo dañado se conserva como `data/board-danado-….json`. Para volver a un día anterior, copia ese respaldo sobre `data/board.json`.

Las pruebas se corren con `npm test`.

## Seguridad

El servidor solo escucha en `127.0.0.1` y rechaza peticiones de otros orígenes, para que ninguna página web abierta en tu navegador pueda usarlo.

## Licencia

[MIT](LICENSE). No cubre el material de terceros: los íconos de Tabler (MIT, de sus autores) ni el análisis de getdesign.md en que se basa `DESIGN.md`, que tiene [su propia licencia](https://getdesign.md/license).
