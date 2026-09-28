export interface DocStats {
  words: number
  characters: number
  lines: number
  /** Estimated reading time in minutes. */
  minutes: number
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’_-]*/gu

/** Visible text of Markdown source (approximate: syntax, URLs, HTML tags and front matter removed). */
export function visibleText(src: string): string {
  return src
    .replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t>]*(?:`{3,}|~{3,}).*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/^[ \t>]*(?:#{1,6}[ \t]|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+)/gm, '')
    .replace(/[*_~=`#|\\$^]/g, ' ')
}

export function docStats(src: string): DocStats {
  const text = visibleText(src)
  const cjk = text.match(CJK)?.length ?? 0
  const words = (text.replace(CJK, ' ').match(WORD)?.length ?? 0) + cjk
  const characters = text.replace(/\s+/g, '').length
  const lines = src ? src.split('\n').length : 0
  return { words, characters, lines, minutes: Math.max(1, Math.round(words / 230)) }
}
