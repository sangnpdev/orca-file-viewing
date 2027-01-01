import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import activate from '../worker.mjs'

const handlers = {}
const calls = []
let context = null
let temp

const ask = (name, input) => handlers[name](input, { signal: new AbortController().signal })
const denied = (code) => (error) => error.code === code

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' })

before(async () => {
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'file-viewer-'))
  const repo = path.join(temp, 'repo có dấu')
  await fs.mkdir(path.join(repo, 'src'), { recursive: true })
  await fs.mkdir(path.join(repo, 'node_modules'))
  await fs.mkdir(path.join(temp, 'outside'))
  await fs.writeFile(path.join(temp, 'outside', 'secret.txt'), 'bí mật')
  await fs.writeFile(path.join(repo, 'src', 'chào.js'), 'một\nHello\n')
  await fs.writeFile(path.join(repo, 'node_modules', 'x.js'), 'Hello')
  await fs.writeFile(path.join(repo, '.env'), 'KEY=Hello')
  await fs.writeFile(path.join(repo, 'big.bin'), Buffer.alloc(1_000_000, 7))
  // junction không cần quyền admin trên Windows
  await fs.symlink(path.join(temp, 'outside'), path.join(repo, 'link'), 'junction')
  activate({
    panels: { handle: (name, fn) => { handlers[name] = fn } },
    host: {
      call: async (method, params) => {
        calls.push([method, params])
        if (method === 'workspace.list') {
          return {
            workspaces: [
              { id: 'w1', name: 'repo', branch: 'main', path: repo, hostId: 'local' },
              { id: 'w2', name: 'xa', branch: 'main', path: '/srv', hostId: 'ssh:box' }
            ], truncated: false, skippedHosts: [{ hostId: 'runtime:wsl', reason: 'offline' }]
          }
        }
        if (method === 'settings.get') return { settings: { extraFolders: `${path.join(temp, 'outside')}\nkhong/tuyet/doi` } }
        if (method === 'workspace.readContext') return context
        return { opened: true }
      }
    }
  })
})
after(() => fs.rm(temp, { recursive: true, force: true }))

test('roots: bỏ máy khác kèm lý do, không lộ đường dẫn tuyệt đối', async () => {
  const answer = await ask('roots', {})
  assert.deepEqual(answer.roots.map((r) => r.kind), ['workspace', 'extra'])
  assert.ok(answer.roots.every((r) => !('path' in r)))
  assert.equal(answer.skipped.length, 3)
  assert.equal(answer.focusedId, null)
})

test('đường dẫn ra ngoài root bị từ chối ở mọi handler nhận rel', async () => {
  const bad = ['../../', '../outside/secret.txt', path.join(temp, 'outside', 'secret.txt'), '\\\\127.0.0.1\\c$\\x', 'link/secret.txt', 'link']
  for (const name of ['list', 'stat', 'read', 'open']) {
    for (const rel of bad) await assert.rejects(ask(name, { root: 'w1', rel }), denied('not_permitted'), `${name} ${rel}`)
  }
  await assert.rejects(ask('read', { root: 'w1', rel: 'a\0b' }), denied('invalid_params'))
  await assert.rejects(ask('read', { root: 'w2', rel: 'x' }), denied('invalid_params'))
  assert.ok(!calls.some(([method]) => method === 'editor.open'))
})

test('list và stat', async () => {
  const { entries } = await ask('list', { root: 'w1', rel: '' })
  assert.ok(entries.find((e) => e.name === 'node_modules').heavy)
  assert.ok(entries[0].dir)
  assert.equal((await ask('stat', { root: 'w1', rel: '.env' })).secret, true)
  assert.equal((await ask('stat', { root: 'w1', rel: 'src/chào.js' })).secret, false)
})

test('read trả về từng khối', async () => {
  const a = await ask('read', { root: 'w1', rel: 'big.bin' })
  const b = await ask('read', { root: 'w1', rel: 'big.bin', offset: a.bytes })
  assert.equal(a.bytes + b.bytes, 1_000_000)
  assert.ok(JSON.stringify(a).length < 1024 * 1024)
  assert.equal((await ask('read', { root: 'w1', rel: 'big.bin', offset: 1_000_000 })).bytes, 0)
  await assert.rejects(ask('read', { root: 'w1', rel: 'src' }), denied('invalid_params'))
})

