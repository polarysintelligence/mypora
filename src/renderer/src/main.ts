import './styles/vars.css'
import 'katex/dist/katex.min.css'
import './styles/content.css'
import './styles/editor.css'
import './styles/app.css'
import { t } from '@shared/i18n'
import { startApp } from './app'

startApp().catch((err: unknown) => {
  console.error(err)
  document.documentElement.classList.add('mp-ready')
  const box = document.createElement('div')
  box.className = 'startup-error'
  box.style.cssText = 'padding:40px;font:14px/1.5 system-ui,sans-serif;color:#b42318;white-space:pre-wrap'
  box.textContent = `${t('Mypora failed to start.')}\n\n${err instanceof Error ? (err.stack ?? err.message) : String(err)}`
  document.body.replaceChildren(box)
})
