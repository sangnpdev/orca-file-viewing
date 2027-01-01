export function h(tag, props = {}, ...children) {
  const { role, label, ...rest } = props
  const el = Object.assign(document.createElement(tag), rest)
  if (role) el.setAttribute('role', role)
  if (label) { el.setAttribute('aria-label', label); el.title = label }
  el.append(...children.filter((c) => c != null))
  return el
}

export const button = (text, onclick, label) => h('button', { type: 'button', onclick, label }, text)

export function toggle(text, pressed, onchange) {
  const el = button(text, () => {
    pressed = !pressed
    el.setAttribute('aria-pressed', pressed)
    onchange(pressed)
  })
  el.setAttribute('aria-pressed', pressed)
  return el
}

export const note = (text) => h('p', { className: 'note', role: 'status' }, text)

export function blobUrl(bytes, type, signal) {
  const url = URL.createObjectURL(new Blob([bytes], { type }))
  signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
  return url
}

export function formatSize(n) {
  if (n < 1024) return `${n} B`
  const unit = n < 1024 ** 2 ? 'KB' : n < 1024 ** 3 ? 'MB' : 'GB'
  const value = n / 1024 ** (unit === 'KB' ? 1 : unit === 'MB' ? 2 : 3)
  return `${value.toLocaleString('vi', { maximumFractionDigits: 1 })} ${unit}`
}
