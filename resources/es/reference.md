---
title: Referencia de Markdown
description: Todo lo que Mypora puede mostrar, en un documento.
tags: [markdown, referencia]
---

# Referencia de Markdown

Mypora es un editor de Markdown con **vista previa integrada**: lo que escribes se muestra ya con formato, y los símbolos de Markdown solo aparecen mientras el cursor está dentro. Haz clic en cualquier texto con formato para ver (y cambiar) su Markdown, o pulsa <kbd>⌘</kbd> <kbd>/</kbd> (<kbd>Ctrl</kbd> <kbd>/</kbd> en Windows) para pasar al modo código.

Este documento es una copia de prueba: edítalo con libertad y guárdalo donde quieras con <kbd>⌘</kbd> <kbd>S</kbd>.

[toc]

## Títulos

Empieza una línea con entre uno y seis `#` (`# Título 1` … `###### Título 6`), o subraya una línea con `===` (nivel 1) o `---` (nivel 2). Los títulos de este documento son de nivel 1 y 2; los más pequeños se ven así:

### Título 3
#### Título 4
##### Título 5
###### Título 6

Usa <kbd>⌘</kbd> <kbd>1</kbd> … <kbd>⌘</kbd> <kbd>6</kbd> para convertir un párrafo en título y <kbd>⌘</kbd> <kbd>0</kbd> para volver a párrafo. Los títulos aparecen en el esquema (<kbd>⌃</kbd> <kbd>⌘</kbd> <kbd>1</kbd>) y en el índice de arriba.

## Párrafos y saltos de línea

Los párrafos se separan con una línea en blanco. <kbd>Intro</kbd> empieza un párrafo nuevo; <kbd>Mayús</kbd> <kbd>Intro</kbd> inserta un salto de línea dentro del mismo.
Una línea que termina con dos espacios o una barra invertida\
continúa en una línea nueva.

## Formato del texto

| Escribes | Obtienes |
| --- | --- |
| `**negrita**` o `__negrita__` | **negrita** |
| `*cursiva*` o `_cursiva_` | *cursiva* |
| `***negrita y cursiva***` | ***negrita y cursiva*** |
| `~~tachado~~` | ~~tachado~~ |
| `==resaltado==` | ==resaltado== |
| `<u>subrayado</u>` | <u>subrayado</u> |
| `` `código en línea` `` | `código en línea` |
| `H~2~O` (subíndice) | H~2~O |
| `x^2^` (superíndice) | x^2^ |
| `<kbd>Ctrl</kbd>` | <kbd>Ctrl</kbd> |
| `$e^{i\pi} + 1 = 0$` | $e^{i\pi} + 1 = 0$ |
| `:tada:` | :tada: |

Los caracteres con significado especial se pueden escribir con una barra invertida delante: \*sin cursiva\*, \`sin código\`, \# sin título.

## Enlaces

- Enlace directo: [GitHub](https://github.com "Un título opcional")
- Enlaces automáticos: <https://example.com>, www.example.com y hola@example.com
- Enlace por referencia: [CommonMark][commonmark] y [GFM]
- Enlace a un título de este documento: [ir a Tablas](#tablas)
- Los enlaces a archivos locales son relativos al documento: `[notas](notas/pendiente.md)`

[commonmark]: https://commonmark.org "CommonMark"
[GFM]: https://github.github.com/gfm/

Mantén pulsado <kbd>⌘</kbd> (<kbd>Ctrl</kbd> en Windows) y haz clic en un enlace para abrirlo. Los enlaces a otros archivos Markdown se abren en Mypora.

## Imágenes

![Mypora banner](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='480'%20height='120'%20viewBox='0%200%20480%20120'%3E%3Cdefs%3E%3ClinearGradient%20id='g'%20x1='0'%20x2='1'%20y1='0'%20y2='1'%3E%3Cstop%20offset='0'%20stop-color='%234f8cff'/%3E%3Cstop%20offset='1'%20stop-color='%23a855f7'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect%20width='480'%20height='120'%20rx='16'%20fill='url%28%23g%29'/%3E%3Ctext%20x='240'%20y='72'%20font-family='Helvetica,%20Arial,%20sans-serif'%20font-size='40'%20font-weight='700'%20fill='white'%20text-anchor='middle'%3EMypora%3C/text%3E%3C/svg%3E "Las imágenes pueden tener título")

Usa `![texto alternativo](ruta/imagen.png "título opcional")`. Pega o arrastra una imagen al documento y Mypora la copia junto a tu archivo (ver *Ajustes → Imágenes*). Funcionan las rutas locales, las direcciones `https://` y las URI `data:`. Para controlar el tamaño, usa HTML: `<img src="imagen.png" width="200">`.

## Listas

- Las listas con viñetas empiezan con `-`, `*` o `+`
- Pulsa <kbd>Tab</kbd> / <kbd>Mayús</kbd> <kbd>Tab</kbd> para aumentar o reducir la sangría
  - Elemento anidado
    - Más adentro todavía
