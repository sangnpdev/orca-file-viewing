import { readFile, request } from './api.js'
import { button, formatSize, h, note, toggle } from './dom.js'
import { createFind } from './find.js'
import { baseName } from './paths.js'
import { readLimit, render } from './render.js'

const saved = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* hết chỗ hoặc bị chặn */ } }
}

let roots = []
let root = null // id của thư mục gốc đang chọn
let openDirs = new Set()
let file = null // { rel, mtime, size, revealed, state, copyText }
let loading = null // AbortController của lần tải gần nhất
let shown = null // AbortController của nội dung đang hiện
let busy = false

const saveRoot = () => saved.set(`root:${root}`, { open: [...openDirs], file: file?.rel ?? null })

// ---- Cây thư mục ----

const picker = h('select', { label: 'Workspace', onchange: () => selectRoot(picker.value) })
const tree = h('ul', { className: 'tree' })
const results = h('div', { className: 'results', hidden: true })

async function fillDir(ul, rel) {
  try {
    const { entries, truncated } = await request('list', { root, rel })
    ul.replaceChildren(...entries.map((entry) => h('li', {}, treeNode(entry, rel ? `${rel}/${entry.name}` : entry.name))))
    if (truncated) ul.append(h('li', {}, note('Chỉ hiện 2.000 mục đầu.')))
    if (!entries.length) ul.append(h('li', {}, note('Trống')))
    markCurrent()
  } catch (error) {
    ul.replaceChildren(h('li', {}, note(`Không đọc được thư mục. (${error.message})`)))
  }
}

function treeNode(entry, rel) {
  if (!entry.dir) return fileButton(rel, entry.name)
  const children = h('ul')
  const details = h('details', { className: entry.heavy ? 'heavy' : '' }, h('summary', { title: entry.name }, entry.name), children)
  // Gán open bên dưới cũng phát sự kiện toggle, nên thư mục đã mở lần trước tự tải lại.
  details.ontoggle = () => {
    if (!details.isConnected) return
    if (details.open) { openDirs.add(rel); fillDir(children, rel) } else openDirs.delete(rel)
    saveRoot()
  }
  details.open = openDirs.has(rel)
  return details
}

function fileButton(rel, text, line) {
  const el = button(text, () => openFile(rel, { line }))
  el.className = 'file'
  el.title = rel
  el.dataset.rel = rel
  return el
}

function markCurrent() {
  for (const el of tree.querySelectorAll('[aria-current]')) el.removeAttribute('aria-current')
  if (file) tree.querySelector(`[data-rel="${CSS.escape(file.rel)}"]`)?.setAttribute('aria-current', 'true')
}

async function selectRoot(id, restore = true) {
  closeFile()
  root = id
  picker.value = id
  saved.set('root', id)
  const last = saved.get(`root:${id}`)
  openDirs = new Set(last?.open)
  openTab.hidden = roots.find((r) => r.id === id)?.kind !== 'workspace'
  tree.replaceChildren(h('li', {}, note('Đang tải…')))
  runSearch()
  if (restore && last?.file) openFile(last.file)
  await fillDir(tree, '')
}

async function loadRoots() {
  const answer = await request('roots', {})
  roots = answer.roots
  picker.replaceChildren(
    ...roots.map((r) => h('option', { value: r.id }, r.branch ? `${r.name} (${r.branch})` : r.name)),
    ...answer.skipped.map((s) => h('option', { disabled: true }, `${s.name}: ${s.reason}`)))
  const has = (id) => id && roots.some((r) => r.id === id)
  const wanted = [root, answer.focusedId, saved.get('root'), roots[0]?.id].find(has)
  if (!wanted) {
    closeFile()
    root = null
    tree.replaceChildren(h('li', {}, note('Không có workspace nào trên máy này. Có thể thêm thư mục ở Settings → Plugins → File Viewer → Thư mục thêm.')))
  } else if (wanted !== root) await selectRoot(wanted)
  else { picker.value = root; runSearch(); await fillDir(tree, '') }
}

const reloadRoots = () => loadRoots().catch((error) =>
  tree.replaceChildren(h('li', {}, note(`Không lấy được danh sách workspace. (${error.message})`))))

// ---- Tìm kiếm ----

