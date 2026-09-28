import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { classHighlighter, highlightCode } from '@lezer/highlight'
import { escapeHtml } from '../editor/livePreview/shared'

/*
 * Syntax highlighting for exported code blocks, using the same Lezer parsers and `tok-*` classes as the
 * editor so themes style both identically.
 */

function describe(lang: string): LanguageDescription | null {
  return lang ? LanguageDescription.matchLanguageName(languages, lang, true) : null
}

/** Loads the parsers for the given fence languages (only needed once per language). */
export async function loadHighlighters(langs: Iterable<string>): Promise<void> {
  const pending: Promise<unknown>[] = []
  for (const lang of new Set(langs)) {
    const desc = describe(lang)
    if (desc && !desc.support) pending.push(desc.load().catch(() => undefined))
  }
  await Promise.all(pending)
}

/** Fence languages used in a Markdown document. */
export function fenceLanguages(source: string): string[] {
  const out = new Set<string>()
  for (const m of source.matchAll(/^[ \t>]*(?:[-*+]|\d+[.)])?[ \t]*(?:`{3,}|~{3,})[ \t]*\{?\.?([^\s`{}]+)/gm)) out.add(m[1].toLowerCase())
  return [...out]
}

/** Highlighted HTML for a code block, or null when the language isn't loaded or known. */
export function highlightSync(code: string, lang: string): string | null {
  const parser = describe(lang)?.support?.language.parser
  if (!parser) return null
  let html = ''
  try {
    highlightCode(
      code,
      parser.parse(code),
      classHighlighter,
      (text, classes) => {
        html += classes ? `<span class="${classes}">${escapeHtml(text)}</span>` : escapeHtml(text)
      },
      () => {
        html += '\n'
      }
    )
  } catch {
    return null
  }
  return html
}
