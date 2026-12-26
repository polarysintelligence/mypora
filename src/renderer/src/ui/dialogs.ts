import { EditorView } from '@codemirror/view'
import { t } from '@shared/i18n'
import { h } from './dom'

/*
 * In-window dialogs: modal container, text prompt, table-size picker, toasts and the document banner.
 * Native message boxes (confirmations) go through window.mypora.showMessageBox instead.
 */

function overlayHost(): HTMLElement {
  let host = document.getElementById('overlay-host')
  if (!host) {
    host = h('div', { attrs: { id: 'overlay-host' } })
    document.body.appendChild(host)
  }
  return host
}

export interface ModalHandle {
  close(): void
  readonly dialog: HTMLElement
}

let openModals = 0

export function isModalOpen(): boolean {
  return openModals > 0
}

/** Shows `content` in a centered modal dialog. Escape and clicks on the backdrop close it. */
export function showModal(content: HTMLElement[], opts: { className?: string; label?: string; onClose?: () => void; dismissable?: boolean } = {}): ModalHandle {
  const previous = document.activeElement as HTMLElement | null
  const dialog = h('div', { class: `ui-dialog ${opts.className ?? ''}`.trim(), attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.label } }, content)
  const backdrop = h('div', { class: 'ui-backdrop' }, [dialog])
  let closed = false
  const close = (): void => {
    if (closed) return
    closed = true
    openModals--
    backdrop.classList.add('ui-closing')
    document.removeEventListener('keydown', onKey, true)
    setTimeout(() => backdrop.remove(), 120)
    opts.onClose?.()
    if (!previous || !document.contains(previous)) return
    // The editor puts its own cursor back; focusing the element alone could move it.
    const editor = EditorView.findFromDOM(previous)
    if (editor) editor.focus()
    else previous.focus()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && opts.dismissable !== false) {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      const focusable = [...dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null)
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop && opts.dismissable !== false) close()
  })
  document.addEventListener('keydown', onKey, true)
  overlayHost().appendChild(backdrop)
  openModals++
  requestAnimationFrame(() => {
    const target = dialog.querySelector<HTMLElement>('[autofocus], input, select, textarea, button.primary, button')
    target?.focus()
    if (target instanceof HTMLInputElement) target.select()
  })
  return { close, dialog }
}

export interface PromptOptions {
  title: string
  message?: string
  value?: string
  placeholder?: string
  okLabel?: string
  /** Select only the part before the extension (file names). */
  selectStem?: boolean
  validate?: (value: string) => string | null
}

export function promptText(opts: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null
    const input = h('input', { class: 'ui-input', attrs: { type: 'text', spellcheck: 'false', placeholder: opts.placeholder ?? '' } })
    input.value = opts.value ?? ''
    const error = h('div', { class: 'ui-field-error' })
    const ok = h('button', { class: 'btn primary', text: opts.okLabel ?? t('OK'), attrs: { type: 'submit' } })
    const cancel = h('button', { class: 'btn', text: t('Cancel'), attrs: { type: 'button' }, on: { click: () => modal.close() } })
    const form = h('form', { class: 'ui-form' }, [
      h('h2', { class: 'ui-dialog-title', text: opts.title }),
      opts.message ? h('p', { class: 'ui-dialog-message', text: opts.message }) : null,
      input,
      error,
      h('div', { class: 'ui-dialog-buttons' }, [cancel, ok])
    ])
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      const value = input.value.trim()
      const problem = !value ? t('Please enter a name.') : (opts.validate?.(value) ?? null)
      if (problem) {
        error.textContent = problem
        input.focus()
        return
      }
      result = value
      modal.close()
    })
    input.addEventListener('input', () => (error.textContent = ''))
    const modal = showModal([form], { className: 'ui-prompt', label: opts.title, onClose: () => resolve(result) })
    requestAnimationFrame(() => {
      input.focus()
      const dot = input.value.lastIndexOf('.')
      if (opts.selectStem && dot > 0) input.setSelectionRange(0, dot)
      else input.select()
    })
  })
}

export interface LinkFields {
  text: string
  url: string
}

/** Asks for a link's text and address. Resolves to 'remove' to turn an existing link back into text. */
export function promptLink(initial: LinkFields, existing: boolean): Promise<LinkFields | 'remove' | null> {
  return new Promise((resolve) => {
    let result: LinkFields | 'remove' | null = null
    const text = h('input', { class: 'ui-input', attrs: { type: 'text', name: 'text' } })
    text.value = initial.text
    const url = h('input', { class: 'ui-input', attrs: { type: 'text', name: 'url', spellcheck: 'false', placeholder: 'https://' } })
    url.value = initial.url
    const error = h('div', { class: 'ui-field-error' })
    const title = existing ? t('Edit Link') : t('Insert Link')
    const remove = (): void => {
      result = 'remove'
      modal.close()
    }
    const form = h('form', { class: 'ui-form ui-link-form' }, [
      h('h2', { class: 'ui-dialog-title', text: title }),
      h('label', {}, [h('span', { text: t('Text to show') }), text]),
      h('label', {}, [h('span', { text: t('Web address') }), url]),
      error,
      h('div', { class: 'ui-dialog-buttons' }, [
        existing ? h('button', { class: 'btn ui-link-remove', text: t('Remove Link'), attrs: { type: 'button' }, on: { click: remove } }) : null,
        h('button', { class: 'btn', text: t('Cancel'), attrs: { type: 'button' }, on: { click: () => modal.close() } }),
        h('button', { class: 'btn primary', text: existing ? t('Save') : t('Insert'), attrs: { type: 'submit' } })
      ])
    ])
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      if (!url.value.trim()) {
        error.textContent = t('Please enter an address.')
        url.focus()
        return
      }
      result = { text: text.value.trim(), url: url.value.trim() }
      modal.close()
    })
    url.addEventListener('input', () => (error.textContent = ''))
    const modal = showModal([form], { className: 'ui-prompt', label: title, onClose: () => resolve(result) })
    requestAnimationFrame(() => {
      const first = initial.text ? url : text
      first.focus()
      first.select()
    })
  })
}

