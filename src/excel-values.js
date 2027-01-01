const BUILTIN = { 14: 'd', 15: 'd', 16: 'd', 17: 'd', 18: 'h', 19: 'h', 20: 'h', 21: 'h', 22: 'dh', 45: 'h', 46: '[h]', 47: 'h' }

// Trả về mã định dạng ngày đã rút gọn, hoặc null nếu là số thường.
export function dateFormat(id, custom) {
  if (!custom) return BUILTIN[id] ?? null
  const code = custom.split(';')[0].toLowerCase()
    .replace(/"[^"]*"|\\.|_.|\*./g, '')
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/g, '') // [Red], [$-409]
    .replace(/general/g, '')
  return /[ymdhs]/.test(code) ? code : null
}

export const isPercent = (id, custom) => custom
  ? custom.split(';')[0].replace(/"[^"]*"|\\./g, '').includes('%')
  : id === '9' || id === '10'

const pad = (n) => String(n).padStart(2, '0')

export function formatDate(serial, format, date1904) {
  if (/\[[hms]+\]/.test(format)) {
    const total = Math.round(Math.abs(serial) * 86400)
    return `${serial < 0 ? '-' : ''}${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
  }
  // Excel coi năm 1900 là năm nhuận, nên các ngày trước 1/3/1900 lệch một ngày.
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial
  const date = new Date(Date.UTC(1899, 11, 30) + Math.round(days * 86400) * 1000)
  if (Number.isNaN(date.getTime())) return String(serial)
  const [day, time] = date.toISOString().slice(0, 19).split('T')
  const hasTime = /[hs]/.test(format)
  const hasDate = /[yd]/.test(format) || !hasTime
  return [hasDate && day, hasTime && time].filter(Boolean).join(' ')
}

// 0.30000000000000004 -> 0.3, giống 15 chữ số của Excel.
export const formatNumber = (v) => Number.isFinite(Number(v)) ? String(Number(Number(v).toPrecision(15))) : v

export const formatPercent = (v) => `${formatNumber(v * 100)}%`

// "C5" -> 2
export function columnIndex(ref) {
  let n = 0
  for (const c of ref.match(/^[A-Z]+/i)?.[0].toUpperCase() ?? '') n = n * 26 + c.charCodeAt(0) - 64
  return n - 1
}

export function columnName(i) {
  let name = ''
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + (i - 1) % 26) + name
  return name
}

// Gắn vùng gộp ("A1:C2") vào các dòng. row.merged[cột] là [colspan, rowspan] ở ô đầu,
// hoặc chỉ số dòng của ô đầu ở các ô bị che. Dòng trống không có trong `rows` nên không được tính vào rowspan.
export function applyMerges(rows, refs, width) {
  const indexOf = new Map(rows.map((r, i) => [r.n, i]))
  for (const ref of refs) {
    const [start, end = start] = ref.split(':')
    const [top, bottom] = [start, end].map((r) => Number(r.match(/\d+$/)?.[0]))
    const left = columnIndex(start)
    const right = Math.min(columnIndex(end), width - 1)
    const first = indexOf.get(top)
    if (first === undefined || left > right) continue
    let last = first
    while (rows[last + 1]?.n <= bottom) last++
    for (let i = first; i <= last; i++) {
      const merged = rows[i].merged ??= []
      for (let c = left; c <= right; c++) merged[c] = first
    }
    rows[first].merged[left] = [right - left + 1, last - first + 1]
  }
}
