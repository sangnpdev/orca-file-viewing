import { compareCells } from '../csv.js'
import { h } from '../dom.js'

const PAGE = 500
const COLUMN_PAGE = 100
const NEAR = 600 // px còn lại trước khi vẽ thêm

// rows: [{ n, cells, merged? }]. Chỉ vẽ các dòng [from, to) và `columns` cột đầu, vẽ thêm khi cuộn tới mép.
export function grid(stage, { header, rows, signal, findInHeader = false }) {
  let sort = { column: -1, direction: 1 }
  let visible = rows
  let from = 0
  let to = 0
  let columns = Math.min(COLUMN_PAGE, header.length)
  const info = h('span', { className: 'muted', role: 'status' })
  const filter = h('input', { type: 'search', placeholder: 'Lọc dòng…', label: 'Lọc dòng', oninput: update })
  const tbody = h('tbody')
  const headRow = h('tr', {}, h('th', {}, '#'))

  const headCell = (name, i) => h('th', { scope: 'col' }, h('button', {
    type: 'button',
    onclick: () => {
      sort = sort.column !== i ? { column: i, direction: 1 }
        : sort.direction === 1 ? { column: i, direction: -1 } : { column: -1, direction: 1 }
      update()
    }
  }, name))

  // Lọc hoặc sắp xếp làm các dòng của một vùng gộp rời nhau, nên khi đó vẽ từng ô riêng.
  function addCells(tr, row, start, end) {
    const merged = visible === rows ? row.merged : undefined
    for (let c = start; c < end; c++) {
      const span = merged?.[c]
      if (typeof span === 'number' && span >= from) continue // ô đầu của vùng gộp đã che ô này
      const td = h('td', {}, row.cells[c] ?? '')
      td.dataset.c = c
      if (Array.isArray(span)) [td.colSpan, td.rowSpan] = span
      tr.append(td)
    }
  }

  function rowsBetween(start, end) {
    const fragment = document.createDocumentFragment()
    for (const row of visible.slice(start, end)) {
      const tr = h('tr', {}, h('th', { scope: 'row' }, String(row.n)))
      addCells(tr, row, 0, columns)
      fragment.append(tr)
    }
    return fragment
  }

  function addRows() {
    const end = Math.min(visible.length, to + PAGE)
    tbody.append(rowsBetween(to, end))
    to = end
    describe()
  }

  function addRowsAbove() {
    const before = body.scrollHeight
    const old = from
    from = Math.max(0, from - PAGE)
    tbody.prepend(rowsBetween(from, old))
    // Giữ nguyên các dòng cũ để không mất vệt tìm, trừ dòng thuộc vùng gộp mà ô đầu giờ mới xuất hiện.
    for (let i = old; i < to && visible === rows && rows[i].merged?.some((s) => s < old); i++) {
      const tr = tbody.rows[i - from]
      tr.replaceChildren(tr.cells[0])
      addCells(tr, rows[i], 0, columns)
    }
    body.scrollTop += body.scrollHeight - before
    describe()
  }

  function addColumns(end) {
    const start = columns
    columns = Math.min(header.length, end)
    headRow.append(...header.slice(start, columns).map((name, i) => headCell(name, start + i)))
    ;[...tbody.rows].forEach((tr, i) => addCells(tr, visible[from + i], start, columns))
    markSort()
  }

  function describe() {
    info.textContent = `${from ? `${(from + 1).toLocaleString('vi')}–` : ''}${to.toLocaleString('vi')} / ${visible.length.toLocaleString('vi')} dòng`
  }

  function markSort() {
    [...headRow.cells].slice(1).forEach((th, i) => th.setAttribute('aria-sort',
      i !== sort.column ? 'none' : sort.direction === 1 ? 'ascending' : 'descending'))
  }

  function update() {
    const needle = filter.value.trim().toLowerCase()
    visible = needle ? rows.filter((r) => r.cells.some((c) => c?.toLowerCase().includes(needle))) : rows
    if (sort.column >= 0) {
      visible = visible.toSorted((a, b) => compareCells(a.cells[sort.column], b.cells[sort.column], sort.direction))
    }
    from = to = 0
    tbody.replaceChildren()
    markSort()
    addRows()
    stage.dispatchEvent(new Event('contentchange', { bubbles: true }))
  }

  function fill() {
    if (to < visible.length && body.scrollTop + body.clientHeight > body.scrollHeight - NEAR) addRows()
    if (from > 0 && body.scrollTop < NEAR) addRowsAbove()
    if (columns < header.length && body.scrollLeft + body.clientWidth > body.scrollWidth - NEAR) addColumns(columns + COLUMN_PAGE)
  }

  const body = h('div', { className: 'scroll', onscroll: fill },
    h('table', { className: 'grid' }, h('thead', {}, headRow), tbody))
  headRow.append(...header.slice(0, columns).map(headCell))
  stage.append(h('div', { className: 'bar' }, filter, info), body)
  update()
  const resized = new ResizeObserver(fill)
  resized.observe(body)
  signal.addEventListener('abort', () => resized.disconnect(), { once: true })

  stage.find = {
    // Tìm trong mọi dòng đang được lọc, kể cả dòng chưa vẽ. row = -1 là tiêu đề.
    search(query, limit) {
      const needle = query.toLowerCase()
      const found = []
      const scan = (cells, row) => {
        for (let column = 0; column < cells.length && found.length < limit; column++) {
          if (cells[column]?.toLowerCase().includes(needle)) found.push({ row, column })
        }
      }
      if (findInHeader) scan(header, -1)
      for (let i = 0; i < visible.length && found.length < limit; i++) scan(visible[i].cells, i)
      return found
    },
    reveal({ row, column }) {
      if (column >= columns) addColumns(column + 1)
      if (row >= 0 && (row < from || row >= to)) {
        from = to = Math.max(0, row - 50)
        tbody.replaceChildren()
        addRows()
      }
      const cell = row < 0 ? headRow.cells[column + 1].firstChild
        : tbody.rows[row - from].querySelector(`[data-c="${column}"]`) ?? tbody.rows[row - from]
      const range = new Range()
      range.selectNodeContents(cell)
      return range
    }
  }
}
