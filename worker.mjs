import fs from 'node:fs/promises'
import path from 'node:path'

const CHUNK = 700 * 1024
const MAX_ENTRIES = 2000
const TIME_LIMIT = 8000
const ROOTS_TTL = 10_000
const MAX_WATCHED = 300
const HEAVY = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'out',
  '.next', '.gradle', '.venv', 'venv', '__pycache__', '.idea', 'coverage'])
const SECRET = /(^\.env(\..+)?$)|(\.(pem|key|p12|pfx|jks|keystore)$)|(^id_(rsa|ed25519|ecdsa)$)/i

const fail = (code, message) => Object.assign(new Error(message), { code })

const isOutside = (base, target) => {
  const back = path.relative(base, target)
  return back === '..' || back.startsWith('..' + path.sep) || path.isAbsolute(back)
}

const isUnc = (p) => /^[\\/]{2}/.test(p)

// Nhánh đang checkout, đọc thẳng từ .git/HEAD nên đúng ngay sau `git checkout`. null nếu không phải gốc của repo.
async function currentBranch(folder) {
  try {
    let git = path.join(folder, '.git')
    if (!(await fs.stat(git)).isDirectory()) {
      // Worktree phụ: .git là file "gitdir: <đường dẫn>".
      const target = (await fs.readFile(git, 'utf8')).match(/^gitdir: (.+)/)?.[1].trim()
      if (!target) return null
      git = path.resolve(folder, target)
      // Repo lạ có thể trỏ gitdir tới \\host\share để mở kết nối mạng.
      if (isUnc(git) && !isUnc(folder)) return null
    }
    const head = (await fs.readFile(path.join(git, 'HEAD'), 'utf8')).trim()
    const branch = head.match(/^ref: refs\/heads\/(.+)$/)?.[1]
    if (branch) return branch === '.invalid' ? null : branch
    return /^[\da-f]{40,64}$/.test(head) ? head.slice(0, 7) : null
  } catch {
    return null
  }
}

