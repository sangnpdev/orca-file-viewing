import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareCells, guessDelimiter, parseCsv } from '../src/csv.js'
import { decode, isBinary } from '../src/decode.js'
import { applyMerges, columnIndex, columnName, dateFormat, formatDate, formatNumber, formatPercent, isPercent } from '../src/excel-values.js'
import { splitHighlighted } from '../src/highlight-lines.js'
import { resolveLink } from '../src/paths.js'

test('CSV: ngoặc kép, xuống dòng trong ô, CRLF, ô trống', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""\nz",\r\n\r\n1,2', ','), [['a', 'b'], ['x, "y"\nz', ''], [''], ['1', '2']])
  assert.deepEqual(parseCsv('a,', ','), [['a', '']])
  assert.deepEqual(parseCsv('a\n', ','), [['a']])
  assert.deepEqual(parseCsv('"chưa đóng', ','), [['chưa đóng']])
})

test('CSV: đoán dấu phân cách', () => {
  assert.equal(guessDelimiter('a;b\n1,5;2,5\n'), ';')
  assert.equal(guessDelimiter('a,b\n"x;y;z",2'), ',')
  assert.equal(guessDelimiter('a\tb\n1\t2'), '\t')
  assert.equal(guessDelimiter('một cột'), ',')
})

test('CSV: số xếp theo giá trị, ô trống ở cuối cả hai chiều', () => {
  const cells = ['10', '', 'b', '9', '007']
  assert.deepEqual(cells.toSorted((a, b) => compareCells(a, b)), ['007', '9', '10', 'b', ''])
  assert.deepEqual(cells.toSorted((a, b) => compareCells(a, b, -1)), ['b', '10', '9', '007', ''])
})

test('tô màu: span nhiều dòng được đóng và mở lại', () => {
  assert.deepEqual(splitHighlighted('<span class="c">a\nb</span>c'), ['<span class="c">a</span>', '<span class="c">b</span>c'])
})

test('giải mã text', () => {
  assert.equal(decode(new TextEncoder().encode('Tiếng Việt')).encoding, 'utf-8')
  const cut = new TextEncoder().encode('Việ').subarray(0, -1)
  assert.equal(decode(cut, { partial: true }).encoding, 'utf-8')
  assert.equal(decode(new Uint8Array([0x56, 0x69, 0xea])).encoding, 'windows-1258')
  const utf16 = new Uint8Array([0xff, 0xfe, 0x41, 0])
  assert.equal(decode(utf16).text, 'A')
  assert.equal(isBinary(utf16), false)
  assert.equal(isBinary(new Uint8Array([1, 0, 2])), true)
})

test('Excel: ngày, giờ, số, tên cột', () => {
  assert.equal(formatDate(45356, dateFormat('14')), '2024-03-05')
  assert.equal(formatDate(45356.5, dateFormat('22')), '2024-03-05 12:00:00')
  assert.equal(formatDate(1, dateFormat('14')), '1900-01-01')
  assert.equal(formatDate(0, dateFormat('14'), true), '1904-01-01')
  assert.equal(formatDate(1.5, dateFormat('46')), '36:00:00')
  assert.equal(formatDate(45356, dateFormat('164', 'dd/mm/yyyy;@')), '2024-03-05')
  assert.equal(dateFormat('164', '[Red]#,##0 "ngày"'), null)
  assert.equal(dateFormat('0'), null)
  assert.equal(formatNumber('0.30000000000000004'), '0.3')
  assert.equal(columnIndex('C5'), 2)
  assert.equal(columnIndex('AA1'), 26)
  for (const i of [0, 25, 26, 701, 702]) assert.equal(columnIndex(columnName(i)), i)
})

test('link tương đối không ra ngoài root', () => {
  assert.equal(resolveLink('docs/a.md', '../src/b%20c.js#L3'), 'src/b c.js')
  assert.equal(resolveLink('docs/a.md', '/x.md'), 'x.md')
  assert.equal(resolveLink('docs/a.md', '../../x'), null)
  assert.equal(resolveLink('a.md', '//host/x'), null)
  assert.equal(resolveLink('a.md', '\\\\host\\x'), null)
  assert.equal(resolveLink('a.md', 'file:///c:/x'), null)
})

test('Excel: phần trăm', () => {
  assert.ok(isPercent('9') && isPercent('10') && isPercent('164', '0.0%'))
  assert.ok(!isPercent('0') && !isPercent('164', '0.0" %"'))
  assert.equal(formatPercent(0.07), '7%')
  assert.deepEqual(['100%', '9%', '25.5%'].toSorted((a, b) => compareCells(a, b)), ['9%', '25.5%', '100%'])
})

test('Excel: gộp ô, bỏ qua dòng trống trong vùng gộp', () => {
  const rows = [1, 2, 4, 5].map((n) => ({ n, cells: [] }))
  applyMerges(rows, ['A1:B4', 'C2:XFD2', 'A3:A4', 'E9:F9'], 4)
  assert.deepEqual(rows[0].merged, [[2, 3], 0])
  assert.deepEqual(rows[1].merged, [0, 0, [2, 1], 1])
  assert.deepEqual(rows[2].merged, [0, 0])
  assert.equal(rows[3].merged, undefined)
})
