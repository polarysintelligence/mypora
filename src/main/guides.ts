import { app } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { UntitledDocument } from '@shared/types'
import { getLanguage, t } from '@shared/i18n'

/** Documents shipped with the app, in `resources/<language>/`. They open as unsaved copies. */
export type Guide = 'welcome' | 'reference' | 'shortcuts'

async function readResource(name: string): Promise<string> {
  try {
    return await readFile(join(app.getAppPath(), 'resources', getLanguage(), name), 'utf8')
  } catch {
    return `# ${t('This guide could not be found.')}\n`
  }
}

/** The keyboard shortcuts are the last section of the Markdown Reference. */
export function shortcutsSection(reference: string): string {
  const at = reference.lastIndexOf('\n## ')
  return at < 0 ? reference : reference.slice(at + 2)
}

export async function loadGuide(guide: Guide): Promise<UntitledDocument> {
  if (guide === 'welcome') return { title: t('Welcome'), content: await readResource('welcome.md') }
  const reference = await readResource('reference.md')
  if (guide === 'reference') return { title: t('Markdown Reference'), content: reference }
  return { title: t('Keyboard Shortcuts'), content: shortcutsSection(reference) }
}
