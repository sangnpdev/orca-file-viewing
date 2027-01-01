import { button, h } from './dom.js'

const MAX_MATCHES = 5000

// Ô tìm trong file. `container` là nơi render() đặt .stage.
export function createFind(container) {
  let matches = [] // Range, hoặc ô của bảng (bảng chỉ vẽ một phần nên tự tìm và tự cuộn)
  let current = -1
  let run = 0
  const input = h('input', { type: 'search', placeholder: 'Tìm trong file…', label: 'Tìm trong file', oninput: () => search() })
  const count = h('span', { className: 'muted', role: 'status' })
  const bar = h('div', { className: 'bar find', hidden: true, role: 'search' },
    input, count,
    button('↑', () => step(-1), 'Kết quả trước'), button('↓', () => step(1), 'Kết quả sau'), button('✕', close, 'Đóng'))
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
    if (e.key === 'Escape') close()
  }

  function clear() {
    matches = []
    current = -1
    CSS.highlights.delete('find')
    CSS.highlights.delete('find-current')
  }

  function close() {
    run++
    bar.hidden = true
    clear()
  }

  // Nối mọi text node rồi tìm, vì tô màu code chia một từ thành nhiều node.
  function collect(root, query) {
    const nodes = []
    const starts = []
    let text = ''
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) =>
      node.parentElement.closest('style,script') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    while (walker.nextNode()) {
      nodes.push(walker.currentNode)
      starts.push(text.length)
      text += walker.currentNode.data
    }
    const found = []
    let k = 0
    const locate = (at, isEnd) => {
      while (k + 1 < nodes.length && (isEnd ? starts[k + 1] < at : starts[k + 1] <= at)) k++
      return [nodes[k], at - starts[k]]
    }
    for (const m of text.matchAll(new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'))) {
      const range = new Range()
      range.setStart(...locate(m.index, false))
      range.setEnd(...locate(m.index + m[0].length, true))
      found.push(range)
      if (found.length >= MAX_MATCHES) break
    }
    return found
  }

  async function search(keep = false) {
    const mine = ++run
    const before = keep ? current : -1
    const query = input.value
    const stage = container.querySelector('.stage')
    if (query && stage?.prepareFind) {
      count.textContent = 'Đang đọc…'
      await stage.prepareFind()
      if (mine !== run) return
    }
    clear()
    const root = stage?.querySelector('.scroll')
    if (query && stage?.find) matches = stage.find.search(query, MAX_MATCHES)
    else if (query && root) {
      matches = collect(root, query)
      CSS.highlights.set('find', new Highlight(...matches))
    }
    if (keep) {
      current = Math.min(before, matches.length - 1)
      describe()
    } else step(1)
  }

  function describe() {
    count.textContent = !input.value ? '' : `${current + 1} / ${matches.length}${matches.length >= MAX_MATCHES ? '+' : ''}`
  }

  function step(by) {
    if (matches.length) {
      current = (current + by + matches.length) % matches.length
      const table = container.querySelector('.stage').find
      const range = table ? table.reveal(matches[current]) : matches[current]
      CSS.highlights.set('find-current', new Highlight(range))
      const at = range.startContainer
      ;(at.nodeType === Node.TEXT_NODE ? at.parentElement : at).scrollIntoView({ block: 'center', inline: 'nearest' })
    }
    describe()
  }

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f') return
    const stage = container.querySelector('.stage')
    if (!stage) return
    e.preventDefault()
    bar.hidden = false
    input.select()
    input.focus()
    if (input.value) search()
  })

  const refresh = () => { if (!bar.hidden) search(true) }
  // Bảng vừa lọc, sắp xếp hoặc đổi sheet.
  container.addEventListener('contentchange', refresh)

  // Gọi refresh sau khi nội dung được vẽ lại.
  return { bar, close, refresh }
}
