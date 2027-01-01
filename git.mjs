// Đọc trạng thái Git trực tiếp từ file, không chạy lệnh git.
import fs from 'node:fs/promises'
import path from 'node:path'

const MAX_RULES_FILE = 1024 * 1024
// File .env thật, không tính bản mẫu như .env.example hay bản đã mã hóa .env.vault.
export const isEnvFile = (name) =>
  /^\.env(\..+)?$/i.test(name) && !/\.(example|sample|template|tmpl|dist|defaults?|schema|vault)$/i.test(name)
export const isUnc = (p) => /^[\\/]{2}/.test(p)
export const readText = (file) => fs.readFile(file, 'utf8').catch(() => '')

// Thư mục .git của `folder`, hoặc null. Worktree phụ và submodule có .git là file "gitdir: <đường dẫn>".
async function gitDirOf(folder) {
  const git = path.join(folder, '.git')
  const info = await fs.stat(git).catch(() => null)
  if (!info) return null
  if (info.isDirectory()) return git
  const target = (await readText(git)).match(/^gitdir: (.+)/)?.[1].trim()
  if (!target) return null
  const dir = path.resolve(folder, target)
  // Repo lạ có thể trỏ gitdir tới \\host\share để mở kết nối mạng.
  return isUnc(dir) && !isUnc(folder) ? null : dir
}

// Nhánh đang checkout, đúng ngay sau `git checkout`. null nếu `folder` không phải gốc của repo.
export async function currentBranch(folder) {
  const git = await gitDirOf(folder)
  if (!git) return null
  const head = (await readText(path.join(git, 'HEAD'))).trim()
  const branch = head.match(/^ref: refs\/heads\/(.+)$/)?.[1]
  if (branch) return branch === '.invalid' ? null : branch
  return /^[\da-f]{40,64}$/.test(head) ? head.slice(0, 7) : null
}

// ---- So khớp mẫu .gitignore, theo wildmatch.c của Git ----