let mode = 'find'
let matchCase = false
let searching = null
let timer = 0
const query = h('input', {
  type: 'search', placeholder: 'Tìm…', label: 'Tìm trong workspace',
  oninput: () => { clearTimeout(timer); timer = setTimeout(runSearch, 300) }
})
const modes = [['find', 'Tên file'], ['search', 'Nội dung']].map(([id, text]) => {
  const el = button(text, () => { mode = id; showMode(); runSearch() })
  el.dataset.mode = id
  return el
})
const caseToggle = toggle('Aa', false, (on) => { matchCase = on; runSearch() })
caseToggle.title = 'Phân biệt hoa thường'
caseToggle.setAttribute('aria-label', 'Phân biệt hoa thường')
function showMode() {
  modes.forEach((el) => el.setAttribute('aria-pressed', el.dataset.mode === mode))
  caseToggle.hidden = mode !== 'search'
}

async function runSearch() {
  clearTimeout(timer)
  searching?.abort()
  const q = query.value.trim()
  tree.hidden = Boolean(q)
  results.hidden = !q
  if (!q || !root) return
  const { signal } = searching = new AbortController()
  results.replaceChildren(note('Đang tìm…'))
  try {
    const answer = await request(mode, mode === 'find' ? { root, q } : { root, q, matchCase }, { signal })
    if (signal.aborted) return
    const found = answer.files ?? answer.hits
    results.replaceChildren(note(!found.length ? 'Không có kết quả.'
      : `${found.length} kết quả${answer.truncated ? ', chưa phải tất cả' : ''}.`))
    if (!found.length && answer.truncated) results.replaceChildren(note('Chưa thấy kết quả, nhưng đã dừng vì hết thời gian.'))
    let last = null
    for (const hit of found) {
      if (mode === 'find') { results.append(fileButton(hit, hit)); continue }
      if (hit.rel !== last) results.append(h('div', { className: 'group', title: hit.rel }, last = hit.rel))
      const el = fileButton(hit.rel, '', hit.line)
      el.append(h('span', { className: 'muted' }, `${hit.line}  `), hit.text)
      results.append(el)
    }
  } catch (error) {
    if (!signal.aborted) results.replaceChildren(note(`Không tìm được. (${error.message})`))
  }
}

// ---- Khung xem file ----

const content = h('div', { className: 'content' })
const find = createFind(content)
const pathLabel = h('span', { className: 'path' })
const status = h('span', { className: 'muted', role: 'status' })

// navigator.clipboard bị Orca chặn, nên ghi qua sự kiện copy ngay trong lúc click.
function copy(text) {
  document.addEventListener('copy', (e) => {
    e.clipboardData.setData('text/plain', text)
    e.preventDefault()
    e.stopImmediatePropagation()
  }, { once: true, capture: true })
  status.textContent = document.execCommand('copy') ? 'Đã sao chép' : 'Không sao chép được'
}

const copyContent = button('Chép nội dung', () => copy(file.copyText()))
const openTab = button('Mở trong tab', async () => {
  try { await request('open', { root, rel: file.rel }) } catch (error) { status.textContent = `Không mở được tab: ${error.message}` }
})
const header = h('header', { className: 'bar' },
  button('←', closeFile, 'Quay lại danh sách file'), pathLabel, status,
  button('Chép đường dẫn', () => copy(file.rel)), copyContent, openTab)
const viewer = h('main', { className: 'viewer' }, header, find.bar, content)

function closeFile() {
  loading?.abort()
  shown?.abort()
  loading = shown = file = null
  busy = false
  find.close()
  header.hidden = true
  content.replaceChildren(note('Chọn một file để xem.'))
  document.body.classList.remove('viewing')
  markCurrent()
  if (root) saveRoot()
}

const describe = () => { status.textContent = formatSize(file.size) }

