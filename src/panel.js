import { readFile, request } from './api.js'
import { button, formatSize, h, note, toggle } from './dom.js'
import { createFind } from './find.js'
import { icon, refreshIcons, setIcon } from './icons.js'
import { manageFiles } from './manage.js'
import { baseName } from './paths.js'
import { readLimit, render } from './render.js'

const saved = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* hết chỗ hoặc bị chặn */ } }
}

let roots = []
let skipped = []
let root = null // id của thư mục gốc đang hiện
let focused = null // id workspace đang mở trong Orca
let pinned = saved.get('pinned') // id người dùng tự chọn; null là tự theo workspace đang mở
let openDirs = new Set()
const dirVersions = new Map() // rel -> phiên bản lúc đọc, để biết thư mục nào đã đổi
let changes = null // file chưa commit: { text, modified, added, touched }, null nếu không phải repo GitHub
let nextScan = 0 // thời điểm được quét file chưa commit lần tới
let file = null // { rel, mtime, size, revealed, state, copyText }
let loading = null // AbortController của lần tải gần nhất
let shown = null // AbortController của nội dung đang hiện
let busy = false

const saveRoot = () => saved.set(`root:${root}`, { open: [...openDirs], file: file?.rel ?? null })

// ---- Cây thư mục ----

const picker = h('select', {
  label: 'Thư mục đang xem',
  onchange: () => {
    pinned = picker.value || null
    saved.set('pinned', pinned)
    chooseRoot()
  }
})
const tree = h('ul', { className: 'tree' })
const results = h('div', { className: 'results', hidden: true })
const gitNote = h('div', { role: 'status' })
const actionNote = h('div')
const rowInfo = new WeakMap() // dòng trong cây -> tham số của showGit

// Giữ lại các dòng cũ khi tải lại, nên nhánh đang mở và vị trí cuộn không mất.
async function fillDir(ul, rel) {
  const mine = root
  try {
    const { entries, version, git, inherited, truncated } = await request('list', { root, rel })
    if (mine !== root) return
    dirVersions.set(rel, version)
    const old = new Map([...ul.children].filter((li) => li.dataset.key).map((li) => [li.dataset.key, li]))
    const items = entries.map((entry) => {
      const key = `${entry.dir ? 'd' : 'f'}:${entry.name}`
      const path = rel ? `${rel}/${entry.name}` : entry.name
      const li = old.get(key) ?? h('li', {}, treeNode(entry, path))
      li.dataset.key = key
      const row = li.querySelector('summary, .file')
      row.draggable = entry.name !== '.git'
      rowInfo.set(row, [entry, path, { git, inherited }])
      showGit(row)
      return li
    })
    if (truncated) items.push(h('li', {}, note('Chỉ hiện 2.000 mục đầu.')))
    if (!entries.length) items.push(h('li', {}, note('Trống')))
    const focus = document.activeElement
    ul.replaceChildren(...items)
    if (ul.contains(focus)) focus.focus({ preventScroll: true })
    markCurrent()
  } catch (error) {
    if (mine !== root) return
    dirVersions.delete(rel)
    ul.replaceChildren(h('li', {}, note(`Không đọc được thư mục. (${error.message})`)))
  }
}

// Mờ: bị ignore. Nhãn cảnh báo: khớp .gitignore nhưng Git vẫn theo dõi, nên .gitignore không có tác dụng.
function showGit(row) {
  const [{ name, dir, heavy, env, rule, tracked }, rel, { git, inherited }] = rowInfo.get(row)
  const conflict = Boolean(rule && tracked)
  row.classList.toggle('dim', name === '.git' || (rule ? !tracked : heavy && !git))
  row.querySelectorAll('.badge').forEach((el) => el.remove())
  row.title = !rule ? rel
    : conflict ? `${rel}\nKhớp ${rule}\nnhưng Git vẫn theo dõi ${dir ? 'file bên trong' : 'file này'} vì đã được add trước đó, nên không bị ignore.`
      : `${rel}\nBị ignore bởi ${rule}`
  const change = rule && !tracked ? null : changeOf(rel, dir)
  if (change) {
    row.title += `\n${change.title}`
    row.prepend(h('span', { className: `badge ${change.kind}` }, change.text))
  }
  if (env && git && !rule) {
    row.title += tracked
      ? '\nFile .env này đang được Git theo dõi. Thêm vào .gitignore, chạy git rm --cached, và đổi các khóa bên trong nếu đã push.'
      : '\nFile .env này chưa bị ignore nên có thể bị commit nhầm. Thêm vào .gitignore.'
    row.prepend(h('span', { className: 'badge exposed' }, '⚠ chưa ignore'))
  }
  // Bên trong thư mục đã bị ignore thì không lặp lại nhãn ở từng mục.
  if (!conflict && (!rule || inherited)) return
  row.prepend(h('span', { className: conflict ? 'badge conflict' : 'badge' }, conflict ? '⚠ vẫn theo dõi' : 'ignore'))
}

