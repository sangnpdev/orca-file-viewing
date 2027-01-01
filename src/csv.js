// Parser CSV: ngoặc kép, "" và xuống dòng trong ô, CRLF.
export function parseCsv(text, delimiter, maxRows = Infinity) {
  const rows = []
  let row = []
  let i = 0
  const n = text.length
  while (i < n && rows.length < maxRows) {
    let cell = ''
    if (text[i] === '"') {
      i++
      for (;;) {
        const end = text.indexOf('"', i)
        if (end < 0) { cell += text.slice(i); i = n; break }
        cell += text.slice(i, end)
        i = end + 1
        if (text[i] !== '"') break
        cell += '"'
        i++
      }
    }
    const start = i
    while (i < n && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') i++
    row.push(cell + text.slice(start, i))
    if (i < n && text[i] === delimiter) {
      i++
      if (i === n) row.push('')
      else continue
    }
    if (text[i] === '\r' && text[i + 1] === '\n') i++
    i++
    rows.push(row)
    row = []
  }
  return rows
}

// Chọn dấu cho nhiều cột nhất một cách đều đặn, để "1,5;2,5" không bị hiểu là dấu phẩy.
export function guessDelimiter(text) {
  let best = ','
  let most = 1
  for (const d of [',', ';', '\t', '|']) {
    const rows = parseCsv(text, d, 10).filter((r) => r.length > 1 || r[0] !== '')
    const columns = Math.min(...rows.map((r) => r.length))
    if (Number.isFinite(columns) && columns > most) { most = columns; best = d }
  }
  return best
}

// "25%" là 0.25, chữ là NaN.
const toNumber = (s) => s.trim() === '' ? NaN : s.endsWith('%') ? Number(s.slice(0, -1) || NaN) / 100 : Number(s)
const collator = new Intl.Collator('vi')

// Số trước chữ, ô trống luôn ở cuối.
export function compareCells(a = '', b = '', direction = 1) {
  if (a === '' || b === '') return (a === '') - (b === '')
  const x = toNumber(a)
  const y = toNumber(b)
  const isText = Number.isNaN(x)
  if (isText !== Number.isNaN(y)) return direction * (isText ? 1 : -1)
  if (!isText) return direction * (x < y ? -1 : x > y ? 1 : 0)
  return direction * collator.compare(a, b)
}
