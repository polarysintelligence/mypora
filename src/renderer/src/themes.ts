import { BUILTIN_THEMES, type ThemeInfo } from '@shared/types'
import githubCss from './styles/themes/github.css?inline'
import paperCss from './styles/themes/paper.css?inline'
import academicCss from './styles/themes/academic.css?inline'
import nightCss from './styles/themes/night.css?inline'
import nordCss from './styles/themes/nord.css?inline'

const BUILTIN_CSS: Record<string, string> = {
  github: githubCss,
  paper: paperCss,
  academic: academicCss,
  night: nightCss,
  nord: nordCss
}

export interface LoadedTheme {
  id: string
  name: string
  css: string
  dark: boolean
}

export function builtinThemeCss(id: string): string {
  return BUILTIN_CSS[id] ?? BUILTIN_CSS.github
}

/**
 * Loads a theme's CSS. Custom themes may start from a built-in one with a `@base <id>` comment
 * (e.g. `/* @base nord *\/`); dark custom themes without one build on the Night theme so that
 * variables they don't set still fit a dark background.
 */
export async function loadTheme(id: string, customThemes: ThemeInfo[]): Promise<LoadedTheme> {
  const builtin = BUILTIN_THEMES.find((t) => t.id === id)
  if (builtin) return { id, name: builtin.name, css: BUILTIN_CSS[id], dark: builtin.dark }
  const info = customThemes.find((t) => t.id === id)
  if (info) {
    try {
      const css = await window.mypora.readCustomTheme(id)
      const base = /@base\s+([\w-]+)/.exec(css.slice(0, 4000))?.[1]
      const baseId = base && BUILTIN_CSS[base] ? base : info.dark ? 'night' : null
      const baseCss = baseId && baseId !== 'github' ? `${BUILTIN_CSS[baseId]}\n` : ''
      const dark = base && BUILTIN_CSS[base] && !/@(?:dark|light)\b/.test(css) ? !!BUILTIN_THEMES.find((t) => t.id === base)?.dark : info.dark
      return { id, name: info.name, css: baseCss + css, dark }
    } catch {
      // fall through to the default theme
    }
  }
  return { id: 'github', name: 'GitHub', css: BUILTIN_CSS.github, dark: false }
}
