// Tìm file chưa commit như `git status`, đọc thẳng từ .git, không chạy lệnh git.
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { decide, isEnvFile, isUnc, openRepo, readIndex, readRules, readText } from './git.mjs'

const MAX_OBJECT = 64 * 1024 * 1024
const MAX_CHAIN = 4096 // giới hạn của chính Git
const TIME_LIMIT = 8000
// Không tìm .env trong này: quá nhiều file, và là code của người khác.
const PACKAGES = new Set(['node_modules', '.venv', 'venv'])
const [SUBMODULE, FOLDER, LINK] = [0o160000, 0o040000, 0o120000]
const typeOf = (mode) => mode & 0o170000

// ---- Kho object ----

function applyDelta(base, delta) {
  let at = 0
  const varint = () => {
    let value = 0
    for (let scale = 1; ; scale *= 128) {
      const byte = delta.readUInt8(at++)
      value += (byte & 127) * scale
      if (!(byte & 128)) return value
    }
  }
  if (varint() !== base.length) throw new Error('Object Git bị hỏng')
  const size = varint()
  const parts = []
  let total = 0
  while (at < delta.length) {
    const op = delta[at++]
    let part
    if (op & 128) {
      let [from, count] = [0, 0]
      for (let i = 0; i < 4; i++) if (op & (1 << i)) from += delta.readUInt8(at++) * 2 ** (8 * i)
      for (let i = 0; i < 3; i++) if (op & (16 << i)) count += delta.readUInt8(at++) * 2 ** (8 * i)
      part = base.subarray(from, from + (count || 0x10000))
    } else {
      part = delta.subarray(at, at += op)
    }
    total += part.length
    if (!part.length || total > size || total > MAX_OBJECT) throw new Error('Object Git bị hỏng')
    parts.push(part)
  }
  if (total !== size) throw new Error('Object Git bị hỏng')
  return Buffer.concat(parts)
}

async function openPack(file, hashSize) {
  const idx = await fs.readFile(file)
  if (idx.readUInt32BE(0) !== 0xff744f63 || idx.readUInt32BE(4) !== 2) throw new Error('Không đọc được pack index kiểu cũ')
  const count = idx.readUInt32BE(8 + 255 * 4)
  const hashes = 8 + 256 * 4
  const offsets = hashes + count * (hashSize + 4)
  return {
    handle: await fs.open(file.replace(/idx$/, 'pack'), 'r'),
    cache: new Map(),
    find(hash) {
      let low = hash[0] ? idx.readUInt32BE(8 + (hash[0] - 1) * 4) : 0
      let high = idx.readUInt32BE(8 + hash[0] * 4)
      while (low < high) {
        const mid = (low + high) >> 1
        const at = hashes + mid * hashSize
        const order = idx.compare(hash, 0, hashSize, at, at + hashSize)
        if (!order) {
          const offset = idx.readUInt32BE(offsets + mid * 4)
          return offset < 2 ** 31 ? offset : Number(idx.readBigUInt64BE(offsets + count * 4 + (offset - 2 ** 31) * 8))
        }
        if (order < 0) low = mid + 1; else high = mid
      }
      return -1
    }
  }
}