- Pulsa <kbd>Intro</kbd> dos veces para terminar la lista

1. Las listas numeradas empiezan con un número
2. La numeración se mantiene en orden mientras editas
   1. También se anidan
   2. Así

- [x] Las listas de tareas usan `- [ ]` y `- [x]`
- [x] Haz clic en una casilla para marcarla
- [ ] Tarea pendiente

## Citas

> Una cita empieza con `>`.
>
> > Las citas se pueden anidar
> > y contener otro **Markdown**:
> >
> > - incluso listas
>
> — Alguien famoso

## Cuadros destacados

Avisos al estilo de GitHub:

> [!NOTE]
> Información útil que conviene saber aunque se lea por encima.

> [!TIP]
> Un consejo para hacer las cosas mejor o con menos esfuerzo.

> [!IMPORTANT]
> Información clave para lograr el objetivo.

> [!WARNING]
> Algo urgente que requiere atención para evitar problemas.

> [!CAUTION]
> Avisa de los riesgos de ciertas acciones.

## Código

El `código` en línea va entre acentos graves. Los bloques indican su lenguaje para colorear la sintaxis:

```javascript
// Fibonacci with memoisation
const fib = (n, memo = new Map()) => {
  if (n < 2) return n
  if (!memo.has(n)) memo.set(n, fib(n - 1, memo) + fib(n - 2, memo))
  return memo.get(n)
}
console.log(fib(90)) // 2880067194370816000
```

```python
from dataclasses import dataclass

@dataclass
class Point:
    x: float
    y: float

    def length(self) -> float:
        return (self.x ** 2 + self.y ** 2) ** 0.5
```

```rust
fn main() {
    let words = ["live", "preview", "markdown"];
    for (i, w) in words.iter().enumerate() {
        println!("{i}: {}", w.to_uppercase());
    }
}
```

```diff
- removed line
+ added line
```

    El código con sangría (cuatro espacios) también funciona.

Escribe ` ``` ` seguido del nombre del lenguaje y pulsa <kbd>Intro</kbd> para empezar un bloque. Cada bloque tiene un botón para copiar.

## Tablas

| A la izquierda | Centrado | A la derecha |
| :----------- | :------: | ------------: |
| Manzanas     | 🍎       | 1.20          |
| Plátanos     | 🍌       | 0.55          |
| **Cerezas**  | 🍒       | 12.00         |

Haz clic en una tabla para editar sus celdas. <kbd>Tab</kbd> pasa a la celda siguiente, <kbd>Intro</kbd> añade una fila, y la barra que aparece encima añade o quita filas y columnas y cambia la alineación. Inserta una tabla nueva con <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>T</kbd> (<kbd>Ctrl</kbd> <kbd>T</kbd>).

## Fórmulas

Las fórmulas en línea van entre signos de dólar: $\sqrt{a^2 + b^2}$. Las fórmulas en bloque usan `$$`:

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
\qquad
\mathbf{A} = \begin{pmatrix} a & b \\ c & d \end{pmatrix}
$$

$$
\sum_{n=1}^{\infty} \frac{1}{n^2} = \frac{\pi^2}{6}
$$

Las fórmulas se dibujan con KaTeX, compatible con casi todo el modo matemático de LaTeX: `\begin{aligned}`, `\cases`, `\frac`, matrices y química (`\ce{H2O}`).

## Diagramas

Los diagramas también son bloques de código: haz clic en uno para editar su texto.

### Mermaid

```mermaid
flowchart LR
    A[Write Markdown] --> B{Looks good?}
    B -- Yes --> C[Export to PDF]
    B -- No --> D[Keep editing]
    D --> B
```

```mermaid
sequenceDiagram
    participant U as You
    participant M as Mypora
    participant D as Disk
    U->>M: Type text
    M-->>U: Render it in place
    U->>M: ⌘S
    M->>D: Save file.md
    D-->>M: OK
```

```mermaid
classDiagram
    class Document {
        +String path
        +String text
        +save()
    }
    class Editor {
        +Document doc
        +render()
    }
    Editor --> Document
```

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Review : submit
    Review --> Draft : changes requested
    Review --> Published : approve
    Published --> [*]
```

```mermaid
gantt
    title Release plan
    dateFormat YYYY-MM-DD
    section Design
    Sketches      :done,    d1, 2025-01-06, 5d
    Prototype     :active,  d2, after d1, 7d
    section Build
    Editor        :         b1, after d2, 14d
    Export        :         b2, after b1, 5d
```

```mermaid
pie showData
    title Time spent writing
    "Drafting" : 45
    "Editing" : 30
    "Formatting" : 5
    "Procrastinating" : 20
```

```mermaid
mindmap
  root((Markdown))
    Text
      Emphasis
      Links
    Blocks
      Lists
      Tables
      Code
    Extras
      Math
      Diagrams
```