const parentsOf = (rel) => rel.split('/').slice(0, -1).map((_part, i, all) => all.slice(0, i + 1).join('/'))

function changeOf(rel, dir) {
  if (!changes) return null
  if (!dir && changes.modified.has(rel)) return { kind: 'modified', text: 'sửa', title: 'Đã sửa, chưa commit' }
  if (changes.added.has(dir ? `${rel}/` : rel) || parentsOf(rel).some((p) => changes.added.has(`${p}/`))) {
    return { kind: 'added', text: 'mới', title: 'Mới thêm, chưa commit' }
  }
  return dir && changes.touched.has(rel) ? { kind: 'modified', text: '●', title: 'Có thay đổi chưa commit bên trong' } : null
}

// Quét cả repo nên chạy riêng với checkTree, và repo càng lâu thì càng thưa.
async function checkChanges() {
  if (!root || Date.now() < nextScan) return
  const mine = root
  const start = Date.now()
  nextScan = Infinity
  let next = null
  let message = ''
  let warning = ''
  try {
    const answer = await request('changes', { root })
    if (answer.changes) {
      const { modified, added, deleted, exposed } = answer.changes
      if (exposed.length) {
        warning = `⚠ ${exposed.length} file .env có thể lộ lên GitHub vì chưa được ignore hoặc Git vẫn theo dõi: ${exposed.slice(0, 3).join(', ')}${exposed.length > 3 ? '…' : ''}`
      }
      next = {
        text: JSON.stringify(answer.changes), modified: new Set(modified), added: new Set(added),
        touched: new Set([...modified, ...added, ...deleted].flatMap((p) => parentsOf(p.replace(/\/$/, ''))))
      }
    }
    if (answer.truncated) message = 'Quá nhiều file chưa commit, chỉ đánh dấu một phần.'
  } catch (error) {
    message = `Không xem được file chưa commit. (${error.message})`
  }
  if (mine !== root) return
  nextScan = Date.now() + Math.max(1500, 10 * (Date.now() - start))
  if (gitNote.textContent !== warning + message) {
    gitNote.replaceChildren(...[warning, message].filter(Boolean).map((text) => note(text)))
    if (warning) gitNote.firstChild.classList.add('exposed')
  }
  if (changes?.text === next?.text) return
  changes = next
  for (const row of tree.querySelectorAll('summary, .file')) showGit(row)
}

