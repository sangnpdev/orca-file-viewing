import JSZip from 'jszip'
import { grid } from './grid.js'

export async function show(stage, file) {
  const zip = await JSZip.loadAsync(file.bytes)
  const rows = Object.values(zip.files).map((entry, i) => ({
    n: i + 1,
    // _data không thuộc API công khai của jszip, nên kích thước có thể trống.
    cells: [entry.name, entry.dir ? '' : String(entry._data?.uncompressedSize ?? ''), entry.date.toISOString().slice(0, 16).replace('T', ' ')]
  }))
  grid(stage, { header: ['Tên', 'Kích thước (byte)', 'Ngày sửa'], rows, signal: file.signal })
}
