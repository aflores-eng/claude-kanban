# Diseño del tablero

Esta guía describe la interfaz tal como está en el código. Los valores viven en `public/styles.css`; si algo no coincide, manda el CSS.

La organización y los colores siguen el estilo de Jira porque es un tablero que mucha gente ya sabe leer. El proyecto no está afiliado a Atlassian ni usa sus logotipos.

## Qué debe lograr

1. **Ver qué te espera.** Al abrir el tablero se distingue qué sesiones necesitan respuesta y cuáles se quedaron olvidadas.
2. **Retomar sin releer todo.** La tarjeta dice de qué trata la sesión; el detalle, en qué quedó y con qué comando seguir.
3. **No estorbar.** Lo que cambia en vivo no mueve el scroll ni interrumpe un arrastre.

## Pantalla

| Zona | Contenido | Comportamiento |
|---|---|---|
| Barra superior | Nombre, conexión en vivo y Avisos | Fija, 48px |
| Panel izquierdo | Proyectos con su número de sesiones abiertas | 248px; se puede ocultar |
| Encabezado | Proyecto elegido, pestañas, filtros e indicadores | Igual en Tablero y Resumen |
| Tablero | Búsqueda y cuatro columnas | Cada columna tiene su propio scroll |
| Resumen | Costos y archivos sin commit | Dos paneles por fila |
| Detalle | Conversación a la izquierda, estado y datos a la derecha | Diálogo de hasta 1080px |

Al reducir el ancho:

- **1180px:** los indicadores pasan de cuatro a dos por fila.
- **900px:** el panel de proyectos se vuelve una lista desplegable y el detalle ocupa toda la pantalla.
- **700px:** las columnas se apilan y se desplaza la página completa.

## Color

Los componentes usan variables, no valores sueltos. Las excepciones son los colores que identifican algo, como avatares y orígenes, y el fondo de la tarjeta en modo oscuro.

| Variable | Para qué | Claro | Oscuro |
|---|---|---|---|
| `--surface` | Página, tarjetas y diálogo | `#ffffff` | `#1f1f21` |
| `--column` | Columnas y cajas de texto | `#f8f8f8` | `#18191a` |
| `--chip` | Etiquetas neutras y código | `#f0f1f2` | `#303134` |
| `--wash` | Elemento elegido o columna de destino | `#e9f2fe` | `#1c2b42` |
| `--text` | Texto principal | `#292a2e` | `#cecfd2` |
| `--text-2` | Texto secundario | `#505258` | `#a9abaf` |
| `--border` | Separadores | `#dddee1` | `#3d3f43` |
| `--border-strong` | Contorno de controles | `#8c8f97` | `#7e8188` |
| `--primary` | Acción principal, foco y selección | `#1868db` | `#669df1` |

Cada columna tiene un tono, que se repite en su ícono y en el estado del detalle:

| Columna | Tono |
|---|---|
| Activa | `info` |
| Esperándote | `warn` |
| Olvidada | `danger` |
| Terminada | `ok` |

El color nunca es la única señal: siempre hay un texto que dice lo mismo. El modo oscuro sigue la preferencia del sistema.

## Texto

Se usa la primera fuente instalada de la lista `--font`; no se descarga ninguna.

| Tamaño | Dónde |
|---|---|
| 24px | Título de la página y cifra de los indicadores |
| 20px | Título del detalle |
| 16px | Título de los paneles del Resumen |
| 14px | Todo lo demás |
| 12px | Fechas, ayudas, etiquetas, contadores y código |

La única excepción es la inicial del avatar, de 11px. El peso 500 es para títulos de tarjeta y controles, y el 600 para encabezados y cifras. Los números que se comparan usan cifras del mismo ancho.

## Forma

- Etiquetas y contadores: esquinas de 3px. Controles y tarjetas: 4px. Columnas, paneles y diálogo: 8px.
- Los controles miden 32px de alto.
- La sombra indica que algo se puede levantar o está encima de lo demás: tarjetas, detalle y mensajes. El resto se separa con una línea.

## Componentes

- **Tarjeta.** Título y resumen de dos líneas como máximo. Las etiquetas aparecen solo cuando avisan algo. Al pie van el origen, el proyecto y la antigüedad.
- **Terminada.** Muestra lo que moviste ahí hoy. El botón para ver todas queda fuera del scroll.
- **Columna vacía.** Distingue entre "no hay nada" y "los filtros lo ocultan".
- **Avatar de proyecto.** Inicial sobre un color que se calcula del nombre, para que no cambie entre visitas.
- **Mensajes.** Abajo a la izquierda. Si se puede deshacer, el mensaje dura 8 segundos y espera mientras tenga el mouse o el foco.
- **Respuestas de Claude.** Conservan títulos, listas, tablas y código. Lo que no cabe se desplaza dentro de su caja. Las rutas de archivo llevan subrayado punteado porque no son enlaces.
- **Íconos.** De Tabler, 16px. Acompañan a un texto; si van solos, llevan `aria-label`.

## Movimiento

El movimiento explica a dónde fue una tarjeta; no decora.

| Momento | Qué pasa | Duración |
|---|---|---|
| Arrastrar | La tarjeta se inclina 3° y la columna abre un hueco | 160 ms |
| Soltar | La tarjeta va a su lugar y las demás se acomodan | 260 ms |

Con `prefers-reduced-motion` los cambios son inmediatos.

## Teclado

- Tab llega a las tarjetas y Enter abre el detalle.
- Esc cierra el detalle y devuelve el foco a la tarjeta.
- `/` lleva a la búsqueda.
- Cmd+Z o Ctrl+Z deshace el último movimiento mientras se ve el mensaje.
- La lista de estado del detalle cambia la columna sin arrastrar.

## Al agregar algo

- Usa una variable existente antes de crear un color.
- Revísalo en modo claro, modo oscuro y a 375px de ancho.
- Comprueba que funcione sin mouse.
