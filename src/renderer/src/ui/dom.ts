type Child = Node | string | null | undefined | false

export interface ElementProps {
  class?: string
  text?: string
  title?: string
  attrs?: Record<string, string | number | boolean | null | undefined>
  style?: string
  on?: { [K in keyof HTMLElementEventMap]?: (e: HTMLElementEventMap[K]) => void }
}

/** Tiny element factory. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: ElementProps = {}, children: Child[] = []): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props.class) el.className = props.class
  if (props.text !== undefined) el.textContent = props.text
  if (props.title) el.title = props.title
  if (props.style) el.setAttribute('style', props.style)
  if (props.attrs) {
    for (const [k, v] of Object.entries(props.attrs)) {
      if (v === null || v === undefined || v === false) continue
      el.setAttribute(k, v === true ? '' : String(v))
    }
  }
  if (props.on) {
    for (const [type, fn] of Object.entries(props.on)) if (fn) el.addEventListener(type, fn as EventListener)
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue
    el.append(c)
  }
  return el
}

/** An icon element rendered from one of the `--icon-*` CSS mask variables. */
export function icon(name: string, cls = ''): HTMLSpanElement {
  return h('span', { class: `ui-icon ${cls}`.trim(), style: `--i: var(--icon-${name})`, attrs: { 'aria-hidden': 'true' } })
}

export function iconButton(name: string, title: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  return h('button', { class: `icon-btn ${cls}`.trim(), title, attrs: { type: 'button', 'aria-label': title }, on: { click: onClick } }, [icon(name)])
}

const localizers: (() => void)[] = []

/**
 * Runs `fn` now and again whenever the interface language changes. For the window chrome, which is built
 * once and lives as long as the window; menus and dialogs are created on demand and just call t().
 */
export function localized(fn: () => void): void {
  localizers.push(fn)
  fn()
}

export function relocalize(): void {
  for (const fn of localizers) fn()
}

export function setButtonTitle(el: HTMLElement, title: string): void {
  el.title = title
  el.setAttribute('aria-label', title)
}

export function basename(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

export function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (i < 0) return path
  if (i === 0) return path.slice(0, 1)
  if (/^[a-zA-Z]:$/.test(path.slice(0, i))) return path.slice(0, i + 1)
  return path.slice(0, i)
}

export function samePath(a: string | null | undefined, b: string | null | undefined, caseInsensitive: boolean): boolean {
  if (!a || !b) return false
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
  return caseInsensitive ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b)
}

export function isInside(child: string, parent: string, caseInsensitive: boolean): boolean {
  const norm = (p: string): string => {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
    return caseInsensitive ? s.toLowerCase() : s
  }
  const c = norm(child)
  const p = norm(parent)
  return c === p || c.startsWith(p + '/')
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): ((...args: A) => void) & { cancel(): void; flush(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastArgs: A | null = null
  const run = (...args: A): void => {
    lastArgs = args
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      const a = lastArgs!
      lastArgs = null
      fn(...a)
    }, ms)
  }
  run.cancel = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    lastArgs = null
  }
  run.flush = (): void => {
    if (!timer) return
    clearTimeout(timer)
    timer = null
    const a = lastArgs!
    lastArgs = null
    fn(...a)
  }
  return run
}

export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  // Errors thrown in the main process arrive as "Error invoking remote method 'x': Error: message".
  return msg.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
}
