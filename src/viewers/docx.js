import { renderAsync } from 'docx-preview'
import { h } from '../dom.js'

export async function show(stage, file) {
  const page = h('div', { className: 'docx-host' })
  const body = h('div', { className: 'scroll' }, page)
  await renderAsync(file.bytes, page, undefined, {
    inWrapper: true,
    ignoreLastRenderedPageBreak: true,
    renderAltChunks: false, // nội dung HTML nhúng, không cần
    useBase64URL: true // CSP chỉ cho font từ data:, không cho blob:
  })
  stage.append(body)
  const width = Math.max(...[...page.querySelectorAll('section')].map((s) => s.offsetWidth), 1)
  const fit = () => { if (body.clientWidth) page.style.zoom = Math.min(1, body.clientWidth / (width + 32)) }
  const observer = new ResizeObserver(fit)
  observer.observe(body)
  file.signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  fit()
}
