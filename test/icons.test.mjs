import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'

globalThis.document = { baseURI: 'http://x/' }
globalThis.fetch = async () => { throw new Error('không có mạng') }
const { iconName } = await import('../src/icons.js')
const data = JSON.parse(fs.readFileSync(new URL('../dist/icons.json', import.meta.url), 'utf8'))

test('icon theo tên, đuôi ghép, thư mục, và mặc định', () => {
  assert.equal(iconName(data, 'src/Main.java'), 'java')
  assert.equal(iconName(data, 'a.spec.ts'), 'test-ts')
  assert.equal(iconName(data, 'x/DOCKERFILE'), 'docker')
  assert.equal(iconName(data, 'khong-ro.zzz'), 'file')
  assert.equal(iconName(data, 'constructor'), 'file')
  assert.equal(iconName(data, 'constructor', true), 'folder')
  assert.equal(iconName(data, 'a/src', true, true), 'folder-src-open')
})

test('mọi icon được nhắc tới đều có SVG', () => {
  const names = [...Object.values(data.files), ...Object.values(data.extensions),
    ...Object.values(data.folders).flatMap((n) => [n, `${n}-open`]), 'file', 'folder', 'folder-open']
  assert.deepEqual([...new Set(names)].filter((n) => !data.svg[n]), [])
})
