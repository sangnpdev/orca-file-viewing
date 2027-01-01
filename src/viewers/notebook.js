import { decode } from '../decode.js'
import { h } from '../dom.js'
import { codeView } from './code.js'
import { markdownView, safeHtml } from './markdown.js'

const join = (value) => Array.isArray(value) ? value.join('') : String(value ?? '')
const ANSI = /\x1b\[[\d;]*[A-Za-z]/g

function output(out, file) {
  if (out.output_type === 'stream') return h('pre', {}, join(out.text).replace(ANSI, ''))
  if (out.output_type === 'error') {
    return h('pre', { className: 'error' }, join(out.traceback?.map((t) => t + '\n')).replace(ANSI, '') || `${out.ename}: ${out.evalue}`)
  }
  const data = out.data ?? {}
  for (const type of ['image/png', 'image/jpeg', 'image/gif']) {
    if (data[type]) return h('img', { alt: 'Output', src: `data:${type};base64,${join(data[type]).replace(/\s/g, '')}` })
  }
  if (data['image/svg+xml']) return h('img', { alt: 'Output', src: `data:image/svg+xml,${encodeURIComponent(join(data['image/svg+xml']))}` })
  if (data['text/html']) return safeHtml(join(data['text/html']), file)
  if (data['text/markdown']) return markdownView(join(data['text/markdown']), file)
  return h('pre', {}, join(data['text/plain']))
}

export async function show(stage, file) {
  const { text } = decode(file.bytes)
  const notebook = JSON.parse(text)
  const language = notebook.metadata?.language_info?.name ?? notebook.metadata?.kernelspec?.language ?? 'python'
  // nbformat 3 đặt cell trong worksheets và dùng `input` thay cho `source`.
  const cells = notebook.cells ?? notebook.worksheets?.flatMap((w) => w.cells) ?? []
  file.copyText = text
  stage.append(h('div', { className: 'scroll notebook' }, ...cells.map((cell) => {
    const source = join(cell.source ?? cell.input)
    if (cell.cell_type === 'markdown') return markdownView(source, file)
    if (cell.cell_type !== 'code') return h('pre', {}, source)
    return h('section', { className: 'cell' },
      h('div', { className: 'muted' }, `[${cell.execution_count ?? ' '}]`),
      codeView(source, language),
      ...(cell.outputs ?? []).map((o) => h('div', { className: 'output' }, output(o, file))))
  })))
}