// Git so khớp theo byte ("?" là một byte), nên đổi chuỗi sang dạng mỗi ký tự là một byte.
const bytes = (s) => Buffer.from(s).toString('latin1')
const lower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase())
const POSIX = {
  alnum: /[a-z\d]/i, alpha: /[a-z]/i, blank: /[ \t]/, cntrl: /[\0-\x1f\x7f]/, digit: /\d/, graph: /[!-~]/,
  lower: /[a-z]/, print: /[ -~]/, punct: /[!-/:-@[-`{-~]/, space: /[ \t\n\v\f\r]/, upper: /[A-Z]/, xdigit: /[a-f\d]/i
}

// Đọc "[...]" bắt đầu ở glob[i]. Trả về [hàm kiểm tra, vị trí sau "]"], hoặc null nếu sai cú pháp.
function parseClass(glob, i, fold) {
  const tests = []
  let previous = null
  i++
  const negated = glob[i] === '!' || glob[i] === '^'
  if (negated) i++
  for (let first = true; first || glob[i] !== ']'; first = false) {
    let c = glob[i]
    if (c === undefined) return null
    if (c === '[' && glob[i + 1] === ':') {
      const end = glob.indexOf(']', i + 2)
      if (end < 0) return null
      if (glob[end - 1] === ':' && end - 1 >= i + 2) {
        const name = glob.slice(i + 2, end - 1)
        if (!Object.hasOwn(POSIX, name)) return null
        tests.push((t) => POSIX[name].test(t) || (fold && name === 'upper' && POSIX.lower.test(t)))
        previous = null
        i = end + 1
        continue
      }
    }
    if (c === '-' && previous !== null && glob[i + 1] !== undefined && glob[i + 1] !== ']') {
      i++
      if (glob[i] === '\\') i++
      if (glob[i] === undefined) return null
      const [from, to] = [previous, glob[i]]
      const inRange = (t) => t >= from && t <= to
      tests.push((t) => inRange(t) || (fold && /[a-z]/.test(t) && inRange(t.toUpperCase())))
      previous = null
    } else {
      if (c === '\\') c = glob[++i]
      if (c === undefined) return null
      const literal = c
      tests.push((t) => t === literal)
      previous = c
    }
    i++
  }
  return [(t) => t !== '/' && tests.some((test) => test(t)) !== negated, i + 1]
}

// Token: ký tự thường, hàm kiểm tra một ký tự, hoặc STAR (*), DIRS (**/), ALL (/** ở cuối).
const [STAR, DIRS, ALL] = [Symbol('*'), Symbol('**/'), Symbol('**')]

function compile(glob, fold) {
  const tokens = []
  for (let i = 0; i < glob.length;) {
    const c = glob[i]
    if (c === '*') {
      const start = i
      while (glob[i] === '*') i++
      const alone = i - start >= 2 && (start === 0 || glob[start - 1] === '/')
      if (alone && i === glob.length) tokens.push(ALL)
      else if (alone && glob[i] === '/') { tokens.push(DIRS); i++ }
      else tokens.push(STAR)
    } else if (c === '?') {
      tokens.push((t) => t !== '/')
      i++
    } else if (c === '[') {
      const parsed = parseClass(glob, i, fold)
      if (!parsed) return null
      tokens.push(parsed[0])
      i = parsed[1]
    } else {
      if (c === '\\') i++
      if (glob[i] === undefined) return null
      tokens.push(fold ? lower(glob[i]) : glob[i])
      i++
    }
  }
  return tokens
}

// Theo dõi mọi vị trí có thể cùng lúc, nên mẫu như "*a*a*a*b" không làm treo worker.
function matches(tokens, text) {
  let states = new Set()
  const enter = (set, i) => {
    for (; !set.has(i); i++) {
      set.add(i)
      if (typeof tokens[i] !== 'symbol') return
    }
  }
  enter(states, 0)
  for (const t of text) {
    const next = new Set()
    for (const i of states) {
      const token = tokens[i]
      if (token === STAR) { if (t !== '/') enter(next, i) }
      else if (token === ALL) enter(next, i)
      else if (token === DIRS) { if (t === '/') enter(next, i); else next.add(i) }
      else if (typeof token === 'function' ? token(t) : token === t) enter(next, i + 1)
    }
    if (!next.size) return false
    states = next
  }
  return states.has(tokens.length)
}

export function parseRules(text, label, fold) {
  const rules = []
  text.replace(/^\uFEFF/, '').split('\n').forEach((raw, i) => {
    let line = raw.replace(/\r$/, '')
    if (!line || line.startsWith('#')) return
    // Bỏ dấu cách ở cuối, trừ dấu cách có "\" đứng trước.
    line = line.replace(/^((?:\\.|[^\\])*?) +$/, '$1')
    const source = line
    const negated = line.startsWith('!')
    if (negated) line = line.slice(1)
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.slice(0, -1)
    const nameOnly = !line.includes('/')
    const tokens = compile(bytes(line.replace(/^\//, '')), fold)
    if (!line || !tokens) return
    rules.push({ negated, dirOnly, nameOnly, tokens, text: `${label}:${i + 1}  ${source}` })
  })
  return rules.reverse() // dòng sau thắng dòng trước
}

// ---- Repo ----

async function findRepo(dir) {
  for (let root = dir; ; root = path.dirname(root)) {
    const gitDir = await gitDirOf(root)
    if (gitDir) {
      const common = (await readText(path.join(gitDir, 'commondir'))).trim()
      return { root, gitDir, commonDir: common ? path.resolve(gitDir, common) : gitDir }
    }
    if (path.dirname(root) === root) return null
  }
}

const setting = (config, key) =>
  config.match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*"?([^"\\r\\n#;]*)`, 'im'))?.[1].trim()

// File ignore chung của user. shortcut: không đọc [include] và cấu hình cấp hệ thống, thêm vào nếu có người dùng tới.
async function globalRulesFile(repo, config) {
  const home = process.env.HOME || process.env.USERPROFILE
  const xdg = process.env.XDG_CONFIG_HOME || (home && path.join(home, '.config'))
  const configured = setting(config, 'excludesfile') ??
    (home && setting(await readText(path.join(home, '.gitconfig')), 'excludesfile')) ??
    (xdg && setting(await readText(path.join(xdg, 'git', 'config')), 'excludesfile'))
  if (!configured) return xdg ? path.join(xdg, 'git', 'ignore') : null
  const file = home ? configured.replace(/^~(?=[\\/])/, () => home) : configured
  return isUnc(file) || !path.isAbsolute(file) ? null : file
}

// Các file quyết định trạng thái ignore của những mục trong `dir`, theo thứ tự ưu tiên tăng dần.
async function sourcesFor(dir) {
  const repo = await findRepo(dir)
  if (!repo) return null
  const parts = path.relative(repo.root, dir).split(path.sep).filter(Boolean)
  // Git không áp .gitignore vào bên trong .git.
  if (parts.includes('.git')) return null
  const config = await readText(path.join(repo.commonDir, 'config'))
  const shared = await globalRulesFile(repo, config)
  const files = [
    ...(shared ? [{ file: shared, label: shared, base: '' }] : []),
    { file: path.join(repo.commonDir, 'info', 'exclude'), label: '.git/info/exclude', base: '' }
  ]
  for (let i = 0; i <= parts.length; i++) {
    const base = parts.slice(0, i).map((p) => `${p}/`).join('')
    files.push({ file: path.join(repo.root, base, '.gitignore'), label: `${base}.gitignore`, base })
  }
  return { repo, config, parts, files, index: path.join(repo.gitDir, 'index') }
}

// Đổi khi .gitignore hoặc index đổi, để panel biết phải đọc lại.
export async function gitStamp(dir) {
  const found = await sourcesFor(dir)
  if (!found) return ''
  const times = await Promise.all([...found.files.map((f) => f.file), found.index].map((file) =>
    fs.stat(file).then((info) => `${info.mtimeMs}:${info.size}`, () => '-')))
  return times.join('|')
}

let cachedIndex = null

// { mtimeMs, paths }: paths là mọi file Git đang theo dõi (-> thông tin trong index) và các thư mục chứa chúng
// (-> null). Trả về null nếu không đọc được index.
export async function readIndex({ index: file, hashSize }) {
  const info = await fs.stat(file).catch(() => null)
  if (!info) return { mtimeMs: 0, paths: new Map() } // repo chưa add file nào
  const key = `${file}|${info.mtimeMs}|${info.size}`
  if (cachedIndex?.key !== key) {
    cachedIndex = { key, mtimeMs: info.mtimeMs, paths: parseIndex(await fs.readFile(file), hashSize) }
  }
  return cachedIndex.paths && cachedIndex
}

export function parseIndex(data, hashSize) {
  try {
    const version = data.readUInt32BE(4)
    if (data.toString('latin1', 0, 4) !== 'DIRC' || version < 2 || version > 4) return null
    const paths = new Map()
    let at = 12
    let name = Buffer.alloc(0)
    for (let left = data.readUInt32BE(8); left > 0; left--) {
      const start = at
      at += 40 + hashSize
      const flags = data.readUInt16BE(at)
      const extended = flags & 0x4000
      const entry = {
        mtimeMs: data.readUInt32BE(start + 8) * 1000 + data.readUInt32BE(start + 12) / 1e6,
        mode: data.readUInt32BE(start + 24), size: data.readUInt32BE(start + 36),
        hash: data.toString('hex', start + 40, start + 40 + hashSize),
        conflict: Boolean(flags & 0x3000),
        // assume-unchanged hoặc skip-worktree: Git không so file này với ổ đĩa.
        assumed: Boolean(flags & 0x8000 || (extended && data.readUInt16BE(at + 2) & 0x4000))
      }
      at += extended ? 4 : 2
      let kept = 0
      if (version === 4) {
        // Bản 4 chỉ ghi phần khác với tên trước đó, số byte phải bỏ là varint.
        let byte = data.readUInt8(at++)
        let strip = byte & 127
        while (byte & 128) {
          byte = data.readUInt8(at++)
          strip = (strip + 1) * 128 + (byte & 127)
        }
        kept = name.length - strip
      }
      const end = data.indexOf(0, at)
      if (end < 0) return null
      name = Buffer.concat([name.subarray(0, kept), data.subarray(at, end)])
      at = version === 4 ? end + 1 : start + ((end - start + 8) & ~7)
      let text = name.toString('utf8').replace(/\/$/, '') // sparse index ghi cả thư mục
      paths.set(text, entry)
      text = text.slice(0, Math.max(0, text.lastIndexOf('/')))
      while (text && !paths.has(text)) {
        paths.set(text, null)
        text = text.slice(0, Math.max(0, text.lastIndexOf('/')))
      }
    }
    // "link": split index, phần lớn danh sách nằm ở file khác.
    return data.toString('latin1', at, at + 4) === 'link' ? null : paths
  } catch {
    return null
  }
}

// Luật trong một file ignore. `base` là thư mục chứa nó, tính từ gốc repo.
export async function readRules({ file, label, base }, fold) {
  // Git không theo symlink cho .gitignore.
  const info = await fs.lstat(file).catch(() => null)
  if (!info?.isFile() || info.size > MAX_RULES_FILE) return { base, rules: [] }
  return { base, rules: parseRules(await readText(file), label, fold) }
}

// Dòng làm `rel` bị ignore, hoặc null. Không xét thư mục cha.
export function decide(sources, rel, isDir, fold) {
  const prepare = (s) => fold ? lower(bytes(s)) : bytes(s)
  const name = prepare(rel.slice(rel.lastIndexOf('/') + 1))
  for (const { base, rules } of sources.toReversed()) {
    const local = prepare(rel.slice(base.length))
    const rule = rules.find((r) => (isDir || !r.dirOnly) && matches(r.tokens, r.nameOnly ? name : local))
    if (rule) return rule.negated ? null : rule.text
  }
  return null
}

// Repo chứa `dir` cùng mọi luật ignore áp lên các mục trong đó, null nếu không thuộc repo nào.
export async function openRepo(dir) {
  const found = await sourcesFor(dir)
  if (!found) return null
  const { config, parts, files } = found
  const fold = setting(config, 'ignorecase')?.toLowerCase() === 'true'
  const sources = await Promise.all(files.map((f) => readRules(f, fold)))
  // Thư mục cha bị ignore thì mọi thứ bên trong cũng vậy, kể cả khi có .gitignore bỏ ignore ở dưới.
  const fixed = sources.length - parts.length
  let inherited = null
  for (let i = 1; i <= parts.length && !inherited; i++) {
    inherited = decide(sources.slice(0, fixed + i - 1), parts.slice(0, i).join('/'), true, fold)
  }
  const hashSize = setting(config, 'objectformat')?.toLowerCase() === 'sha256' ? 32 : 20
  return { ...found, fold, sources, inherited, hashSize }
}

/**
 * entries: [{ name, dir }] nằm trong `dir`. Trả về null nếu không thuộc repo nào, không thì
 * { inherited, of(entry) -> { rule, tracked } }: rule là dòng làm nó bị ignore (hoặc null),
 * tracked là true nếu Git vẫn theo dõi nó, inherited là true nếu chính `dir` đã bị ignore.
 */
export async function readIgnores(dir) {
  const found = await openRepo(dir)
  if (!found) return null
  const { parts, fold, sources, inherited } = found
  const tracked = (await readIndex(found))?.paths
  const prefix = parts.map((p) => `${p}/`).join('')
  return {
    inherited: Boolean(inherited),
    of: (entry) => ({
      rule: inherited ?? decide(sources, prefix + entry.name, entry.dir, fold),
      tracked: tracked?.has(prefix + entry.name) ?? false
    })
  }
}
