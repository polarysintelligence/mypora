# Mypora 0.1.0-beta.1: release notes

First public beta, for Mac and Windows. [Versión en español](notas-de-la-version.md)

Mypora is an editor for notes, documents and books. Text shows its formatting as you write, and is saved in simple files that stay on your computer.

> **Before you install**
>
> - **The app is not signed.** Mac and Windows show a warning the first time you open it. The [installation guide](install.md) explains what to do.
> - **Not tested on Windows**: neither the installer, nor the portable version, nor the app.
> - **Not tested on Macs with an Apple chip** (M1, M2…).
> - Tested only on a Mac with an Intel processor and macOS 14.

## What’s new

**Start without knowing anything**

- The first launch opens a welcome document to practise on. Find it again in **Help › Getting Started**.
- Format bar: headings, bold, italic, underline, highlight, lists, quotes, links, pictures, tables and more, without writing code. Hide it in **View › Format Bar**.
- Links are created and edited in a dialog instead of by typing brackets.
- A **PDF** button that is always in sight. When it’s done, open the file straight from the message.
- Interface in English and Spanish. It follows the system language, and you can change it in Settings without restarting.
- Menus reorganised with everyday names, plus an **Insert** menu.

**Privacy**

- PlantUML diagrams are drawn by an external server. They used to be sent without warning; now **nothing is sent without your permission**, given for one document or for good. Mypora also asks before exporting or printing.
- If you change the server, it asks again.

**If you already use Markdown**

Nothing was removed: source mode, formulas, diagrams, CSS themes, HTML and every shortcut are still there. One change: ⌘K / Ctrl+K now opens the link dialog; in source mode it still inserts the syntax directly.

## What connects to the internet

Mypora has no accounts, statistics or automatic updates. It only connects when:

- A document contains pictures, videos or embeds from the web: they load from their address when shown.
- You have allowed PlantUML diagrams. An exported HTML page with them also loads them from the server each time someone opens it.
- On Windows, the spelling checker may download a dictionary.
- You click a link.

## Known limitations

- It doesn’t update itself: download each new version.
- Placing the cursor on formatted text shows its symbols (`**`, `#`…). This is intended, but may surprise you.
- Save the document before adding pictures, so they are copied next to it. Otherwise they stay in an internal Mypora folder and the document won’t find them on another computer.
- PDFs have no page numbers.
- There is no Word export.
- Some diagram and formula errors contain technical text in English.

## Licenses

Mypora is free software (MIT license). The licenses of everything it includes are in **Help › Licenses**.

## This is a beta

Back up anything important. If something fails, tell us what you were doing, what you expected and which system you use, without including private text.