async function openFile(rel, { line, reload = false, reveal = false } = {}) {
  // Khi tải lại, nội dung cũ còn trên màn hình nên chưa được hủy.
  if (!reload || loading !== shown) loading?.abort()
  const controller = loading = new AbortController()
  const { signal } = controller
  busy = true
  if (!reload) {
    shown?.abort()
    shown = null
    find.close()
    file = { rel, mtime: null, size: 0, revealed: reveal, state: {}, copyText: null }
    header.hidden = false
    pathLabel.textContent = pathLabel.title = rel
    status.textContent = 'Đang tải…'
    copyContent.hidden = true
    content.replaceChildren()
    document.body.classList.add('viewing')
    markCurrent()
  }
  const mine = file
  try {
    const info = await request('stat', { root, rel }, { signal })
    signal.throwIfAborted()
    if (info.dir) { revealDir(rel); return }
    if (!reload) Object.assign(mine, { mtime: info.mtime, size: info.size })
    saveRoot()
    if (info.secret && !mine.revealed) {
      Object.assign(mine, { mtime: info.mtime, size: info.size })
      describe()
      content.replaceChildren(h('div', { className: 'secret' },
        note('File này có thể chứa mật khẩu hoặc khóa bí mật.'), button('Hiện', () => openFile(rel, { line, reveal: true }))))
      return
    }
    const data = await readFile(root, rel, {
      limit: readLimit(rel), signal,
      onProgress: (done, total) => { if (!reload && !signal.aborted && done < total) status.textContent = `Đang tải ${Math.floor(100 * done / total)}%` }
    })
    Object.assign(mine, { mtime: data.mtime, size: data.size })
    const old = reload && content.querySelector('.scroll')
    const position = old ? [old.scrollLeft, old.scrollTop] : null
    shown?.abort()
    shown = controller
    busy = false
    describe()
    const view = {
      name: rel, bytes: data.bytes, size: data.size, line, signal, state: mine.state,
      loadSibling: async (path) => (await readFile(root, path, { signal })).bytes,
      openPath: (path, hash) => openFile(path, { line: Number(hash?.match(/^L(\d+)/)?.[1]) || undefined })
    }
    await render(content, view)
    if (signal.aborted) return
    mine.copyText = () => view.copyText
    copyContent.hidden = view.copyText == null
    if (position) content.querySelector('.scroll')?.scrollTo(...position)
    find.refresh()
  } catch (error) {
    if (signal.aborted) return
    // Bot có thể đang ghi dở: giữ nội dung cũ, lần kiểm tra sau sẽ thử lại.
    if (reload) status.textContent = `Chưa tải lại được: ${error.message}`
    else {
      status.textContent = ''
      content.replaceChildren(note(`Không mở được file. (${error.message})`))
    }
  } finally {
    if (loading === controller) busy = false
  }
}

// Link trong Markdown trỏ tới thư mục: mở nhánh đó trong cây.
function revealDir(rel) {
  const parts = rel.split('/')
  parts.forEach((_part, i) => openDirs.add(parts.slice(0, i + 1).join('/')))
  closeFile()
  query.value = ''
  runSearch()
  fillDir(tree, '')
}

let checking = false
setInterval(async () => {
  if (!file || busy || checking || document.hidden || file.mtime === null) return
  const mine = file
  checking = true
  try {
    const info = await request('stat', { root, rel: mine.rel })
    if (file === mine && !busy && (info.mtime !== mine.mtime || info.size !== mine.size)) openFile(mine.rel, { reload: true })
  } catch {
    if (file === mine && !busy) status.textContent = `Không đọc được ${baseName(mine.rel)} nữa, có thể đã bị xóa`
  } finally {
    checking = false
  }
}, 2000)

// ---- Bố cục ----

const setWidth = (px) => {
  const width = Math.round(Math.min(innerWidth - 300, Math.max(180, px)))
  document.body.style.setProperty('--tree-width', `${width}px`)
  saved.set('width', width)
}
const splitter = h('div', { className: 'splitter', role: 'separator', label: 'Kéo để đổi độ rộng', tabIndex: 0 })
splitter.setAttribute('aria-orientation', 'vertical')
splitter.onpointerdown = (e) => { splitter.setPointerCapture(e.pointerId); e.preventDefault() }
splitter.onpointermove = (e) => { if (splitter.hasPointerCapture(e.pointerId)) setWidth(e.clientX) }
splitter.onkeydown = (e) => {
  const by = { ArrowLeft: -20, ArrowRight: 20 }[e.key]
  if (by) { e.preventDefault(); setWidth(sidebar.offsetWidth + by) }
}

const sidebar = h('nav', { className: 'sidebar', label: 'File' },
  h('div', { className: 'bar' }, picker, button('⟳', reloadRoots, 'Tải lại')),
  h('div', { className: 'bar' }, query, ...modes, caseToggle),
  h('div', { className: 'scroll' }, tree, results))
document.getElementById('root').append(sidebar, splitter, viewer)
const width = saved.get('width')
if (width) document.body.style.setProperty('--tree-width', `${width}px`)
showMode()
closeFile()
reloadRoots()
