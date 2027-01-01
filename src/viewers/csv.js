import { guessDelimiter, parseCsv } from '../csv.js'
import { decode } from '../decode.js'
import { grid } from './grid.js'

export async function show(stage, file) {
  const { text } = decode(file.bytes)
  file.copyText = text
  const delimiter = /\.tsv$/i.test(file.name) ? '\t' : guessDelimiter(text)
  const [first = [], ...rest] = parseCsv(text, delimiter)
  const width = rest.reduce((max, r) => Math.max(max, r.length), first.length)
  const header = Array.from({ length: width }, (_, i) => first[i] || `Cột ${i + 1}`)
  const rows = rest.map((cells, i) => ({ n: i + 1, cells })).filter((r) => r.cells.length > 1 || r.cells[0] !== '')
  grid(stage, { header, rows, signal: file.signal, findInHeader: true })
}
