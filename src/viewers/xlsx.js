import JSZip from 'jszip'
import { h, note } from '../dom.js'
import { applyMerges, columnIndex, columnName, dateFormat, formatDate, formatNumber, formatPercent, isPercent } from '../excel-values.js'
import { grid } from './grid.js'

const all = (node, name) => [...node.getElementsByTagNameNS('*', name)]
const child = (node, name) => [...node.children].find((c) => c.localName === name)
const isOn = (value) => value === '1' || value === 'true'

const richText = (si) => all(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('')

async function readXml(zip, path) {
  const entry = zip.file(path)
  if (!entry) return null
  const doc = new DOMParser().parseFromString(await entry.async('string'), 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error(`${path} không đọc được`)
  return doc
}

export async function openWorkbook(bytes) {
  const zip = await JSZip.loadAsync(bytes)
  const workbook = await readXml(zip, 'xl/workbook.xml')
  const relations = await readXml(zip, 'xl/_rels/workbook.xml.rels')
  if (!workbook || !relations) throw new Error('thiếu workbook.xml')
  const shared = await readXml(zip, 'xl/sharedStrings.xml')
  const styles = await readXml(zip, 'xl/styles.xml')

  const targets = new Map(all(relations, 'Relationship').map((r) => {
    const target = r.getAttribute('Target')
    return [r.getAttribute('Id'), target.startsWith('/') ? target.slice(1) : `xl/${target}`]
  }))
  const strings = shared ? all(shared, 'si').map(richText) : []
  const custom = new Map(styles ? all(styles, 'numFmt').map((f) => [f.getAttribute('numFmtId'), f.getAttribute('formatCode')]) : [])
  const cellXfs = styles && all(styles, 'cellXfs')[0]
  const formats = cellXfs ? [...cellXfs.children].map((xf) => {
    const id = xf.getAttribute('numFmtId')
    const code = custom.get(id)
    return isPercent(id, code) ? '%' : dateFormat(id, code)
  }) : []
  const date1904 = isOn(all(workbook, 'workbookPr')[0]?.getAttribute('date1904'))

  function cellValue(c) {
    const type = c.getAttribute('t')
    if (type === 'inlineStr') return richText(c)
    const value = child(c, 'v')?.textContent ?? ''
    if (value === '') return ''
    if (type === 's') return strings[value] ?? ''
    if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE'
    if (type === 'e' || type === 'str' || type === 'd') return value
    const format = formats[c.getAttribute('s') ?? 0]
    if (!format || !Number.isFinite(Number(value))) return formatNumber(value)
    return format === '%' ? formatPercent(Number(value)) : formatDate(Number(value), format, date1904)
  }

  async function readSheet(path) {
    const doc = await readXml(zip, path)
    const data = doc && all(doc, 'sheetData')[0]
    const rows = []
    let width = 0
    let n = 0
    for (const row of data?.children ?? []) {
      n = Number(row.getAttribute('r')) || n + 1
      const cells = []
      for (const c of row.children) {
        const ref = c.getAttribute('r')
        const value = cellValue(c)
        const at = ref ? columnIndex(ref) : cells.length
        cells[at] = value
        if (value !== '') width = Math.max(width, at + 1)
      }
      if (cells.some((v) => v)) rows.push({ n, cells })
    }
    if (doc) applyMerges(rows, all(doc, 'mergeCell').map((m) => m.getAttribute('ref')), width)
    return { header: Array.from({ length: width }, (_, i) => columnName(i)), rows }
  }

  return {
    sheets: all(workbook, 'sheet').map((s) => ({
      name: s.getAttribute('name') + (s.getAttribute('state')?.match(/hidden/i) ? ' (ẩn)' : ''),
      path: targets.get([...s.attributes].find((a) => a.localName === 'id' && a.prefix)?.value)
    })),
    readSheet
  }
}

export async function show(stage, file) {
  const { sheets, readSheet } = await openWorkbook(file.bytes)
  if (!sheets.length) throw new Error('không có sheet nào')
  const host = h('div', { className: 'stage' })
  const tabs = sheets.map((sheet, i) => h('button', { type: 'button', role: 'tab', onclick: () => select(i) }, sheet.name))
  stage.append(host, h('div', { className: 'tabs', role: 'tablist', label: 'Sheet' }, ...tabs))
  let active = new AbortController()
  file.signal.addEventListener('abort', () => active.abort(), { once: true })

  async function select(i) {
    active.abort()
    const mine = active = new AbortController()
    file.state.sheet = i
    tabs.forEach((tab, k) => tab.setAttribute('aria-selected', k === i))
    stage.find = null
    host.replaceChildren(note('Đang đọc…'))
    let content
    try { content = await readSheet(sheets[i].path) } catch (error) {
      if (!mine.signal.aborted) host.replaceChildren(note(`Không đọc được sheet này. (${error.message})`))
      return
    }
    if (mine.signal.aborted) return
    host.replaceChildren()
    if (!content.rows.length) { host.append(note('Sheet trống')); stage.dispatchEvent(new Event('contentchange', { bubbles: true })); return }
    grid(host, { ...content, signal: mine.signal })
    stage.find = host.find
    stage.dispatchEvent(new Event('contentchange', { bubbles: true }))
  }
  await select(Math.min(file.state.sheet ?? 0, sheets.length - 1))
}
