import { decode } from '../decode.js'
import { blobUrl, button, h, toggle } from '../dom.js'
import { codeView } from './code.js'

const TYPES = { svg: 'image/svg+xml', jpg: 'image/jpeg', ico: 'image/x-icon' }
export function imageType(name) {
  const ext = name.toLowerCase().split('.').pop()
  return TYPES[ext] ?? `image/${ext}`
}

export async function show(stage, file) {
  const { state } = file
  const img = h('img', { alt: file.name, src: blobUrl(file.bytes, imageType(file.name), file.signal) })
  await img.decode().catch(() => { throw new Error('ảnh không đọc được') })
  const body = h('div', { className: 'scroll' })
  const info = h('span', { className: 'muted' })
  const canvas = h('div', { className: 'image' }, img)
  // SVG không ghi kích thước thì naturalWidth có thể là 0.
  const width = img.naturalWidth || 300

  function resize() {
    img.style.width = state.zoom ? `${width * state.zoom}px` : ''
    img.classList.toggle('fit', !state.zoom)
    info.textContent = `${img.naturalWidth} × ${img.naturalHeight}` + (state.zoom ? ` · ${Math.round(state.zoom * 100)}%` : '')
  }
  const zoom = (factor) => {
    state.zoom = Math.min(20, Math.max(0.05, (state.zoom || img.clientWidth / width || 1) * factor))
    resize()
  }
  const bar = h('div', { className: 'bar' },
    button('−', () => zoom(1 / 1.25), 'Thu nhỏ'),
    button('+', () => zoom(1.25), 'Phóng to'),
    button('100%', () => { state.zoom = 1; resize() }),
    button('Vừa khung', () => { state.zoom = null; resize() }),
    info)
  const draw = () => body.replaceChildren(state.source ? codeView(file.copyText, 'xml') : canvas)
  if (/\.svg$/i.test(file.name)) {
    file.copyText = decode(file.bytes).text
    bar.append(toggle('Xem source', Boolean(state.source), (on) => { state.source = on; draw() }))
  }
  stage.append(bar, body)
  resize()
  draw()
}