Mermaid también dibuja diagramas entidad-relación, cronologías, diagramas de Sankey, gráficos XY, de bloques, de arquitectura y más: mira [mermaid.js.org](https://mermaid.js.org).

### Graphviz

```dot
digraph G {
    rankdir=LR
    node [shape=box, style="rounded,filled", fillcolor="#e8f0fe", fontname="Helvetica"]
    Markdown -> HTML -> PDF
    Markdown -> "Live preview"
}
```

### Flowchart.js

```flow
st=>start: Start
op=>operation: Write something
cond=>condition: Finished?
e=>end: Publish
st->op->cond
cond(yes)->e
cond(no)->op
```

### Gráficos (ECharts)

```echarts
{
  "xAxis": { "type": "category", "data": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
  "yAxis": { "type": "value" },
  "series": [{ "data": [820, 932, 901, 934, 1290, 1330, 1320], "type": "line", "smooth": true }],
  "height": 300
}
```

### Mapas mentales (Markmap)

```markmap
# Mypora
## Writing
- Live preview
- Source mode
## Output
- HTML
- PDF
```

### Música (notación ABC)

```abc
X:1
T:Twinkle, Twinkle
M:4/4
L:1/4
K:C
C C G G | A A G2 | F F E E | D D C2 |
```

### PlantUML

Los diagramas PlantUML los dibuja un servidor externo, así que Mypora pide permiso antes de enviar nada. En *Ajustes → Diagramas* puedes permitirlo siempre, desactivarlo o usar tu propio servidor:

```plantuml
Alice -> Bob: Hello
Bob --> Alice: Hi!
```

## Notas al pie

Las notas al pie mantienen el texto legible.[^1] También pueden tener nombre.[^nota]

[^1]: Esta es la primera nota al pie.
[^nota]: Las notas pueden contener **formato** y [enlaces](https://example.com).

## Emoji

Escribe `:nombre:` — :smile: :rocket: :sparkles: :thumbsup: :heart: :warning: — o usa directamente cualquier emoji 🎉.

## HTML

Markdown puede contener HTML para lo que no tiene sintaxis propia:

<details>
<summary>Haz clic para desplegar</summary>

Contenido oculto, con **Markdown** dentro.

</details>

<p align="center">Texto centrado con palabras <mark>marcadas</mark>, <sup>superíndice</sup>, <sub>subíndice</sub> y <span style="color: #d9480f">texto en color</span>.</p>

También funcionan los vídeos, el audio y el contenido incrustado:

```html
<video src="clip.mp4" controls width="480"></video>
<iframe width="560" height="315" src="https://www.youtube.com/embed/VIDEO_ID"></iframe>
```

Se eliminan los scripts, los formularios y los estilos que podrían romper el editor.

## Líneas horizontales

Tres o más `-`, `*` o `_` solos en una línea:

---

## Propiedades del documento

Un bloque YAML entre líneas `---` al principio del documento guarda sus datos (como el de este archivo). Su `title` se usa en los documentos exportados.

## Índice

Escribe `[toc]` solo en una línea para insertar un índice que se actualiza, como el del principio de este documento.

## Atajos de teclado

| Acción | macOS | Windows |
| --- | --- | --- |
| Negrita / Cursiva / Subrayado | ⌘B / ⌘I / ⌘U | Ctrl+B / Ctrl+I / Ctrl+U |
| Código en línea | ⌃\` | Ctrl+Shift+\` |
| Tachado | ⌃⇧\` | Alt+Shift+5 |
| Resaltado | ⌘⇧H | Ctrl+Shift+H |
| Fórmula en línea | ⌃M | Ctrl+M |
| Enlace | ⌘K | Ctrl+K |
| Título 1–6 / Texto normal | ⌘1–⌘6 / ⌘0 | Ctrl+1–Ctrl+6 / Ctrl+0 |
| Subir / bajar nivel de título | ⌘= / ⌘- | Ctrl+= / Ctrl+- |
| Tabla | ⌘⌥T | Ctrl+T |
| Bloque de código | ⌘⌥C | Ctrl+Shift+K |
| Bloque de fórmula | ⌘⌥B | Ctrl+Shift+M |
| Cita | ⌘⌥Q | Ctrl+Shift+Q |
| Lista numerada / con viñetas / de tareas | ⌘⌥O / ⌘⌥U / ⌘⌥X | Ctrl+Shift+[ / Ctrl+Shift+] / Ctrl+Shift+X |
| Modo código | ⌘/ | Ctrl+/ |
| Barra lateral | ⌘⇧L | Ctrl+Shift+L |
| Esquema / Archivos | ⌃⌘1 / ⌃⌘3 | Ctrl+Shift+1 / Ctrl+Shift+3 |
| Modo concentración / Modo máquina de escribir | F8 / F9 | F8 / F9 |
| Buscar / Reemplazar | ⌘F / ⌘⌥F | Ctrl+F / Ctrl+H |
| Copiar como Markdown | ⌘⇧C | Ctrl+Shift+C |
| Pegar sin formato | ⌘⇧V | Ctrl+Shift+V |
| Exportar como PDF | ⌘⌥E | Ctrl+Alt+E |
| Imprimir | ⌘P | Ctrl+P |
