// Thay đổi file: đặt tên, Thùng rác, clipboard. Đường dẫn truyền vào đây đã được worker.mjs kiểm tra.
import { execFile } from 'node:child_process'
import { randomInt } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const fail = (code, message) => Object.assign(new Error(message), { code })
const exec = promisify(execFile)
const system32 = (...parts) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...parts)
const onlyWindows = () => {
  // shortcut: Thùng rác và clipboard mới có cho Windows, thêm macOS và Linux khi có người dùng.
  if (process.platform !== 'win32') throw fail('unsupported', 'Tính năng này mới hỗ trợ Windows')
}

export const isGitName = (name) => /^(\.git|git~\d+)$/i.test(name)

// Áp luật đặt tên của Windows ở mọi máy, để repo luôn checkout được trên Windows.
export function checkName(name) {
  const bad = typeof name !== 'string' || !name.trim() || name.length > 255 || /[\\/:*?"<>|\0-\x1f]|[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) || isGitName(name)
  if (bad) throw fail('invalid_params', `Tên không hợp lệ: ${name}`)
  return name
}

const exists = (full) => fs.lstat(full).then(() => true, (error) => {
  if (error.code === 'ENOENT') return false
  throw error
})

export async function createEntry(full, folder) {
  try {
    if (folder) await fs.mkdir(full)
    else await fs.writeFile(full, '', { flag: 'wx' })
  } catch (error) {
    throw error.code === 'EEXIST' ? fail('conflict', `Đã có ${path.basename(full)} ở đây`) : error
  }
}

export async function moveEntry(from, to) {
  // Chỉ đổi hoa thường thì trên Windows đích chính là nguồn.
  const sameFile = from.toLowerCase() === to.toLowerCase() && from !== to
  const [a, b] = sameFile ? await Promise.all([fs.lstat(from), fs.lstat(to).catch(() => null)]) : []
  if (!(b && a.ino === b.ino) && await exists(to)) throw fail('conflict', `Đã có ${path.basename(to)} ở đó`)
  if (`${to}${path.sep}`.startsWith(`${from}${path.sep}`)) throw fail('invalid_params', 'Không thể chuyển thư mục vào chính nó')
  await fs.rename(from, to)
}

// "ảnh.png" -> "ảnh (2).png" nếu tên đã có.
export async function freeName(dir, name) {
  checkName(name)
  const { name: stem, ext } = path.parse(name)
  for (let i = 2, next = name; ; i++) {
    if (!await exists(path.join(dir, next))) return next
    next = `${stem} (${i})${ext}`
  }
}

// ---- Thùng rác Windows: mỗi mục gồm $R… (dữ liệu) và $I… (đường dẫn cũ) ----

let sid = null

async function binOf(full) {
  onlyWindows()
  const { root } = path.parse(full)
  if (!/^[a-z]:\\$/i.test(root)) throw fail('unsupported', 'Ổ đĩa mạng không có Thùng rác')
  if (!sid) {
    const { stdout } = await exec(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { windowsHide: true })
    sid = stdout.match(/"(S-1-[\d-]+)"/)?.[1] ?? null
    if (!sid) throw new Error('Không xác định được Thùng rác của bạn')
  }
  const bin = path.join(root, '$Recycle.Bin', sid)
  if (!await exists(bin)) throw fail('unsupported', `Ổ ${root} chưa có Thùng rác`)
  return bin
}

// Trả về tên trong Thùng rác, dùng để khôi phục.
export async function trash(full) {
  const info = await fs.lstat(full)
  const bin = await binOf(full)
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const id = Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join('') +
    (info.isDirectory() ? '' : path.extname(full))
  const name = Buffer.from(`${full}\0`, 'utf16le')
  const head = Buffer.alloc(28)
  head.writeBigInt64LE(2n, 0)
  head.writeBigInt64LE(BigInt(info.isDirectory() ? 0 : info.size), 8)
  head.writeBigInt64LE(BigInt(Date.now()) * 10000n + 116444736000000000n, 16) // FILETIME
  head.writeInt32LE(name.length / 2, 24)
  const note = path.join(bin, `$I${id}`)
  await fs.writeFile(note, Buffer.concat([head, name]), { flag: 'wx' })
  try {
    await moveEntry(full, path.join(bin, `$R${id}`))
  } catch (error) {
    await fs.rm(note, { force: true })
    throw error
  }
  return id
}

export async function restore(id, full) {
  if (typeof id !== 'string' || !/^[A-Z\d]{6}(\.[^\\/:]*)?$/.test(id)) throw fail('invalid_params', 'Mã khôi phục không hợp lệ')
  const bin = await binOf(full)
  const note = path.join(bin, `$I${id}`)
  const data = await fs.readFile(note).catch(() => null)
  if (!data) throw fail('not_found', 'Không còn trong Thùng rác')
  if (data.toString('utf16le', 28).replace(/\0+$/, '') !== full) throw fail('not_permitted', 'Mục này không phải của đường dẫn đó')
  await moveEntry(path.join(bin, `$R${id}`), full)
  await fs.rm(note, { force: true })
}

// ---- Clipboard ----

// Script cố định; đường dẫn đi qua biến môi trường nên tên file không thể thành lệnh.
async function powershell(script, value) {
  onlyWindows()
  const { stdout } = await exec(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-STA', '-Command', script],
    { windowsHide: true, timeout: 20_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, FILE_VIEWER_PATH: value } })
  return stdout
}

export const copyToClipboard = (full) => powershell(
  "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:FILE_VIEWER_PATH", full)

const READ_CLIPBOARD = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$clip = [Windows.Forms.Clipboard]
if ($clip::ContainsFileDropList()) { $clip::GetFileDropList() | ForEach-Object { $_ }; exit }
$png = $clip::GetData('PNG')
if ($png -is [IO.MemoryStream]) { [IO.File]::WriteAllBytes($env:FILE_VIEWER_PATH, $png.ToArray()); '*'; exit }
$image = $clip::GetImage()
if ($image) { $image.Save($env:FILE_VIEWER_PATH, [Drawing.Imaging.ImageFormat]::Png); '*' }`

// Chép file hoặc ảnh đang có trong clipboard vào `dir`. Trả về tên các mục vừa tạo.
export async function pasteFromClipboard(dir) {
  const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  const image = await freeName(dir, `image-${stamp}.png`)
  const lines = (await powershell(READ_CLIPBOARD, path.join(dir, image))).split(/\r?\n/).filter(Boolean)
  if (lines[0] === '*') return [image]
  const names = []
  for (const source of lines) {
    const name = await freeName(dir, path.basename(source))
    try {
      await fs.cp(source, path.join(dir, name), { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true })
    } catch (error) {
      error.message = `${path.basename(source)}: ${error.message}${names.length ? ` (đã dán ${names.length} mục trước đó)` : ''}`
      throw error
    }
    names.push(name)
  }
  return names
}
