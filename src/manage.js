// Kéo thả, menu chuột phải, phím tắt và hoàn tác trên cây thư mục.
import { request } from './api.js'
import { button, h, note } from './dom.js'
import { baseName } from './paths.js'

const CHUNK = 45 * 1024 // Orca giới hạn mỗi yêu cầu 64 KiB, base64 dài hơn 1/3
const MAX_UPLOAD = 20 * 1024 * 1024
const SLOW = { timeoutMs: 120_000 }
const parentOf = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf('/')))
const join = (dir, name) => dir ? `${dir}/${name}` : name

// Plugin không được dùng prompt() và confirm(). Trả về chuỗi đã nhập, true khi xác nhận, null khi hủy.
function ask(title, { value, action }) {
  return new Promise((done) => {
    const input = value === undefined ? null : h('input', { type: 'text', value, label: title, required: true, spellcheck: false })
    const dialog = h('dialog', { label: title, onclose: () => { dialog.remove(); done(dialog.returnValue === 'ok' ? input?.value.trim() || !input : null) } },
      h('form', { method: 'dialog' }, h('p', {}, title), input,
        h('div', { className: 'actions' }, h('button', { type: 'button', onclick: () => dialog.close() }, 'Hủy'), h('button', { value: 'ok' }, action))))
    document.body.append(dialog)
    dialog.showModal()
    if (!input) return dialog.querySelector('[value]').focus()
    input.focus()
    const dot = value.lastIndexOf('.')
    input.setSelectionRange(0, dot > 0 ? dot : value.length)
  })
}

