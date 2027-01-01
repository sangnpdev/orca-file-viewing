import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import activate from '../worker.mjs'

const handlers = {}
const ask = (name, input) => handlers[name]({ root: 'w', ...input }, { signal: new AbortController().signal })
const code = (wanted) => (error) => error.code === wanted
const windows = { skip: process.platform !== 'win32' && 'chỉ có trên Windows' }
let temp, repo
const at = (...parts) => path.join(repo, ...parts)
const text = (...parts) => fs.readFile(at(...parts), 'utf8')
const gone = (...parts) => assert.rejects(fs.lstat(at(...parts)), code('ENOENT'))

before(async () => {
  temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'file-viewer-files-')))
  repo = path.join(temp, 'dự án')
  activate({
    panels: { handle: (name, fn) => { handlers[name] = fn } },
    host: { call: async (method) => method === 'workspace.list'
      ? { workspaces: [{ id: 'w', name: 'r', path: repo, hostId: 'local' }], truncated: false } : { settings: {} } }
  })
})
beforeEach(async () => {
  await fs.rm(repo, { recursive: true, force: true })
  await fs.mkdir(at('a', 'con'), { recursive: true })
  await fs.mkdir(at('.git'))
  await fs.writeFile(at('.git', 'config'), 'x')
  await fs.writeFile(at('a', 'một.txt'), '1')
  await fs.writeFile(at('hai.txt'), '2')
  await fs.writeFile(path.join(temp, 'ngoài.txt'), 'ngoài')
})
after(() => fs.rm(temp, { recursive: true, force: true }))

test('tạo, đổi tên, chuyển; không bao giờ ghi đè', async () => {
  await ask('create', { dir: 'a', name: 'mới.txt' })
  await ask('create', { dir: '', name: 'thư mục', folder: true })
  await assert.rejects(ask('create', { dir: '', name: 'hai.txt' }), code('conflict'))
  await ask('move', { from: 'a/mới.txt', to: 'thư mục/mới.txt' })
  await ask('move', { from: 'a', to: 'thư mục/a' })
  assert.equal(await text('thư mục', 'a', 'một.txt'), '1')
  await ask('move', { from: 'hai.txt', to: 'HAI.txt' })
  assert.ok((await fs.readdir(repo)).includes('HAI.txt'))
  await assert.rejects(ask('move', { from: 'thư mục/a/một.txt', to: 'HAI.txt' }), code('conflict'))
  assert.equal(await text('HAI.txt'), '2')
  await assert.rejects(ask('move', { from: 'thư mục', to: 'thư mục/a/b' }), code('invalid_params'))
})

test('chặn đường dẫn ra ngoài, .git và tên không hợp lệ', async () => {
  const out = ['../ngoài.txt', '..\\ngoài.txt', path.join(temp, 'ngoài.txt'), '..', '.', '', null]
  for (const rel of out) {
    await assert.rejects(ask('move', { from: rel, to: 'lấy.txt' }), undefined, `from ${rel}`)
    await assert.rejects(ask('move', { from: 'hai.txt', to: rel }), undefined, `to ${rel}`)
    for (const name of ['trash', 'copy']) await assert.rejects(ask(name, { rel }), undefined, `${name} ${rel}`)
  }
  for (const rel of ['.git', '.git/config', '.GIT/config', 'a/../.git/config']) {
    await assert.rejects(ask('move', { from: rel, to: 'x' }), undefined, rel)
    await assert.rejects(ask('trash', { rel }), undefined, rel)
  }
  await assert.rejects(ask('create', { dir: '.git', name: 'x' }), code('not_permitted'))
  await assert.rejects(ask('paste', { dir: '.git' }), code('not_permitted'))
  await assert.rejects(ask('create', { dir: '..', name: 'x' }), code('not_permitted'))
  for (const name of ['', ' ', '..', 'a/b', 'a\\b', 'a:b', 'con', 'NUL.txt', 'a.', 'a ', '.git', 'GIT~1', 'a\0', null]) {
    await assert.rejects(ask('create', { dir: '', name }), code('invalid_params'), String(name))
  }
  assert.equal(await fs.readFile(path.join(temp, 'ngoài.txt'), 'utf8'), 'ngoài')
  assert.equal(await text('.git', 'config'), 'x')
})

test('không đi qua link ra ngoài, và chỉ chuyển chính cái link', async () => {
  const outside = path.join(temp, 'bên ngoài')
  await fs.mkdir(outside, { recursive: true })
  await fs.writeFile(path.join(outside, 'x.txt'), 'x')
  await fs.symlink(outside, at('link'), 'junction')
  await assert.rejects(ask('move', { from: 'link/x.txt', to: 'x.txt' }), code('not_permitted'))
  await assert.rejects(ask('create', { dir: 'link', name: 'y' }), code('not_permitted'))
  await ask('move', { from: 'link', to: 'a/link' })
  assert.deepEqual(await fs.readdir(outside), ['x.txt'])
})

test('chép file từ ngoài vào theo từng khúc', async () => {
  const data = Buffer.from('xin chào các bạn')
  const send = (offset, end, rest) => ask('upload', { dir: 'a', name: 'một.txt', id: 'i', offset, data: data.subarray(offset, end).toString('base64'), done: end >= data.length, ...rest })
  await send(0, 5)
  assert.deepEqual((await fs.readdir(at('a'))).sort(), ['con', 'một.txt'])
  await assert.rejects(send(9, 12), code('invalid_params'))
  await send(5, 10)
  assert.deepEqual(await send(10, data.length), { name: 'một (2).txt' })
  assert.equal(await text('a', 'một (2).txt'), data.toString())
  assert.equal(await text('a', 'một.txt'), '1')
  await assert.rejects(send(0, 99, { dir: '..' }), code('not_permitted'))
})

test('Thùng rác: xóa rồi khôi phục', windows, async () => {
  for (const rel of ['hai.txt', 'a']) {
    const { id } = await ask('trash', { rel })
    await gone(rel)
    await assert.rejects(ask('restore', { rel: 'khác', id }), code('not_permitted'))
    await ask('restore', { rel, id })
    await assert.rejects(ask('restore', { rel, id }), code('not_found'))
  }
  assert.equal(await text('a', 'một.txt'), '1')
  assert.equal(await text('hai.txt'), '2')
  for (const id of ['..\\x', 'ABCDEF.t/../x', 'abc', null]) await assert.rejects(ask('restore', { rel: 'x', id }), code('invalid_params'))

  const { id } = await ask('trash', { rel: 'hai.txt' })
  await fs.writeFile(at('hai.txt'), 'bản mới')
  await assert.rejects(ask('restore', { rel: 'hai.txt', id }), code('conflict'))
  assert.equal(await text('hai.txt'), 'bản mới')
  await fs.rm(at('hai.txt'))
  await ask('restore', { rel: 'hai.txt', id })
  assert.equal(await text('hai.txt'), '2')
})