export default function activate(orca) {
  let cached = null

  async function loadRoots() {
    const { workspaces, truncated, skippedHosts = [] } = await orca.host.call('workspace.list', {})
    const roots = new Map()
    const skipped = skippedHosts.map((h) => ({ name: h.hostId, reason: `Không kết nối được (${h.reason})` }))
    if (truncated) skipped.push({ name: '…', reason: 'Orca chỉ trả về một phần danh sách workspace' })
    for (const w of workspaces) {
      if (w.hostId === null || w.hostId === 'local') {
        roots.set(w.id, {
          id: w.id, name: w.project || path.basename(w.path) || w.name, branch: w.branch,
          project: w.projectId ?? null, path: w.path, kind: 'workspace'
        })
      } else {
        skipped.push({ id: w.id, name: w.name, reason: `Nằm trên ${w.hostId}` })
      }
    }
    const { settings } = await orca.host.call('settings.get', {})
    for (const line of String(settings.extraFolders ?? '').split(/\r?\n/)) {
      const folder = line.trim()
      if (!folder) continue
      if (!path.isAbsolute(folder)) {
        skipped.push({ name: folder, reason: 'Phải là đường dẫn tuyệt đối' })
        continue
      }
      const id = `folder:${folder}`
      roots.set(id, {
        id, name: path.basename(folder) || folder, branch: null, project: null, path: folder, kind: 'extra'
      })
    }
    // Giữ vài giây: đọc một file lớn gọi `read` nhiều lần, không cần hỏi lại Orca mỗi khối.
    cached = { roots, skipped, at: Date.now() }
    return cached
  }

  async function findRoot(rootId) {
    const fresh = cached && Date.now() - cached.at < ROOTS_TTL
    const root = (fresh ? cached : await loadRoots()).roots.get(rootId)
    if (!root) throw fail('invalid_params', 'Không có thư mục gốc này')
    return root
  }

  // Trả về đường dẫn thật, chắc chắn nằm trong root. Chặn ../ và symlink trỏ ra ngoài.
  async function resolveInside(rootId, rel = '') {
    if (typeof rel !== 'string' || rel.includes('\0')) {
      throw fail('invalid_params', 'Đường dẫn không hợp lệ')
    }
    const root = await findRoot(rootId)
    const denied = () => fail('not_permitted', 'File nằm ngoài thư mục được phép')
    const base = await fs.realpath(root.path)
    const wanted = path.resolve(base, rel)
    // Kiểm tra trước khi chạm ổ đĩa: realpath('\\\\host\\share') sẽ mở kết nối mạng trên Windows.
    if (path.isAbsolute(rel) || isOutside(base, wanted)) throw denied()
    const real = await fs.realpath(wanted)
    if (isOutside(base, real)) throw denied()
    return { root, base, real }
  }

  orca.panels.handle('roots', async () => {
    const { roots, skipped } = await loadRoots()
    const context = await orca.host.call('workspace.readContext', {})
    return {
      roots: await Promise.all([...roots.values()].map(async ({ path: folder, ...rest }) =>
        ({ ...rest, branch: await currentBranch(folder) ?? rest.branch }))),
      skipped,
      focusedId: context?.workspaceId ?? null
    }
  })

  orca.panels.handle('list', async ({ root, rel }) => {
    const { real } = await resolveInside(root, rel)
    // Lấy trước khi đọc, để thay đổi xảy ra giữa chừng vẫn được `watch` phát hiện.
    const { mtimeMs: mtime } = await fs.stat(real)
    const all = await fs.readdir(real, { withFileTypes: true })
    const entries = await Promise.all(all.slice(0, MAX_ENTRIES).map(async (d) => {
      const info = await fs.stat(path.join(real, d.name)).catch(() => null)
      const dir = info ? info.isDirectory() : d.isDirectory()
      return {
        name: d.name, dir, size: info?.size ?? 0, mtime: info?.mtimeMs ?? 0,
        heavy: dir && HEAVY.has(d.name)
      }
    }))
    entries.sort((a, b) => b.dir - a.dir ||
      a.name.localeCompare(b.name, undefined, { numeric: true }))
    return { entries, mtime, truncated: all.length > MAX_ENTRIES }
  })

  // Panel gọi định kỳ: nhánh hiện tại và mtime của các thư mục đang mở (null nếu không còn).
  orca.panels.handle('watch', async ({ root, dirs }) => {
    if (!Array.isArray(dirs) || dirs.length > MAX_WATCHED) throw fail('invalid_params', 'dirs không hợp lệ')
    const { base } = await resolveInside(root)
    const times = await Promise.all(dirs.map((rel) =>
      resolveInside(root, rel).then(({ real }) => fs.stat(real)).then((info) => info.mtimeMs, () => null)))
    return { branch: await currentBranch(base) ?? (await findRoot(root)).branch, times }
  })

  orca.panels.handle('stat', async ({ root, rel }) => {
    const { real } = await resolveInside(root, rel)
    const info = await fs.stat(real)
    return {
      size: info.size, mtime: info.mtimeMs, dir: info.isDirectory(),
      secret: SECRET.test(path.posix.basename(rel)) || SECRET.test(path.basename(real))
    }
  })

  orca.panels.handle('read', async ({ root, rel, offset = 0, length = CHUNK }) => {
    if (!Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(length) || length < 1) {
      throw fail('invalid_params', 'offset hoặc length sai')
    }
    const { real } = await resolveInside(root, rel)
    const info = await fs.stat(real)
    // Kiểm tra trước khi mở: mở một named pipe sẽ treo mãi.
    if (!info.isFile()) throw fail('invalid_params', 'Không phải file thường')
    const file = await fs.open(real, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(length, CHUNK, Math.max(0, info.size - offset)))
      const { bytesRead } = buffer.length
        ? await file.read(buffer, 0, buffer.length, offset)
        : { bytesRead: 0 }
      return {
        data: buffer.subarray(0, bytesRead).toString('base64'),
        bytes: bytesRead, size: info.size, mtime: info.mtimeMs
      }
    } finally {
      await file.close()
    }
  })

  // Duyệt cây, bỏ thư mục nặng và symlink. Trả về null khi hết giờ.
  async function* walk(base, signal) {
    const stopAt = Date.now() + TIME_LIMIT
    const queue = ['']
    for (const rel of queue) {
      if (signal?.aborted) return
      if (Date.now() > stopAt) { yield null; return }
      const items = await fs.readdir(path.join(base, rel), { withFileTypes: true })
        .catch(() => [])
      for (const d of items) {
        const next = rel ? `${rel}/${d.name}` : d.name
        if (d.isDirectory()) {
          if (!HEAVY.has(d.name)) queue.push(next)
        } else if (d.isFile()) {
          if (signal?.aborted) return
          if (Date.now() > stopAt) { yield null; return }
          yield next
        }
      }
    }
  }

  orca.panels.handle('find', async ({ root, q }, { signal }) => {
    const { base } = await resolveInside(root)
    const needle = String(q ?? '').trim().toLowerCase()
    const files = []
    if (!needle) return { files, truncated: false }
    for await (const rel of walk(base, signal)) {
      if (rel === null || files.length >= 200) return { files, truncated: true }
      if (rel.toLowerCase().includes(needle)) files.push(rel)
    }
    return { files, truncated: false }
  })

  orca.panels.handle('search', async ({ root, q, matchCase = false }, { signal }) => {
    const { base } = await resolveInside(root)
    const hits = []
    if (!q) return { hits, truncated: false }
    const needle = matchCase ? String(q) : String(q).toLowerCase()
    for await (const rel of walk(base, signal)) {
      if (rel === null) return { hits, truncated: true }
      if (SECRET.test(path.posix.basename(rel))) continue
      const full = path.join(base, rel)
      const info = await fs.stat(full).catch(() => null)
      if (!info || info.size > 1024 * 1024) continue
      const buffer = await fs.readFile(full).catch(() => null)
      if (!buffer || buffer.subarray(0, 8000).includes(0)) continue // file nhị phân
      for (const [i, line] of buffer.toString('utf8').split(/\r?\n/).entries()) {
        if (!(matchCase ? line : line.toLowerCase()).includes(needle)) continue
        hits.push({ rel, line: i + 1, text: line.trim().slice(0, 240) })
        if (hits.length >= 200) return { hits, truncated: true }
      }
    }
    return { hits, truncated: false }
  })

  orca.panels.handle('open', async ({ root, rel }) => {
    const found = await resolveInside(root, rel)
    if (found.root.kind !== 'workspace') {
      throw fail('not_permitted', 'Chỉ mở được file trong workspace')
    }
    const workspaceId = found.root.id
    await orca.host.call('editor.open', { workspaceId, path: rel })
    // Orca mở tab trong workspace chứa file mà không chuyển màn hình tới đó, nên ở group chat sẽ không thấy gì.
    const context = await orca.host.call('workspace.readContext', {})
    if (context?.workspaceId !== workspaceId) await orca.host.call('workspace.open', { workspaceId })
    return { opened: true }
  })
}
