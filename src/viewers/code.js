import hljs from 'highlight.js'
import { decode, ENCODINGS } from '../decode.js'
import { button, formatSize, h, note, toggle } from '../dom.js'
import { splitHighlighted } from '../highlight-lines.js'
import { baseName } from '../paths.js'

const MAX_HIGHLIGHT = 400 * 1024
const LINES_PER_CHUNK = 200
const LINE_HEIGHT = 19 // khớp .code trong style.css
const ALIAS = {
  vue: 'xml', svelte: 'xml', htm: 'xml', csproj: 'xml', mdx: 'markdown', jsonl: 'json',
  ipynb: 'json', env: 'bash', bashrc: 'bash', zshrc: 'bash', gitconfig: 'ini', conf: 'ini', mts: 'typescript', cts: 'typescript'
}

export function languageOf(name) {
  const base = baseName(name).toLowerCase()
  if (base.startsWith('dockerfile')) return 'dockerfile'
  const ext = base.split('.').pop()
  const language = ALIAS[ext] ?? ext
  return hljs.getLanguage(language) ? language : null
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const highlight = (text, language) => language && hljs.getLanguage(language) && text.length <= MAX_HIGHLIGHT
  ? hljs.highlight(text, { language, ignoreIllegals: true }).value
  : escapeHtml(text)

export function codeView(text, language) {
  const lines = splitHighlighted(highlight(text.replace(/\r\n?/g, '\n'), language))
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  const view = h('div', { className: 'code' })
  view.style.setProperty('--digits', String(lines.length).length)
  let html = ''
  for (let i = 0; i < lines.length; i += LINES_PER_CHUNK) {
    const part = lines.slice(i, i + LINES_PER_CHUNK)
    html += `<div class="chunk" style="contain-intrinsic-height:auto ${part.length * LINE_HEIGHT}px">` +
      part.map((line, k) => `<div class="line" data-n="${i + k + 1}">${line}\n</div>`).join('') + '</div>'
  }
  view.innerHTML = html
  return view
}

export function goToLine(view, n) {
  const line = view.querySelector(`[data-n="${Number(n)}"]`)
  if (!line) return
  view.querySelector('.line.current')?.classList.remove('current')
  line.classList.add('current')
  line.scrollIntoView({ block: 'center' })
}

// Giữ nguyên chữ số gốc: JSON.parse thường sẽ làm tròn số nguyên lớn.
const formatJson = (text) =>
  JSON.stringify(JSON.parse(text, (_key, value, { source }) =>
    typeof value === 'number' ? JSON.rawJSON(source) : value), null, 2)

export async function show(stage, file) {
  const { state } = file
  const partial = file.bytes.length < file.size
  const bar = h('div', { className: 'bar' })
  const body = h('div', { className: 'scroll' })
  const messages = h('div')
  stage.append(bar, messages, body)

  function draw() {
    const { text, encoding } = decode(file.bytes, { encoding: state.encoding, partial })
    let shown = text
    messages.replaceChildren()
    if (partial) messages.append(note(`File dài ${formatSize(file.size)}, chỉ hiện ${formatSize(file.bytes.length)} đầu.`))
    if (state.pretty) {
      try { shown = formatJson(text) } catch (error) {
        messages.append(note(`JSON không hợp lệ nên giữ bản gốc: ${error.message}`))
      }
    }
    encodings.value = encoding
    file.copyText = shown
    const view = codeView(shown, languageOf(file.name))
    view.classList.toggle('wrap', Boolean(state.wrap))
    body.replaceChildren(view)
  }

  const encodings = h('select', {
    label: 'Bảng mã', onchange: () => { state.encoding = encodings.value; draw() }
  }, ...ENCODINGS.map((e) => h('option', { value: e }, e)))
  const line = h('input', { type: 'number', min: 1, placeholder: 'Dòng', label: 'Nhảy tới dòng' })

  if (/\.jsonc?$/i.test(file.name)) bar.append(toggle('Định dạng', Boolean(state.pretty), (on) => { state.pretty = on; draw() }))
  bar.append(
    toggle('Xuống dòng', Boolean(state.wrap), (on) => { state.wrap = on; body.firstChild.classList.toggle('wrap', on) }),
    h('form', { onsubmit: (e) => { e.preventDefault(); goToLine(body, line.value) } }, line, button('Tới', () => goToLine(body, line.value))),
    encodings
  )
  draw()
  if (file.line) goToLine(body, file.line)
}
