import { h } from './dom'

export interface MenuItem {
  label: string
  action?: () => void
  disabled?: boolean
  danger?: boolean
  checked?: boolean
  className?: string
}

export type MenuEntry = MenuItem | 'separator' | null | false

let current: { close(): void } | null = null

export function closePopupMenu(): void {
  current?.close()
}

/** Shows a small popup menu at (x, y), or below `anchor` when given. */
export function popupMenu(entries: MenuEntry[], at: { x: number; y: number } | HTMLElement, align: 'left' | 'right' = 'right'): void {
  current?.close()
  const items = entries.filter((e): e is MenuItem | 'separator' => !!e)
  while (items[0] === 'separator') items.shift()
  while (items[items.length - 1] === 'separator') items.pop()
  if (!items.length) return

  const previous = document.activeElement as HTMLElement | null
  const menu = h('div', { class: 'ui-menu', attrs: { role: 'menu', tabindex: -1 } })
  const buttons: HTMLElement[] = []
  let lastWasSeparator = false
  for (const item of items) {
    if (item === 'separator') {
      if (!lastWasSeparator) menu.appendChild(h('div', { class: 'ui-menu-sep', attrs: { role: 'separator' } }))
      lastWasSeparator = true
      continue
    }
    lastWasSeparator = false
    const el = h(
      'div',
      {
        class: `ui-menu-item${item.danger ? ' danger' : ''}${item.disabled ? ' disabled' : ''}${item.className ? ` ${item.className}` : ''}`,
        attrs: { role: item.checked === undefined ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': item.checked === undefined ? null : String(item.checked), 'aria-disabled': item.disabled ? 'true' : null, tabindex: -1 }
      },
      [h('span', { class: 'ui-menu-check', text: item.checked ? '✓' : '' }), h('span', { class: 'ui-menu-label', text: item.label })]
    )
    if (!item.disabled) {
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        close()
        item.action?.()
      })
      el.addEventListener('mousemove', () => {
        if (document.activeElement !== el) el.focus()
      })
      buttons.push(el)
    }
    menu.appendChild(el)
  }

  const close = (): void => {
    if (!menu.isConnected) return
    const hadFocus = menu.contains(document.activeElement)
    menu.remove()
    document.removeEventListener('mousedown', onOutside, true)
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', close)
    window.removeEventListener('resize', close)
    document.removeEventListener('scroll', close, true)
    if (current?.close === close) current = null
    if (hadFocus && previous && document.contains(previous)) previous.focus()
  }
  const onOutside = (e: MouseEvent): void => {
    if (!menu.contains(e.target as Node)) close()
  }
  const onKey = (e: KeyboardEvent): void => {
    const idx = buttons.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      close()
    } else if (e.key === 'ArrowDown') {
      buttons[(idx + 1) % buttons.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      buttons[(idx - 1 + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (idx >= 0) buttons[idx].click()
    } else if (e.key === 'Tab') {
      close()
      return
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  document.body.appendChild(menu)
  const rect = menu.getBoundingClientRect()
  let x: number
  let y: number
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect()
    x = align === 'left' ? r.left : r.right - rect.width
    y = r.bottom + 4
    if (x < 4) x = r.left
  } else {
    x = at.x
    y = at.y
  }
  const vw = window.innerWidth
  const vh = window.innerHeight
  if (x + rect.width > vw - 4) x = Math.max(4, vw - rect.width - 4)
  if (y + rect.height > vh - 4) y = Math.max(4, (at instanceof HTMLElement ? at.getBoundingClientRect().top - rect.height - 4 : y - rect.height))
  menu.style.left = `${Math.round(x)}px`
  menu.style.top = `${Math.round(y)}px`
  menu.focus()

  setTimeout(() => {
    document.addEventListener('mousedown', onOutside, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    document.addEventListener('scroll', close, true)
  })
  document.addEventListener('keydown', onKey, true)
  current = { close }
}
