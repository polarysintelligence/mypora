# Mypora 0.1.0-beta.1: notas de la versión

Primera beta pública, para Mac y Windows. [English version](release-notes.md)

Mypora es un editor para escribir apuntes, documentos y libros. El texto se ve con su formato mientras escribes y se guarda en archivos sencillos que se quedan en tu ordenador.

> **Antes de instalar**
>
> - **La app no está firmada.** Mac y Windows avisan la primera vez que se abre. La [guía de instalación](instalacion.md) explica qué hacer.
> - **No se ha probado en Windows**: ni el instalador, ni la versión portable, ni la app.
> - **No se ha probado en Mac con chip Apple** (M1, M2…).
> - Solo se ha probado en un Mac con procesador Intel y macOS 14.

## Lo nuevo

**Para empezar sin saber nada**

- La primera vez se abre un documento de bienvenida para practicar. Vuelve a estar en **Ayuda › Primeros pasos**.
- Barra de formato: títulos, negrita, cursiva, subrayado, resaltado, listas, citas, enlaces, imágenes, tablas y más, sin escribir código. Se oculta en **Visualización › Barra de formato**.
- Los enlaces se crean y se editan en un cuadro de diálogo, no escribiendo corchetes.
- Botón **PDF** siempre a la vista. Al terminar, puedes abrir el archivo desde el propio aviso.
- Interfaz en español e inglés. Usa el idioma del sistema y se cambia en Ajustes, sin reiniciar.
- Menús reordenados con nombres corrientes y un menú **Insertar**.

**Privacidad**

- Los diagramas PlantUML los dibuja un servidor externo. Antes se enviaban sin avisar; ahora **no se envía nada sin tu permiso**, que puedes dar solo para un documento o para siempre. También se pregunta antes de exportar o imprimir.
- Si cambias de servidor, se vuelve a pedir permiso.

**Para quien ya usa Markdown**

No se ha quitado nada: modo código, fórmulas, diagramas, temas CSS, HTML y todos los atajos siguen ahí. Un cambio: ⌘K / Ctrl+K abre ahora el diálogo de enlace; en modo código sigue insertando la sintaxis directamente.

## Qué se conecta a internet

Mypora no tiene cuentas, estadísticas ni actualizaciones automáticas. Solo se conecta en estos casos:

- Un documento contiene imágenes, vídeos o contenido incrustado de la web: se cargan de su dirección al mostrarlo.
- Has permitido los diagramas PlantUML. Una página HTML exportada con ellos también los carga del servidor cada vez que alguien la abre.
- En Windows, el corrector ortográfico puede descargar un diccionario.
- Haces clic en un enlace.

## Limitaciones conocidas

- No se actualiza sola: hay que descargar cada versión nueva.
- Al poner el cursor sobre un texto con formato aparecen sus símbolos (`**`, `#`…). Es así a propósito, pero puede sorprender.
- Guarda el documento antes de añadir imágenes: así se copian a su lado. Si no, quedan en una carpeta interna de Mypora y el documento no las encontrará en otro ordenador.
- El PDF no lleva números de página.
- No exporta a Word.
- Los nombres internos de algunos errores de diagramas y fórmulas aparecen en inglés.

## Licencias

Mypora es software libre (licencia MIT). Las licencias de todo lo que incluye están en **Ayuda › Licencias**.

## Es una beta

Haz copia de lo importante. Si algo falla, cuenta qué hacías, qué esperabas y qué sistema usas, sin incluir textos privados.
