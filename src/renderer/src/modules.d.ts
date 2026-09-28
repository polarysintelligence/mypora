declare module 'markdown-it-footnote' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
}

declare module 'markdown-it-mark' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
}

declare module 'markdown-it-sub' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
}

declare module 'markdown-it-sup' {
  import type { PluginSimple } from 'markdown-it'
  const plugin: PluginSimple
  export default plugin
}

declare module 'markdown-it-emoji' {
  import type { PluginWithOptions } from 'markdown-it'
  export interface EmojiOptions {
    defs?: Record<string, string>
    enabled?: string[]
    shortcuts?: Record<string, string | string[]>
  }
  export const bare: PluginWithOptions<EmojiOptions>
  export const light: PluginWithOptions<EmojiOptions>
  export const full: PluginWithOptions<EmojiOptions>
}

declare module 'markdown-it-emoji/lib/data/full.mjs' {
  const data: Record<string, string>
  export default data
}

declare module 'markdown-it-emoji/lib/data/shortcuts.mjs' {
  const data: Record<string, string | string[]>
  export default data
}

declare module 'plantuml-encoder' {
  export function encode(source: string): string
  export function decode(encoded: string): string
}

declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from 'turndown'
  type Plugin = (service: TurndownService) => void
  export const gfm: Plugin
  export const tables: Plugin
  export const strikethrough: Plugin
  export const taskListItems: Plugin
  export const highlightedCodeBlock: Plugin
}
