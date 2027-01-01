import { formatSize, h, note } from '../dom.js'

export async function show(stage, file) {
  const bytes = file.bytes.subarray(0, 4096)
  let out = ''
  for (let i = 0; i < bytes.length; i += 16) {
    const row = [...bytes.subarray(i, i + 16)]
    out += i.toString(16).padStart(8, '0') + '  ' +
      row.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(48) + ' ' +
      row.map((b) => b >= 32 && b < 127 ? String.fromCharCode(b) : '.').join('') + '\n'
  }
  stage.append(
    note(`File nhị phân, ${formatSize(file.size)}.` + (file.size > 4096 ? ' Chỉ hiện 4 KB đầu.' : '')),
    h('div', { className: 'scroll' }, h('pre', { className: 'hex' }, out)))
}