function treeNode(entry, rel) {
  if (!entry.dir) return fileButton(rel, entry.name)
  const children = h('ul')
  const img = icon(rel, true, openDirs.has(rel))
  const details = h('details', {}, h('summary', {}, img, entry.name), children)
  details.dataset.dir = rel
  // Gán open bên dưới cũng phát sự kiện toggle, nên thư mục đã mở lần trước tự tải lại.
  details.ontoggle = () => {
    if (!details.isConnected) return
    setIcon(img, rel, true, details.open)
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
  // Kết quả tìm nội dung có icon ở dòng tên file, không lặp lại ở từng dòng khớp.
  if (!line) el.prepend(icon(rel))
  return el
}

function markCurrent() {
  for (const el of tree.querySelectorAll('[aria-current]')) el.removeAttribute('aria-current')
  if (file) tree.querySelector(`[data-rel="${CSS.escape(file.rel)}"]`)?.setAttribute('aria-current', 'true')
}

const rootOf = (id) => roots.find((r) => r.id === id)
const labelOf = (r) => r.branch ? `${r.name} · ${r.branch}` : r.name

function showPicker() {
  const auto = rootOf(root)
  picker.replaceChildren(
    h('option', { value: '' }, auto && !pinned ? `${labelOf(auto)} (tự động)` : 'Tự động theo workspace đang mở'),
    ...roots.map((r) => h('option', { value: r.id }, labelOf(r))),
    ...skipped.map((s) => h('option', { disabled: true }, `${s.name}: ${s.reason}`)))
  picker.value = pinned ?? ''
  picker.title = auto ? labelOf(auto) : ''
}

async function selectRoot(id) {
  // Cùng repo nhưng khác worktree: giữ file và các thư mục đang mở để so sánh giữa các nhánh.
  const [before, after] = [rootOf(root), rootOf(id)]
  const same = before?.project && before.project === after.project
  const scroll = content.querySelector('.scroll')
  const carried = same && file && {
    rel: file.rel, state: file.state, position: scroll ? [scroll.scrollLeft, scroll.scrollTop] : null
  }
  const last = saved.get(`root:${id}`)
  const dirs = [...(last?.open ?? []), ...(same ? openDirs : [])]
  if (root) saveRoot()
  root = null
  closeFile()
  root = id
  saved.set('root', id)
  openDirs = new Set(dirs)
  dirVersions.clear()
  changes = null
  nextScan = 0
  gitNote.replaceChildren()
  openTab.hidden = after.kind !== 'workspace'
  showPicker()
  tree.replaceChildren(h('li', {}, note('Đang tải…')))
  runSearch()
  if (carried) openFile(carried.rel, carried)
  else if (last?.file) openFile(last.file)
  checkChanges()
  await fillDir(tree, '')
}

function showNoRoot(text) {
  if (root) saveRoot()
  root = null
  gitNote.replaceChildren()
  closeFile()
  showPicker()
  runSearch()
  tree.replaceChildren(h('li', {}, note(text)))
}

// Chọn thư mục cần hiện: cái đã ghim, không thì workspace đang mở, không thì cái xem lần trước.
async function chooseRoot() {
  const remote = !pinned && skipped.find((s) => s.id && s.id === focused)
  if (remote) return showNoRoot(`Không xem được ${remote.name}. ${remote.reason}.`)
  const wanted = [pinned, focused, root, saved.get('root'), roots[0]?.id].find(rootOf)
  if (!wanted) return showNoRoot('Không có workspace nào trên máy này. Có thể thêm thư mục ở Settings → Plugins → File Viewer → Thư mục thêm.')
  if (wanted !== root) await selectRoot(wanted)
  else showPicker()
}

async function loadRoots() {
  const answer = await request('roots', {})
  ;({ roots, skipped, focusedId: focused = null } = answer)
  // Thư mục đã ghim có thể đã bị gỡ khỏi Orca.
  if (pinned && !rootOf(pinned)) saved.set('pinned', pinned = null)
  const before = root
  await chooseRoot()
  if (root && root === before) {
    runSearch()
    await refreshTree()
  }
}

// Các danh sách đang hiện: gốc và những thư mục đang mở.
const openLists = () => [[tree, ''], ...[...tree.querySelectorAll('details[open]')].map((d) => [d.lastChild, d.dataset.dir])]

const refreshTree = () => {
  nextScan = 0
  checkChanges()
  return Promise.all(openLists().map(([ul, rel]) => fillDir(ul, rel)))
}

// File hoặc thư mục đã đổi chỗ: giữ nhánh đang mở và file đang xem.
function moved(inRoot, from, to) {
  if (inRoot !== root) return
  const follow = (rel) => rel === from || rel.startsWith(`${from}/`) ? to + rel.slice(from.length) : rel
  openDirs = new Set([...openDirs].map(follow))
  if (file && follow(file.rel) !== file.rel) openFile(follow(file.rel), { state: file.state, reveal: file.revealed })
  else saveRoot()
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
      if (hit.rel !== last) results.append(h('div', { className: 'group', title: hit.rel }, icon(hit.rel), last = hit.rel))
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
const pathIcon = h('span')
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
// Chỉ hiện khi panel đủ rộng để chia đôi; panel hẹp vốn đã hiện từng khung một.
const setFull = (on) => { document.body.classList.toggle('full', on); saved.set('full', on) }
const fullToggle = toggle('⛶', Boolean(saved.get('full')), setFull)
fullToggle.classList.add('full-toggle')
fullToggle.title = 'Ẩn cây thư mục'
fullToggle.setAttribute('aria-label', 'Ẩn cây thư mục')
setFull(Boolean(saved.get('full')))
const header = h('header', { className: 'bar' },
  button('←', closeFile, 'Quay lại danh sách file'), fullToggle, pathIcon, pathLabel, status,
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

const missing = (rel) => {
  const branch = rootOf(root)?.branch
  return `Không có ${baseName(rel)} ở ${branch ? `nhánh ${branch}` : 'thư mục này'}.`
}

async function openFile(rel, { line, reload = false, reveal = false, state = {}, position = null } = {}) {
  // Khi tải lại, nội dung cũ còn trên màn hình nên chưa được hủy.
  if (!reload || loading !== shown) loading?.abort()
  const controller = loading = new AbortController()
  const { signal } = controller
  busy = true
  if (!reload) {
    shown?.abort()
    shown = null
    find.close()
    file = { rel, mtime: null, size: 0, revealed: reveal, state, copyText: null }
    header.hidden = false
    pathLabel.textContent = pathLabel.title = rel
    pathIcon.replaceChildren(icon(rel))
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
    if (old) position = [old.scrollLeft, old.scrollTop]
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
      content.replaceChildren(note(/ENOENT/.test(error.message)
        ? missing(rel)
        : `Không mở được file. (${error.message})`))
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
async function checkFile() {
  if (!file || busy) return
  const mine = file
  try {
    const info = await request('stat', { root, rel: mine.rel })
    if (file === mine && !busy && (info.mtime !== mine.mtime || info.size !== mine.size)) {
      // File từng không mở được (chẳng hạn không có ở nhánh trước) thì mở lại từ đầu.
      openFile(mine.rel, { reload: mine.mtime !== null, state: mine.state })
    }
  } catch {
    if (file === mine && !busy && mine.mtime !== null) status.textContent = `${missing(mine.rel)} Đang hiện bản cũ.`
  }
}

// `git checkout`, bot tạo hay xóa file: chỉ đọc lại những thư mục đã đổi.
async function checkTree() {
  if (!root || !dirVersions.has('')) return
  const mine = root
  const lists = openLists().slice(0, 300)
  const { branch, versions } = await request('watch', { root, dirs: lists.map(([, rel]) => rel) })
  if (mine !== root) return
  const current = rootOf(root)
  if (current.branch !== branch) {
    current.branch = branch
    showPicker()
    if (query.value) runSearch()
  }
  lists.forEach(([ul, rel], i) => {
    // null: thư mục đã mất, thư mục cha cũng đổi nên sẽ tự gỡ nó khỏi cây.
    if (versions[i] !== null && versions[i] !== dirVersions.get(rel)) fillDir(ul, rel)
  })
}

setInterval(async () => {
  if (document.hidden) return
  checkChanges()
  if (checking) return
  checking = true
  try { await Promise.all([checkFile(), checkTree()]) } catch { /* lần sau thử lại */ } finally { checking = false }
}, 2000)

// Orca báo mỗi khi chuyển workspace, và cả khi terminal đổi tên, nên chỉ xử lý khi id khác.
function follow({ context }) {
  const id = context?.workspaceId ?? null
  if (!id || id === focused) return
  focused = id
  if (pinned) return
  // Workspace vừa tạo chưa có trong danh sách.
  if (rootOf(id) || skipped.some((s) => s.id === id)) chooseRoot()
  else reloadRoots()
}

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

const treeBox = h('div', { className: 'scroll', tabIndex: -1 }, gitNote, tree, results)
const addButton = button('＋', () => {
  const { left, bottom } = addButton.getBoundingClientRect()
  if (root) openMenu(left, bottom, null, '')
}, 'Tạo mới, dán')
const sidebar = h('nav', { className: 'sidebar', label: 'File' },
  h('div', { className: 'bar' }, picker, addButton, button('⟳', reloadRoots, 'Tải lại')),
  h('div', { className: 'bar' }, query, ...modes, caseToggle),
  actionNote, treeBox)
const { openMenu } = manageFiles({ box: treeBox, tree, status: actionNote, rootId: () => root, refresh: refreshTree, moved })
document.getElementById('root').append(sidebar, splitter, viewer)
const width = saved.get('width')
if (width) document.body.style.setProperty('--tree-width', `${width}px`)
showMode()
closeFile()
orca.on('theme', refreshIcons)
reloadRoots().then(() => orca.on('workspace.changed', follow))
