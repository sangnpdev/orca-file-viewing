import { h, note } from './dom.js'
import { isBinary } from './decode.js'
import { baseName, resolveLink } from './paths.js'

const KINDS = {
  json: 'json jsonc', markdown: 'md markdown mdx', pdf: 'pdf', docx: 'docx', xlsx: 'xlsx',
  csv: 'csv tsv', notebook: 'ipynb', image: 'png jpg jpeg gif webp svg ico bmp avif',
  media: 'mp3 wav ogg m4a flac mp4 webm', archive: 'zip jar war', old: 'doc xls'
}
const VIEWERS = {
  text: () => import('./viewers/code.js'),
  json: () => import('./viewers/code.js'),
  markdown: () => import('./viewers/markdown.js'),
  pdf: () => import('./viewers/pdf.js'),
  docx: () => import('./viewers/docx.js'),
  xlsx: () => import('./viewers/xlsx.js'),
  csv: () => import('./viewers/csv.js'),
  notebook: () => import('./viewers/notebook.js'),
  image: () => import('./viewers/image.js'),
  media: () => import('./viewers/media.js'),
  archive: () => import('./viewers/archive.js'),
  hex: () => import('./viewers/hex.js')
}

const extension = (name) => name.toLowerCase().split('.').pop()

export function kindOf(name) {
  const ext = name.includes('.') ? extension(name) : ''
  return Object.keys(KINDS).find((k) => KINDS[k].split(' ').includes(ext)) ?? 'text'
}

// File text dài chỉ cần phần đầu; các loại khác phải có đủ file.
export const readLimit = (name) => ['text', 'json'].includes(kindOf(name)) ? 5 * 1024 * 1024 : undefined

const isOle = (b) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0

/**
 * file: { name, bytes, signal, size?, line?, state?, loadSibling?(rel), openPath?(rel, hash) }
 * `name` là đường dẫn tương đối. `signal` hủy khi đóng file. `state` giữ lựa chọn của người xem qua các lần tải lại.
 * Bộ hiển thị đặt `file.copyText` nếu nội dung sao chép được.
 */
export async function render(container, file) {
  file.size ??= file.bytes.length
  file.state ??= {}
  const stage = h('div', { className: 'stage' })
  stage.addEventListener('click', (event) => followLink(event, stage, file))
  stage.addEventListener('auxclick', (event) => { if (event.target.closest('a')) event.preventDefault() })
  container.replaceChildren(stage)
  try {
    let kind = kindOf(file.name)
    if (!file.bytes.length) return stage.append(note('File rỗng'))
    if (kind === 'old') return stage.append(note('Không hỗ trợ .doc và .xls đời cũ. Hãy chuyển sang .docx hoặc .xlsx.'))
    if ((kind === 'docx' || kind === 'xlsx') && isOle(file.bytes)) {
      return stage.append(note('File có mật khẩu hoặc là định dạng Office cũ, không xem được ở đây.'))
    }
    if (['text', 'json', 'markdown', 'csv'].includes(kind) && isBinary(file.bytes)) kind = 'hex'
    const viewer = await VIEWERS[kind]()
    if (file.signal.aborted) return
    await viewer.show(stage, file)
  } catch (error) {
    if (file.signal.aborted) return
    console.warn(error)
    stage.replaceChildren(note(`Không hiển thị được ${baseName(file.name)}. File có thể bị hỏng. (${error.message})`))
  }
}

const slug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

function followLink(event, stage, file) {
  const link = event.target.closest('a')
  if (!link) return
  event.preventDefault()
  const href = link.getAttribute('href') ?? ''
  if (/^https?:/i.test(href)) {
    orca.shell?.openExternal(href).catch((error) => console.warn(error))
  } else if (href.startsWith('#')) {
    let id = href.slice(1)
    try { id = decodeURIComponent(id) } catch { /* giữ nguyên */ }
    const target = (id && stage.querySelector(`#${CSS.escape(id)}`)) ||
      [...stage.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((el) => slug(el.textContent) === id)
    target?.scrollIntoView()
  } else {
    const rel = resolveLink(file.name, href)
    if (rel) file.openPath?.(rel, href.split('#')[1])
  }
}
