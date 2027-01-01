import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { readChanges } from '../changes.mjs'

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'file-viewer-changes-'))
after(() => fs.rm(temp, { recursive: true, force: true }))

async function makeRepo(name, ...init) {
  const root = path.join(temp, name)
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { stdio: 'pipe' }).toString()
  const write = async (file, text) => {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), text)
  }
  await fs.mkdir(root)
  git('init', '-q', ...init)
  git('remote', 'add', 'origin', 'git@github.com:a/b.git')
  return { root, git, write }
}

// Kết quả của `git status`, cùng dạng với readChanges.
function expected(git) {
  const [modified, added, deleted] = [[], [], []]
  for (const line of git('status', '--porcelain', '--no-renames', '-z').split('\0').filter(Boolean)) {
    const [code, file] = [line.slice(0, 2), line.slice(3)]
    if (code === '??' || code[0] === 'A') added.push(file)
    else if (code.includes('D')) deleted.push(file)
    else modified.push(file)
  }
  return { modified: modified.sort(), added: added.sort(), deleted: deleted.sort(), exposed: [] }
}

for (const [name, ...init] of [['sha1'], ['sha256', '--object-format=sha256']]) {
  test(`khớp với git status: ${name}`, async () => {
    const { root, git, write } = await makeRepo(name, ...init)
    await write('chưa commit.txt', 'a')
    git('add', '.')
    assert.deepEqual(await readChanges(root), { modified: [], added: ['chưa commit.txt'], deleted: [], exposed: [] })

    await write('.gitignore', '*.log\nbuild/\n')
    for (let i = 0; i < 60; i++) await write(`nhiều/thư mục ${i % 7}/f${i}.txt`, `dòng ${i}\n`)
    for (const f of ['sửa.txt', 'đã add.txt', 'sâu/a/b.txt', 'xóa/x.txt', 'bỏ.txt', 'chạm.txt', 'cùng cỡ.txt']) await write(f, 'một\n')
    git('add', '.')
    git('commit', '-qm', '1')
    assert.deepEqual(await readChanges(root), { modified: [], added: [], deleted: [], exposed: [] })
    for (let i = 0; i < 5; i++) { await write(`nhiều/thư mục ${i}/f${i}.txt`, `khác ${i}\n`); git('commit', '-qam', `${i}`) }
    git('gc', '-q') // object chuyển sang pack, có delta

    await write('sửa.txt', 'hai hai\n')
    await write('cùng cỡ.txt', 'hai\n')
    await write('đã add.txt', 'ba ba\n')
    git('add', 'đã add.txt')
    await write('sâu/a/b.txt', 'khác nữa\n')
    await write('sâu/a/mới.txt', '')
    await write('mới/x/y.txt', '')
    await write('mới/z.log', '')
    await write('chỉ log/z.log', '')
    await write('build/out.js', '')
    await write('add mới.txt', '')
    git('add', 'add mới.txt')
    await fs.rm(path.join(root, 'xóa/x.txt'))
    git('rm', '-q', 'bỏ.txt')
    await fs.utimes(path.join(root, 'chạm.txt'), 1, 1)
    const want = expected(git)
    await fs.utimes(path.join(root, 'chạm.txt'), 2, 2) // git status vừa ghi lại index
    assert.deepEqual(await readChanges(root), want)
    assert.deepEqual(want.modified, ['cùng cỡ.txt', 'sâu/a/b.txt', 'sửa.txt', 'đã add.txt'].sort())
    assert.deepEqual(want.added, ['add mới.txt', 'mới/', 'sâu/a/mới.txt'].sort())
    assert.deepEqual(await readChanges(path.join(root, 'sâu')), { modified: ['a/b.txt'], added: ['a/mới.txt'], deleted: [], exposed: [] })
  })
}

test('chỉ khác kiểu xuống dòng thì không tính là đã sửa', async () => {
  const { root, git, write } = await makeRepo('crlf')
  await write('a.txt', 'a\nb\n')
  git('-c', 'core.autocrlf=false', 'add', '.')
  git('commit', '-qm', '1')
  await write('a.txt', 'a\r\nb\r\n')
  assert.deepEqual((await readChanges(root)).modified, [])
})

test('chỉ áp dụng cho repo có remote GitHub', async () => {
  const { root, git } = await makeRepo('remote')
  assert.ok(await readChanges(root))
  git('remote', 'set-url', 'origin', 'https://gitlab.com/a/b.git')
  assert.equal(await readChanges(root), null)
  git('remote', 'remove', 'origin')
  assert.equal(await readChanges(root), null)
  assert.equal(await readChanges(os.tmpdir()), null)
})

test('báo file .env chưa được ignore', async () => {
  const { root, git, write } = await makeRepo('env')
  for (const f of ['.env', '.env.example', 'api/.env.local', 'bỏ/.env', 'cũ/.env', 'mới/a.txt', 'mới/sâu/.env', 'mới/node_modules/x/.env']) await write(f, 'K=1')
  await write('.gitignore', 'bỏ/\ncũ/.env\n')
  git('add', '-f', 'cũ/.env', 'api')
  git('commit', '-qm', '1')
  assert.deepEqual((await readChanges(root)).exposed, ['.env', 'api/.env.local', 'cũ/.env', 'mới/sâu/.env'].sort())
  git('rm', '-q', '--cached', 'cũ/.env', 'api/.env.local')
  await write('.gitignore', 'bỏ/\n.env\n.env.*\n!.env.example\n')
  assert.deepEqual((await readChanges(root)).exposed, [])
})
