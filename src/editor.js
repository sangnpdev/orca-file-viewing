import { h } from './dom.js'
import { createFind } from './find.js'
import { render } from './render.js'

const content = h('div', { className: 'content' })
const find = createFind(content)
document.getElementById('root').append(h('main', { className: 'viewer' }, find.bar, content))

const state = {}
let shown = null

async function show(doc) {
  if (doc.content.kind !== 'bytes') return
  shown?.abort()
  const { signal } = shown = new AbortController()
  const top = content.querySelector('.scroll')?.scrollTop ?? 0
  await render(content, { name: `file${doc.fileType ?? '.docx'}`, bytes: new Uint8Array(doc.content.bytes), signal, state })
  if (signal.aborted) return
  content.querySelector('.scroll')?.scrollTo(0, top)
  find.refresh()
}
// Gọi ngay với tài liệu hiện tại, rồi mỗi lần file đổi bên ngoài. Không bao giờ gọi applyEdit.
orca.document.onDidChange(show)
