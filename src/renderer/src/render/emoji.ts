import emojiData from 'markdown-it-emoji/lib/data/full.mjs'
import emojiShortcuts from 'markdown-it-emoji/lib/data/shortcuts.mjs'

const data = emojiData as Record<string, string>

/** Returns the emoji for a `:shortcode:` name, or undefined when unknown. */
export function emojiFor(name: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : undefined
}

export { data as emojiData, emojiShortcuts }