test('find và search bỏ thư mục nặng, symlink và file bí mật', async () => {
  assert.deepEqual((await ask('find', { root: 'w1', q: '.JS' })).files, ['src/chào.js'])
  assert.deepEqual((await ask('search', { root: 'w1', q: 'hello' })).hits, [{ rel: 'src/chào.js', line: 2, text: 'Hello' }])
  assert.deepEqual((await ask('search', { root: 'w1', q: 'hello', matchCase: true })).hits, [])
})

test('open chỉ cho file trong workspace', async () => {
  const extra = (await ask('roots', {})).roots[1].id
  await assert.rejects(ask('open', { root: extra, rel: 'secret.txt' }), denied('not_permitted'))
  assert.deepEqual(await ask('open', { root: 'w1', rel: 'src/chào.js' }), { opened: true })
  assert.deepEqual(calls.at(-1), ['workspace.open', { workspaceId: 'w1' }])
  context = { workspaceId: 'w1' }
  calls.length = 0
  await ask('open', { root: 'w1', rel: 'src/chào.js' })
  context = null
  assert.ok(!calls.some(([method]) => method === 'workspace.open'))
})

test('watch: nhánh theo git checkout, cả worktree phụ, và mtime thư mục', async () => {
  const repo = path.join(temp, 'repo có dấu')
  git('init', '-q', '-b', 'main', repo)
  git('-C', repo, 'commit', '-q', '--allow-empty', '-m', 'x')
  const before = await ask('watch', { root: 'w1', dirs: ['', 'src', 'mất', '../'] })
  assert.equal(before.branch, 'main')
  assert.deepEqual(before.versions.map((t) => t === null), [false, false, true, true])
  assert.equal(before.versions[1], (await ask('list', { root: 'w1', rel: 'src' })).version)
  git('-C', repo, 'checkout', '-q', '-b', 'tính-năng/b')
  await fs.writeFile(path.join(repo, 'src', 'mới.js'), '')
  const after = await ask('watch', { root: 'w1', dirs: ['', 'src'] })
  assert.equal(after.branch, 'tính-năng/b')
  assert.notEqual(after.versions[1], before.versions[1])
  git('-C', repo, 'checkout', '-q', '--detach')
  assert.match((await ask('watch', { root: 'w1', dirs: [] })).branch, /^[\da-f]{7}$/)

  const extra = path.join(temp, 'outside')
  await fs.rm(path.join(extra, 'secret.txt'))
  git('-C', repo, 'worktree', 'add', '-q', '-b', 'phụ', extra)
  const { roots } = await ask('roots', {})
  assert.equal(roots[1].branch, 'phụ')
  await fs.rm(path.join(extra, '.git')) // file ẩn, Windows không cho ghi đè
  await fs.writeFile(path.join(extra, '.git'), 'gitdir: \\\\127.0.0.1\\khong-co\\x')
  assert.equal((await ask('watch', { root: roots[1].id, dirs: [] })).branch, null)
})

test('phần đọc không ghi file, không chạy lệnh; không phần nào chạm mạng', async () => {
  for (const [file, imports] of [['worker.mjs', ['node:fs/promises', 'node:path', './changes.mjs', './files.mjs', './git.mjs']],
    ['files.mjs', ['node:child_process', 'node:crypto', 'node:fs/promises', 'node:path', 'node:util']],
    ['changes.mjs', ['node:crypto', 'node:fs/promises', 'node:path', 'node:zlib', './git.mjs']], ['git.mjs', ['node:fs/promises', 'node:path']]]) {
    const source = await fs.readFile(new URL(`../${file}`, import.meta.url), 'utf8')
    assert.deepEqual([...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]), imports)
    assert.doesNotMatch(source, /import\(|require\(|fetch\(/)
    if (file === 'git.mjs' || file === 'changes.mjs') assert.doesNotMatch(source, /writeFile|appendFile|\.rm\(|unlink|rename\(/)
  }
})