/** Grid picker for a new table's size (like Typora's insert-table dialog). */
export function pickTableSize(): Promise<{ cols: number; rows: number } | null> {
  const MAX_C = 10
  const MAX_R = 10
  return new Promise((resolve) => {
    let result: { cols: number; rows: number } | null = null
    let cols = 3
    let rows = 3
    const colsInput = h('input', { class: 'ui-input ui-input-num', attrs: { type: 'number', min: 1, max: 30, value: cols } })
    const rowsInput = h('input', { class: 'ui-input ui-input-num', attrs: { type: 'number', min: 1, max: 201, value: rows } })
    const grid = h('div', { class: 'ui-table-grid', attrs: { role: 'grid', 'aria-label': t('Table size') } })
    const cells: HTMLElement[] = []
    const paint = (): void => {
      cells.forEach((cell, i) => {
        const c = (i % MAX_C) + 1
        const r = Math.floor(i / MAX_C) + 1
        cell.classList.toggle('on', c <= cols && r <= rows)
      })
      colsInput.value = String(cols)
      rowsInput.value = String(rows)
    }
    for (let r = 1; r <= MAX_R; r++) {
      for (let c = 1; c <= MAX_C; c++) {
        const cell = h('div', { class: 'ui-table-cell' })
        cell.addEventListener('mouseenter', () => {
          cols = c
          rows = r
          paint()
        })
        cell.addEventListener('click', () => {
          cols = c
          rows = r
          submit()
        })
        cells.push(cell)
        grid.appendChild(cell)
      }
    }
    const read = (): void => {
      cols = Math.max(1, Math.min(30, Math.round(Number(colsInput.value) || 1)))
      rows = Math.max(1, Math.min(201, Math.round(Number(rowsInput.value) || 1)))
    }
    colsInput.addEventListener('input', () => {
      read()
      paint()
    })
    rowsInput.addEventListener('input', () => {
      read()
      paint()
    })
    const submit = (): void => {
      read()
      result = { cols, rows }
      modal.close()
    }
    const form = h('form', { class: 'ui-form' }, [
      h('h2', { class: 'ui-dialog-title', text: t('Insert Table') }),
      grid,
      h('div', { class: 'ui-table-size' }, [
        h('label', {}, [h('span', { text: t('Columns') }), colsInput]),
        h('label', {}, [h('span', { text: t('Rows') }), rowsInput]),
        h('span', { class: 'ui-hint', text: t('Rows include the header row.') })
      ]),
      h('div', { class: 'ui-dialog-buttons' }, [
        h('button', { class: 'btn', text: t('Cancel'), attrs: { type: 'button' }, on: { click: () => modal.close() } }),
        h('button', { class: 'btn primary', text: t('Insert'), attrs: { type: 'submit', autofocus: true } })
      ])
    ])
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      submit()
    })
    paint()
    const modal = showModal([form], { className: 'ui-table-dialog', label: t('Insert Table'), onClose: () => resolve(result) })
  })
}

// ---------------------------------------------------------------------------
// Toasts

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastAction {
  label: string
  run: () => void
}

export function toast(message: string, kind: ToastKind = 'info', actions: ToastAction[] = [], timeout = kind === 'error' ? 6000 : actions.length ? 10_000 : 2600): void {
  let stack = document.getElementById('ui-toasts')
  if (!stack) {
    stack = h('div', { attrs: { id: 'ui-toasts', 'aria-live': 'polite' } })
    document.body.appendChild(stack)
  }
  const el = h('div', { class: `ui-toast ui-toast-${kind}`, attrs: { role: kind === 'error' ? 'alert' : 'status' } }, [
    h('span', { text: message }),
    ...actions.map((a) => h('button', { class: 'btn btn-small', text: a.label, attrs: { type: 'button' }, on: { click: () => a.run() } }))
  ])
  const dismiss = (): void => {
    el.classList.add('ui-closing')
    setTimeout(() => el.remove(), 180)
  }
  el.addEventListener('click', dismiss)
  stack.appendChild(el)
  while (stack.children.length > 4) stack.firstElementChild?.remove()
  setTimeout(dismiss, timeout)
}

// ---------------------------------------------------------------------------
// Banner (e.g. "the file changed on disk")

export interface BannerAction {
  label: string
  primary?: boolean
  run: () => void
}

export interface BannerHandle {
  close(): void
}

export function showBanner(host: HTMLElement, message: string, actions: BannerAction[], kind: 'info' | 'warning' = 'warning'): BannerHandle {
  host.replaceChildren()
  const el = h('div', { class: `ui-banner ui-banner-${kind}`, attrs: { role: 'status' } }, [
    h('span', { class: 'ui-banner-text', text: message }),
    h(
      'div',
      { class: 'ui-banner-actions' },
      actions.map((a) =>
        h('button', {
          class: `btn btn-small${a.primary ? ' primary' : ''}`,
          text: a.label,
          attrs: { type: 'button' },
          on: {
            click: () => {
              close()
              a.run()
            }
          }
        })
      )
    )
  ])
  const close = (): void => {
    if (el.parentNode) el.remove()
  }
  host.appendChild(el)
  return { close }
}
