import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { decode } from '../decode.js'
import { blobUrl, h, toggle } from '../dom.js'
import { resolveLink } from '../paths.js'
import { codeView, goToLine, highlight } from './code.js'
import { imageType } from './image.js'

// HTML lạ -> node an toàn. Ảnh tương đối được nạp qua loadSibling; ảnh trên mạng chỉ hiện chữ.
export function safeHtml(html, file) {
  const clean = DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'video', 'audio', 'source'],
    FORBID_ATTR: ['style', 'srcset', 'background', 'poster']
  })
  // DOMParser tạo tài liệu trơ, nên ảnh chưa bị tải trước khi đổi src.
  const doc = new DOMParser().parseFromString(clean, 'text/html')
  const view = h('div', { className: 'markdown' })
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? ''
    if (/^data:image\//i.test(src)) continue
    img.removeAttribute('src')
    const rel = resolveLink(file.name, src)
    if (rel && file.loadSibling) {
      file.loadSibling(rel).then(
        (bytes) => { if (!file.signal.aborted) img.src = blobUrl(bytes, imageType(rel), file.signal) },
        () => img.replaceWith(`[không có ảnh: ${rel}]`)
      )
    } else {
      img.replaceWith(`[ảnh ngoài: ${img.alt || src}]`)
    }
  }
  view.append(...doc.body.childNodes)
  for (const code of view.querySelectorAll('pre code')) {
    const language = code.className.match(/language-(\S+)/)?.[1]
    if (language) code.innerHTML = highlight(code.textContent, language)
  }
  return view
}

export function markdownView(text, file) {
  // Front matter hiện thành khối YAML, nếu không Markdown sẽ coi nó là tiêu đề.
  const source = text.replace(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?=\r?\n|$)/, (_all, yaml) => '```yaml\n' + yaml + '\n```\n')
  return safeHtml(marked.parse(source, { async: false }), file)
}

export async function show(stage, file) {
  const { state } = file
  const { text } = decode(file.bytes)
  file.copyText = text
  const body = h('div', { className: 'scroll' })
  const draw = () => body.replaceChildren(state.source ? codeView(text, 'markdown') : markdownView(text, file))
  if (file.line) state.source = true
  stage.append(h('div', { className: 'bar' }, toggle('Xem source', Boolean(state.source), (on) => { state.source = on; draw() })), body)
  draw()
  if (file.line) goToLine(body, file.line)
}