/** box: khung cuộn chứa cây. rootId(): thư mục gốc đang xem. refresh(): đọc lại cây. moved(từ, tới): cập nhật file đang mở. */
export function manageFiles({ box, tree, status, rootId, refresh, moved }) {
  const history = []
  let queue = Promise.resolve()
  let dragging = null // mục trong cây đang được kéo

  const rows = () => [...tree.querySelectorAll('summary, .file')]
  const relOf = (row) => row.dataset.rel ?? row.parentElement.dataset.dir
  const rowAt = (target) => target instanceof Element ? target.closest('.tree summary, .tree .file') : null
  const dirAt = (target) => {
    const row = rowAt(target)
    if (row) return row.matches('summary') ? relOf(row) : parentOf(relOf(row))
    return (target instanceof Element && target.closest('.tree details')?.dataset.dir) || ''
  }

  function say(text, failed) {
    const line = note(text)
    line.classList.toggle('failed', Boolean(failed))
    if (history.length) line.append(' ', button('Hoàn tác', undo))
    line.append(' ', button('×', () => status.replaceChildren(), 'Đóng thông báo'))
    status.replaceChildren(line)
  }

  // Làm lần lượt từng thao tác, để hoàn tác đúng thứ tự.
  const run = (work) => queue = queue.then(async () => {
    try { await work() } catch (error) { await refresh(); say(error.message, true) }
  })
  const remember = (root, text, back) => { history.push({ root, text, back }); if (history.length > 50) history.shift() }

  async function show(dir, name) {
    const folder = dir && rows().find((row) => row.matches('summary') && relOf(row) === dir)
    if (folder) folder.parentElement.open = true
    await refresh()
    if (name) rows().find((row) => relOf(row) === join(dir, name))?.focus()
  }

  const move = (from, to) => run(async () => {
    const root = rootId()
    const renamed = parentOf(from) === parentOf(to)
    await request('move', { root, from, to })
    remember(root, `${renamed ? 'đổi tên' : 'chuyển'} ${baseName(from)}`, async () => { await request('move', { root, from: to, to: from }); moved(root, to, from) })
    moved(root, from, to)
    await show(parentOf(to), baseName(to))
    say(renamed ? `Đã đổi tên thành ${baseName(to)}.` : `Đã chuyển ${baseName(from)} vào ${parentOf(to) || 'thư mục gốc'}.`)
  })

  // Hoàn tác việc tạo cũng là bỏ vào Thùng rác: file có thể đã được ghi thêm nội dung.
  const made = (root, dir, names, text) => remember(root, text, async () => {
    for (const name of names) await request('trash', { root, rel: join(dir, name) }, SLOW)
  })

  async function create(dir, folder) {
    const root = rootId()
    const name = await ask(folder ? 'Tên thư mục mới' : 'Tên file mới', { value: '', action: 'Tạo' })
    if (!name || root !== rootId()) return
    run(async () => {
      await request('create', { root, dir, name, folder })
      made(root, dir, [name], `tạo ${name}`)
      await show(dir, name)
      say(`Đã tạo ${name}.`)
    })
  }

  async function rename(rel) {
    const root = rootId()
    const name = await ask('Tên mới', { value: baseName(rel), action: 'Đổi tên' })
    if (name && name !== baseName(rel) && root === rootId()) move(rel, join(parentOf(rel), name))
  }

  async function remove(rel) {
    const root = rootId()
    if (!await ask(`Chuyển ${baseName(rel)} vào Thùng rác?`, { action: 'Xóa' }) || root !== rootId()) return
    run(async () => {
      const { id } = await request('trash', { root, rel }, SLOW)
      remember(root, `xóa ${baseName(rel)}`, () => request('restore', { root, rel, id }, SLOW))
      await refresh()
      say(`Đã chuyển ${baseName(rel)} vào Thùng rác.`)
    })
  }

  const copy = (rel, text = `Đã chép ${baseName(rel)}. Dán được vào Explorer, trình duyệt hoặc thư mục khác.`) => run(async () => {
    await request('copy', { root: rootId(), rel }, SLOW)
    say(text)
  })

  const paste = (dir, files = []) => run(async () => {
    const root = rootId()
    let names
    try {
      ({ names } = await request('paste', { root, dir }, SLOW))
    } catch (error) {
      if (error.code !== 'unsupported' || !files.length) throw error
      return upload(root, dir, files)
    }
    if (!names.length) return say('Clipboard không có file hay ảnh nào.')
    made(root, dir, names, `dán ${names.length} mục`)
    await show(dir, names[0])
    say(`Đã dán ${names.join(', ')}.`)
  })

  async function upload(root, dir, files) {
    const names = []
    try {
      for (const file of files) {
        if (file.size > MAX_UPLOAD) throw new Error(`${file.name} lớn hơn 20 MB. Hãy chép file ở Explorer rồi dán vào đây bằng Ctrl+V.`)
        const id = crypto.randomUUID()
        for (let offset = 0; ;) {
          const part = new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer())
          const next = offset + part.length
          const done = next >= file.size
          const data = btoa(Array.from(part, (byte) => String.fromCharCode(byte)).join(''))
          const answer = await request('upload', { root, dir, name: file.name, id, offset, data, done })
          if (done) { names.push(answer.name); break }
          offset = next
          status.replaceChildren(note(`Đang chép ${file.name}: ${Math.floor(100 * offset / file.size)}%`))
        }
      }
    } finally {
      if (names.length) { made(root, dir, names, `chép ${names.length} file`); await show(dir, names[0]) }
    }
    say(`Đã chép ${names.join(', ')} vào ${dir || 'thư mục gốc'}.`)
  }

  const undo = () => run(async () => {
    const last = history.pop()
    if (!last) return say('Không có gì để hoàn tác.')
    await last.back()
    if (last.root === rootId()) await refresh()
    say(`Đã hoàn tác: ${last.text}.`)
  })

  // ---- Menu ----

  const menu = h('div', { className: 'menu', role: 'menu', popover: 'auto' })
  menu.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const items = [...menu.children]
    items.at((items.indexOf(document.activeElement) + step) % items.length).focus()
  }
  document.body.append(menu)

  function openMenu(x, y, rel, dir) {
    const item = (text, keys, action) => {
      const el = button(text, () => { menu.hidePopover(); action() })
      el.setAttribute('role', 'menuitem')
      if (keys) el.append(h('kbd', {}, keys))
      return el
    }
    menu.replaceChildren(
      item('File mới…', '', () => create(dir, false)),
      item('Thư mục mới…', '', () => create(dir, true)),
      item('Dán vào đây', 'Ctrl+V', () => paste(dir)),
      ...(rel ? [
        item('Chép để dán ra ngoài', 'Ctrl+C', () => copy(rel)),
        item('Đổi tên…', 'F2', () => rename(rel)),
        item('Xóa…', 'Delete', () => remove(rel))
      ] : []),
      ...(history.length ? [item(`Hoàn tác ${history.at(-1).text}`, 'Ctrl+Z', undo)] : []))
    menu.showPopover()
    menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth))}px`
    menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight))}px`
    menu.firstChild.focus()
  }

  box.addEventListener('contextmenu', (e) => {
    if (tree.hidden || !rootId()) return
    e.preventDefault()
    const row = rowAt(e.target)
    row?.focus()
    const spot = (row ?? box).getBoundingClientRect()
    // Mở bằng bàn phím (Shift+F10) thì không có vị trí chuột.
    const byKey = e.button !== 2
    openMenu(byKey ? spot.left + 20 : e.clientX, byKey ? spot.top + 20 : e.clientY, row && relOf(row), dirAt(e.target))
  })

  // ---- Phím tắt ----

  const typing = (el) => el?.matches?.('input, textarea, select, [contenteditable]')
  const inTree = () => rootId() && !tree.hidden && box.contains(document.activeElement)
  document.addEventListener('keydown', (e) => {
    if (typing(e.target) || document.querySelector('dialog[open]')) return
    const ctrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey
    const key = e.key.toLowerCase()
    const row = inTree() && rowAt(document.activeElement)
    const action = ctrl && key === 'z' ? undo
      : row && ctrl && key === 'c' ? () => copy(relOf(row))
        : row && key === 'f2' ? () => rename(relOf(row))
          : row && key === 'delete' ? () => remove(relOf(row)) : null
    if (!action) return
    e.preventDefault()
    if (!e.repeat) action()
  })
  document.addEventListener('paste', (e) => {
    if (typing(e.target) || !inTree() || document.querySelector('dialog[open]')) return
    e.preventDefault()
    paste(dirAt(document.activeElement), [...e.clipboardData.files])
  })

  // ---- Kéo thả ----

  let marked = null
  let opening = 0
  let leftAt = 0 // lúc con trỏ rời panel khi đang kéo, 0 nếu còn ở trong
  function mark(dir) {
    if (marked === dir) return
    clearTimeout(opening)
    tree.querySelectorAll('.drop').forEach((el) => el.classList.remove('drop'))
    box.classList.toggle('drop', dir === '')
    marked = dir
    const row = dir && rows().find((el) => el.matches('summary') && relOf(el) === dir)
    if (!row) return
    row.classList.add('drop')
    // Giữ chuột trên thư mục đang đóng thì mở nó ra.
    opening = setTimeout(() => { row.parentElement.open = true }, 700)
  }
  const outside = (e) => e.dataTransfer.types.includes('Files')
  const allowed = (dir) => dragging === null ||
    (dir !== parentOf(dragging) && dir !== dragging && !dir.startsWith(`${dragging}/`))

  box.addEventListener('dragstart', (e) => {
    const row = rowAt(e.target)
    if (!row) return
    dragging = relOf(row)
    leftAt = 0
    e.dataTransfer.effectAllowed = 'copyMove'
    // Không dùng text/plain: app khác sẽ nhận tên file như một đoạn chữ.
    e.dataTransfer.setData('application/x-file-viewer', dragging)
  })
  // Orca không cho plugin thả file ra app khác, nên chép sẵn để người dùng dán.
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) leftAt = Date.now() })
  document.addEventListener('dragover', () => { leftAt = 0 }, true)
  box.addEventListener('dragend', () => {
    const rel = dragging
    dragging = null
    mark(null)
    // Thả trượt ngay trong panel cũng phát dragleave, nhưng sát với dragend.
    if (rel !== null && leftAt && Date.now() - leftAt > 150) {
      copy(rel, `Orca không cho thả file ra ngoài, nên ${baseName(rel)} đã được chép sẵn. Bấm Ctrl+V ở app kia để dán.`)
    }
  })
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) mark(null) })
  box.addEventListener('dragover', (e) => {
    if (!rootId() || tree.hidden || (dragging === null && !outside(e))) return
    const dir = dirAt(e.target)
    if (!allowed(dir)) return mark(null)
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = dragging === null ? 'copy' : 'move'
    mark(dir)
  })
  box.addEventListener('drop', (e) => {
    const dir = dirAt(e.target)
    const from = dragging
    dragging = null
    mark(null)
    if (!rootId() || tree.hidden) return
    e.preventDefault()
    if (from !== null) return move(from, join(dir, baseName(from)))
    const items = [...e.dataTransfer.items].filter((item) => item.kind === 'file')
    const files = items.filter((item) => !item.webkitGetAsEntry()?.isDirectory).map((item) => item.getAsFile())
    const root = rootId()
    run(async () => {
      if (files.length) await upload(root, dir, files)
      if (files.length < items.length) say('Không kéo thả được thư mục từ ngoài vào. Hãy chép nó ở Explorer rồi dán vào đây bằng Ctrl+V.', true)
    })
  })
  // Thả trượt ra ngoài cây thì bỏ qua, không để trình duyệt mở file đó.
  document.addEventListener('dragover', (e) => { if (outside(e) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none' } })
  document.addEventListener('drop', (e) => e.preventDefault())

  return { openMenu }
}
