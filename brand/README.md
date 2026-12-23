# Marca de Taro's Tools

La t con plantita es la misma de toda la familia Taros (Taros Money en amarillo, Taros Fits en naranja). Taro's Tools la usa en violeta y verde.

## Qué se usa dónde

| Archivo | Dónde va |
|---|---|
| `taros-tools-logo.svg` | **Logo principal.** Todo lo que se ve desde afuera: ícono de la pestaña (`/favicon.svg`, `.ico`, PNG), ícono del celu y de la app (`manifest.json`, `apple-touch-icon.png`), imagen para compartir el link (`og-image.png`) y la extensión de Chrome. |
| `taros-tools-pixel.svg` | Adentro de la página: el logo del encabezado (va inline en `index.html`, con los colores de los tokens `--brand-*`). |
| `taros-tools-t.svg` | La t suelta, sin fondo, para poner al lado del nombre más adelante. Cambia sola entre modo claro y oscuro. |
| `taros-tools-t-sobre-oscuro.svg` / `-sobre-claro.svg` | La t suelta con colores fijos, para cuando sabés de qué color es el fondo. |
| `tarito.webp` | Tarito, la mascota de la familia (sacado de Taros Money). En Taro's Tools es un easter egg al final de la columna de extras: cambia de cara cada vez que lo tocás. |

## Colores

Son fijos: no cambian con el tema ni con la paleta que elige cada persona. En el CSS están en `:root` como `--brand-violet`, `--brand-ink` y `--brand-green`.

- Violeta del fondo: `#4b3fa8`
- t: `#faf9fe` (contraste 7.8 a 1 contra el violeta)
- Hojas: `#7fbf8f` (3.8 a 1 contra el violeta; el mínimo para un dibujo es 3 a 1)
- t suelta sobre oscuro: `#9184d9` y hojas `#7fbf8f`; sobre claro: `#4b3fa8` y hojas `#2b7a4a`

## Reglas

- No uses blanco sobre el violeta claro `#9184d9`: da 2.7 a 1 y no se lee bien. Por eso el cuadradito usa el violeta oscuro.
- No estires, rotes ni cambies los colores del logo.
- Los PNG se generan a partir del SVG; si cambia el dibujo, hay que volver a exportarlos todos.