async function openStore(commonDir, hashSize) {
  const dirs = [path.join(commonDir, 'objects')]
  for (const dir of dirs) {
    if (dirs.length > 20) break
    for (const line of (await readText(path.join(dir, 'info', 'alternates'))).split(/\r?\n/)) {
      const other = line && !line.startsWith('#') && path.resolve(dir, line)
      // Repo lạ có thể trỏ tới \\host\share để mở kết nối mạng.
      if (other && !dirs.includes(other) && (isUnc(commonDir) || !isUnc(other))) dirs.push(other)
    }
  }
  const packs = []
  const close = () => Promise.all(packs.map((pack) => pack.handle.close()))

  async function readPacked(pack, offset, depth) {
    const cached = pack.cache.get(offset)
    if (cached) return cached
    if (depth > MAX_CHAIN) throw new Error('Object Git bị hỏng')
    const slice = async (from, length) => {
      const { buffer, bytesRead } = await pack.handle.read(Buffer.alloc(length), 0, length, from)
      return buffer.subarray(0, bytesRead)
    }
    const head = await slice(offset, 64)
    let at = 0
    let byte = head.readUInt8(at++)
    const type = (byte >> 4) & 7
    let size = byte & 15
    for (let scale = 16; byte & 128; scale *= 128) {
      byte = head.readUInt8(at++)
      size += (byte & 127) * scale
    }
    if (size > MAX_OBJECT) throw new Error('Object Git quá lớn')
    let base = null
    if (type === 6) {
      byte = head.readUInt8(at++)
      let back = byte & 127
      while (byte & 128) {
        byte = head.readUInt8(at++)
        back = (back + 1) * 128 + (byte & 127)
      }
      base = await readPacked(pack, offset - back, depth + 1)
    } else if (type === 7) {
      base = await read(head.subarray(at, at += hashSize), depth + 1)
    }
    // Dữ liệu nén chỉ có thể dài hơn bản gốc một chút; zlib tự bỏ qua phần thừa phía sau.
    const data = inflateSync(await slice(offset + at, size + (size >> 8) + 128), { maxOutputLength: size || 1 })
    const result = base ? applyDelta(base, data) : data
    pack.cache.set(offset, result)
    return result
  }

  async function read(hash, depth = 0) {
    const hex = hash.toString('hex')
    for (const dir of dirs) {
      const packed = await fs.readFile(path.join(dir, hex.slice(0, 2), hex.slice(2))).catch(() => null)
      if (!packed) continue
      const data = inflateSync(packed, { maxOutputLength: MAX_OBJECT })
      return data.subarray(data.indexOf(0) + 1)
    }
    for (const pack of packs) {
      const offset = pack.find(hash)
      if (offset >= 0) return readPacked(pack, offset, depth)
    }
    throw new Error('Thiếu object Git')
  }

  try {
    for (const dir of dirs) {
      for (const name of await fs.readdir(path.join(dir, 'pack')).catch(() => [])) {
        if (name.endsWith('.idx')) packs.push(await openPack(path.join(dir, 'pack', name), hashSize))
      }
    }
  } catch (error) {
    await close()
    throw error
  }
  return { read, close }
}

// ---- HEAD ----

// Mã commit đang checkout, null nếu repo chưa có commit.
async function headCommit({ gitDir, commonDir }) {
  let text = (await readText(path.join(gitDir, 'HEAD'))).trim()
  for (let i = 0; i < 5; i++) {
    if (/^[\da-f]{40,64}$/.test(text)) return text
    const ref = text.match(/^ref: (refs\/.+)$/)?.[1]
    if (!ref || ref.includes('..') || ref === 'refs/heads/.invalid') throw new Error('Không đọc được HEAD')
    text = (await readText(path.join(gitDir, ref))).trim() || (await readText(path.join(commonDir, ref))).trim()
    if (!text) {
      const line = (await readText(path.join(commonDir, 'packed-refs'))).split(/\r?\n/).find((l) => l.endsWith(` ${ref}`))
      return line ? line.split(' ')[0] : null
    }
  }
  throw new Error('Không đọc được HEAD')
}

let cachedHead = null

// Mọi file trong commit HEAD: đường dẫn -> { mode, hash }.
async function headFiles(repo, hashSize) {
  const commit = await headCommit(repo)
  if (!commit) return new Map()
  const key = `${repo.commonDir}|${commit}`
  if (cachedHead?.key === key) return cachedHead.files
  const files = new Map()
  const store = await openStore(repo.commonDir, hashSize)
  try {
    const tree = (await store.read(Buffer.from(commit, 'hex'))).toString('latin1').match(/^tree ([\da-f]+)\n/)?.[1]
    if (!tree) throw new Error('Object Git bị hỏng')
    const queue = [['', Buffer.from(tree, 'hex')]]
    for (const [prefix, hash] of queue) {
      const data = await store.read(hash)
      for (let at = 0; at < data.length;) {
        const space = data.indexOf(32, at)
        const end = data.indexOf(0, space)
        if (space < 0 || end < 0) throw new Error('Object Git bị hỏng')
        const mode = parseInt(data.toString('latin1', at, space), 8)
        const name = prefix + data.toString('utf8', space + 1, end)
        at = end + 1 + hashSize
        const child = data.subarray(end + 1, at)
        if (typeOf(mode) === FOLDER) queue.push([`${name}/`, child])
        else files.set(name, { mode, hash: child.toString('hex') })
      }
    }
  } finally {
    await store.close()
  }
  cachedHead = { key, files }
  return files
}

