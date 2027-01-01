import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { gitStamp, readIgnores } from '../git.mjs'

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'file-viewer-git-'))
after(() => fs.rm(temp, { recursive: true, force: true }))

async function makeRepo(name, files, ...init) {
  const root = path.join(temp, name)
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' }).toString()
  await fs.mkdir(root)
  git('init', '-q', ...init)
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), text)
  }
  return { root, git }
}

async function rulesIn(root, dir = '') {
  const ignores = await readIgnores(path.join(root, dir))
  const entries = await fs.readdir(path.join(root, dir), { withFileTypes: true })
  return Object.fromEntries(entries.filter((e) => e.name !== '.git')
    .map((e) => [e.name, ignores.of({ name: e.name, dir: e.isDirectory() })]))
}

test('khớp với git check-ignore', async () => {
  const files = { '.gitignore': '# chú thích\n*.log\n!giữ.log\n/gốc\nbuild/\ndocs/**/*.pdf\na/*/c\n[Tt]emp?\ntệp\\ \n\\#x\n\r\nđuôi   \n' }
  for (const f of ['a.log', 'giữ.log', 'gốc', 'x/gốc', 'build/giữ.log', 'x/build', 'docs/a.pdf', 'docs/b/c/a.pdf', 'a/b/c', 'a/b/d/c', 'Temp1', 'temp', 'tệp ', '#x', 'đuôi', 'x/a.log', 'x/y/z.txt']) {
    if (!f.endsWith(' ')) files[f] = '' // Windows bỏ dấu cách cuối tên file
  }
  files['x/.gitignore'] = '!a.log\n/y/\n'
  files['build/.gitignore'] = '!*\n'
  const { root, git } = await makeRepo('so sánh', files)
  const all = execFileSync('git', ['-C', root, 'ls-files', '-o', '-z']).toString().split('\0').filter(Boolean)
  let out = ''
  try {
    out = execFileSync('git', ['-C', root, 'check-ignore', '-z', '--stdin'], { input: all.join('\0') }).toString()
  } catch (error) { if (error.status !== 1) throw error }
  const expected = new Set(out.split('\0'))
  assert.ok(expected.size > 5)
  for (const file of all) {
    const dir = path.posix.dirname(file)
    const { rule } = (await rulesIn(root, dir === '.' ? '' : dir))[path.posix.basename(file)]
    assert.equal(Boolean(rule), expected.has(file), file)
  }
  assert.equal((await rulesIn(root))['a.log'].rule, '.gitignore:2  *.log')
  assert.equal((await readIgnores(path.join(root, 'build'))).inherited, true)
  git('status')
})

for (const [name, ...setup] of [['index v2'], ['index v4', 'v4'], ['sha256', 'sha256']]) {
  test(`file khớp .gitignore nhưng vẫn được theo dõi: ${name}`, async () => {
    const { root, git } = await makeRepo(name, { '.gitignore': '*.env\nlogs/\n', 'a.env': '', 'b.env': '', 'logs/cũ.txt': '', 'logs/mới.txt': '', 'src/dài/tên.js': '' },
      ...(setup[0] === 'sha256' ? ['--object-format=sha256'] : []))
    const before = await gitStamp(root)
    git('add', '-f', 'a.env', 'logs/cũ.txt', 'src')
    if (setup[0] === 'v4') git('update-index', '--index-version', '4')
    assert.notEqual(await gitStamp(root), before)
    const rules = await rulesIn(root)
    assert.equal(rules['a.env'].tracked, true)
    assert.equal(rules['b.env'].tracked, false)
    assert.equal(rules.logs.tracked, true)
    assert.deepEqual(rules.src, { rule: null, tracked: true })
    const logs = await rulesIn(root, 'logs')
    assert.equal(logs['cũ.txt'].tracked, true)
    assert.deepEqual(logs['mới.txt'], { rule: '.gitignore:2  logs/', tracked: false })
  })
}

test('mẫu độc hại không làm treo', async () => {
  const { root } = await makeRepo('treo', { '.gitignore': '*a'.repeat(60) + 'b\n', ['a'.repeat(120)]: '' })
  const start = Date.now()
  await rulesIn(root)
  assert.ok(Date.now() - start < 2000)
})

test('không có thông tin khi ở ngoài repo hoặc bên trong .git', async () => {
  assert.equal(await readIgnores(os.tmpdir()), null)
  const { root } = await makeRepo('trong git', { '.gitignore': 'hooks/\n' })
  assert.equal(await readIgnores(path.join(root, '.git')), null)
})
