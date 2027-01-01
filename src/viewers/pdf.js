import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { button, h, note } from '../dom.js'

const asset = (p) => new URL(`vendor/pdf/${p}`, document.baseURI).href
const MAX_PIXELS = 16e6

function askPassword(stage, again) {
  return new Promise((done) => {
    const input = h('input', { type: 'password', label: 'Mật khẩu PDF' })
    const form = h('form', {
      className: 'password',
      onsubmit: (e) => { e.preventDefault(); stage.replaceChildren(note('Đang mở…')); done(input.value) }
    }, note(again ? 'Sai mật khẩu, hãy thử lại.' : 'PDF này có mật khẩu.'), input, h('button', { type: 'submit' }, 'Mở'))
    stage.replaceChildren(form)
    input.focus()
  })
}

export async function show(stage, file) {
  const { state, signal } = file
  // Tự tạo worker: pdf.js không nhận ra scheme orca-plugin-frame:// là cùng nguồn.
  const port = new Worker(asset('pdf.worker.min.mjs'), { type: 'module' })
  const worker = pdfjs.PDFWorker.create({ port })
  const loading = pdfjs.getDocument({
    data: file.bytes.slice(), // pdf.js lấy luôn buffer, nên đưa bản sao
    worker,
    password: state.password,
    cMapUrl: asset('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts/'),
    wasmUrl: asset('wasm/'),
    iccUrl: asset('iccs/')
  })
  loading.onPassword = async (submit, reason) => {
    state.password = await askPassword(stage, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD)
    submit(state.password)
  }
  let observers = []
  signal.addEventListener('abort', () => {
    observers.forEach((o) => o.disconnect())
    loading.destroy().catch(() => {}).finally(() => { worker.destroy(); port.terminate() })
  }, { once: true })

  const pdf = await loading.promise
  // shortcut: lấy kích thước mọi trang ngay từ đầu, cần tải dần nếu xem PDF vài nghìn trang
  const proxies = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)))
  signal.throwIfAborted()

  const body = h('div', { className: 'scroll pdf' })
  const info = h('span', { className: 'muted' })
  const pages = proxies.map((proxy, i) => {
    const size = proxy.getViewport({ scale: 1 })
    return { proxy, width: size.width, height: size.height, el: h('div', { className: 'page', label: `Trang ${i + 1}` }) }
  })
  const widest = Math.max(...pages.map((p) => p.width))
  let scale = 1

  async function draw(page) {
    page.task?.cancel()
    const ratio = Math.min(devicePixelRatio, Math.sqrt(MAX_PIXELS / (page.width * page.height)) / scale)
    const viewport = page.proxy.getViewport({ scale: scale * ratio })
    const canvas = h('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height) })
    const task = page.task = page.proxy.render({ canvas, viewport })
    try {
      await Promise.all([task.promise, drawText(page)])
    } catch (error) {
      if (error.name !== 'RenderingCancelledException' && !signal.aborted) console.warn(error)
      return
    }
    if (page.task !== task || !page.near) return
    page.canvas?.remove()
    page.canvas = canvas
    page.el.prepend(canvas)
  }

  function drawText(page) {
    return page.text ??= (async () => {
      const container = h('div', { className: 'textLayer' })
      page.el.append(container)
      await new pdfjs.TextLayer({
        textContentSource: page.proxy.streamTextContent(), container, viewport: page.proxy.getViewport({ scale })
      }).render()
    })()
  }

  function clear(page) {
    page.task?.cancel()
    page.task = null
    page.canvas?.remove()
    page.canvas = null
  }

  function layout() {
    if (!body.clientWidth) return
    const at = body.scrollTop / (body.scrollHeight || 1)
    scale = state.zoom ?? (body.clientWidth - 24) / widest
    body.style.setProperty('--total-scale-factor', scale)
    for (const page of pages) {
      page.el.style.width = `${page.width * scale}px`
      page.el.style.height = `${page.height * scale}px`
      if (page.near) draw(page)
    }
    body.scrollTop = at * body.scrollHeight
    describe()
  }

  function describe() {
    const middle = body.scrollTop + body.clientHeight / 2
    const current = pages.findLastIndex((p) => p.el.offsetTop <= middle)
    info.textContent = `${Math.max(1, current + 1)} / ${pages.length} · ${Math.round(scale * 100)}%`
  }

  const zoom = (value) => { state.zoom = value && Math.min(5, Math.max(0.1, value)); layout() }
  body.append(...pages.map((p) => p.el))
  body.onscroll = describe
  stage.replaceChildren(h('div', { className: 'bar' },
    button('−', () => zoom(scale / 1.25), 'Thu nhỏ'),
    button('+', () => zoom(scale * 1.25), 'Phóng to'),
    button('Vừa khung', () => zoom(undefined)), info), body)
  layout()

  const near = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const page = pages.find((p) => p.el === entry.target)
      page.near = entry.isIntersecting
      if (page.near) draw(page)
      else clear(page)
    }
  }, { root: body, rootMargin: '800px 0px' })
  pages.forEach((p) => near.observe(p.el))
  let width = body.clientWidth
  const resized = new ResizeObserver(() => {
    if (body.clientWidth === width) return
    width = body.clientWidth
    if (!state.zoom) layout()
  })
  resized.observe(body)
  observers = [near, resized]

  // Tìm trong cả tài liệu cần lớp chữ của mọi trang, kể cả trang chưa vẽ.
  stage.prepareFind = () => Promise.all(pages.map(drawText))
}