// ---- So sánh ----

let cachedHashes = new Map()

// Nội dung trên đĩa có đúng là blob `hash` không.
async function sameContent(full, info, hash, algorithm) {
  // shortcut: file trên 64 MB coi như đã sửa khi mtime đổi, đọc theo luồng nếu có người cần.
  if (info.size > MAX_OBJECT) return false
  const data = info.isSymbolicLink()
    ? Buffer.from((await fs.readlink(full)).replaceAll(path.sep, '/')) : await fs.readFile(full)
  const is = (content) => createHash(algorithm).update(`blob ${content.length}\0`).update(content).digest('hex') === hash
  // shortcut: chỉ khác kiểu xuống dòng thì coi như chưa sửa, vì autocrlf thường nằm ở cấu hình hệ thống mà
  // plugin không đọc. File qua bộ lọc (Git LFS) chỉ so được bằng mtime, làm thêm nếu có người dùng tới.
  return is(data) || (data.includes('\r\n') && is(Buffer.from(data.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')))
}

const isGitHub = (config) => /^[ \t]*\[remote "[^"\n]*"\][^[]*?^[ \t]*url[ \t]*=.*github/im.test(config)

/**
 * File chưa commit trong `dir`, đường dẫn tính từ `dir`. null nếu không thuộc repo có remote GitHub.
 * added: file mới; kết thúc bằng "/" nghĩa là cả thư mục đều mới. deleted: có trong HEAD nhưng đã bị xóa.
 * exposed: file .env đã hoặc có thể bị commit, vì Git đang theo dõi hoặc chưa ignore.
 */
export async function readChanges(dir, signal) {
  const found = await openRepo(dir)
  if (!found || !isGitHub(found.config)) return null
  const { repo, parts, fold, sources, inherited, hashSize, config } = found
  const [index, head] = await Promise.all([readIndex(found), headFiles(repo, hashSize)])
  if (!index) throw new Error('Không đọc được index của Git')
  const { paths, mtimeMs: indexTime } = index
  const checkExec = process.platform !== 'win32' && !/^[ \t]*filemode[ \t]*=[ \t]*false/im.test(config)
  const algorithm = hashSize === 32 ? 'sha256' : 'sha1'
  const prefix = parts.map((p) => `${p}/`).join('')
  const folded = fold && new Map([...paths.keys()].map((p) => [p.toLowerCase(), p]))
  const nameInIndex = (p) => paths.has(p) || !fold ? p : folded.get(p.toLowerCase())
  const stopAt = Date.now() + TIME_LIMIT
  const [modified, added, deleted, exposed, suspects, seen] = [[], [], [], [], [], new Set()]

  async function list(rel, above, ignored) {
    if (signal?.aborted) throw new Error('Đã hủy')
    if (Date.now() > stopAt) throw new Error('Repo quá lớn, quét quá 8 giây')
    const items = await fs.readdir(path.join(repo.root, rel), { withFileTypes: true }).catch(() => [])
    if (ignored || !items.some((d) => d.name === '.gitignore')) return [items, above]
    const file = path.join(repo.root, rel, '.gitignore')
    return [items, [...above, await readRules({ file, label: '', base: rel }, fold)]]
  }

  // Git không báo thư mục mới nếu bên trong trống hoặc chỉ có file bị ignore.
  async function hasFiles(rel, above) {
    const [items, rules] = await list(rel, above, false)
    if (items.some((d) => d.name === '.git')) return true
    const kept = items.filter((d) => !decide(rules, rel + d.name, d.isDirectory(), fold))
    let any = kept.some((d) => !d.isDirectory())
    for (const d of kept) {
      if (!d.isDirectory()) { if (isEnvFile(d.name)) exposed.push(rel + d.name) }
      // Đã biết là có file thì vẫn đi tiếp để tìm .env.
      else if (!(any && PACKAGES.has(d.name)) && await hasFiles(`${rel}${d.name}/`, rules)) any = true
    }
    return any
  }

  async function checkFile(rel, name, entry) {
    const info = await fs.lstat(path.join(repo.root, rel)).catch(() => null)
    if (!info) return deleted.push(name)
    const link = typeOf(entry.mode) === LINK
    if ((info.isSymbolicLink() && !link) || (checkExec && !link && Boolean(info.mode & 0o100) !== Boolean(entry.mode & 0o100))) {
      return modified.push(rel)
    }
    // mtimeMs là số thực nên chỉ đúng tới khoảng 0,0005 ms.
    const same = info.size % 2 ** 32 === entry.size && Math.abs(info.mtimeMs - entry.mtimeMs) < 0.001
    // File ghi cùng lúc với index có thể đã đổi mà mtime không đổi, nên phải xem nội dung.
    if (!same || entry.mtimeMs >= indexTime - 0.001) suspects.push({ rel, info, entry })
  }

  async function walk(rel, above, ignored) {
    const [items, rules] = await list(rel, above, ignored)
    await Promise.all(items.map(async (d) => {
      if (d.name === '.git') return
      const child = rel + d.name
      const isDir = d.isDirectory()
      const name = nameInIndex(child)
      const entry = paths.get(name) // null: thư mục có file được theo dõi, undefined: không có trong index
      const skip = ignored || Boolean(decide(rules, child, isDir, fold))
      if (isDir && entry === null) return walk(`${child}/`, rules, skip)
      if (entry && isDir === (typeOf(entry.mode) === SUBMODULE)) {
        seen.add(name)
        if (!isDir && isEnvFile(d.name)) exposed.push(child)
        const old = head.get(name)
        if (!old) added.push(child)
        else if (entry.conflict || old.hash !== entry.hash || old.mode !== entry.mode) modified.push(child)
        // shortcut: submodule chỉ so commit đã add, không xem bên trong.
        else if (!isDir && !entry.assumed) await checkFile(child, name, entry)
        return
      }
      if (skip) return
      if (!isDir) {
        added.push(child)
        if (isEnvFile(d.name)) exposed.push(child)
      } else if (await hasFiles(`${child}/`, rules)) added.push(`${child}/`)
    }))
  }

  await walk(prefix, sources.slice(0, -1), Boolean(inherited))
  for (const [name, entry] of paths) {
    if (!entry || seen.has(name) || !name.startsWith(prefix)) continue
    if (typeOf(entry.mode) === FOLDER) throw new Error('Chưa hỗ trợ sparse index')
    const old = head.get(name)
    if (!(entry.assumed || typeOf(entry.mode) === SUBMODULE) || old?.hash !== entry.hash) deleted.push(name)
  }
  for (const name of head.keys()) if (!paths.has(name) && name.startsWith(prefix)) deleted.push(name)

  const hashes = new Map()
  for (const { rel, info, entry } of suspects) {
    if (signal?.aborted) throw new Error('Đã hủy')
    if (Date.now() > stopAt) { cachedHashes = hashes; throw new Error('Repo quá lớn, quét quá 8 giây') }
    const full = path.join(repo.root, rel)
    const key = `${full}|${info.mtimeMs}|${info.size}|${entry.hash}`
    const same = cachedHashes.get(key) ?? await sameContent(full, info, entry.hash, algorithm).catch(() => false)
    hashes.set(key, same)
    if (!same) modified.push(rel)
  }
  cachedHashes = hashes
  const local = (names) => names.map((name) => name.slice(prefix.length)).sort()
  return { modified: local(modified), added: local(added), deleted: local(deleted), exposed: local(exposed) }
}
