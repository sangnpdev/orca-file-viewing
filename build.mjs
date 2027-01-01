import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'

// Hai đoạn dự phòng này không bao giờ chạy, nhưng chứa eval nên CSP và `orca plugin check` cảnh báo.
const EVAL = [
  [/jszip\.min\.js$/, 'new Function(""+e)', 'function(){}'],
  [/pdfjs-dist[\\/]legacy[\\/]build[\\/]pdf\.mjs$/, "Function('return this')()", 'globalThis']
]
const removeEval = {
  name: 'remove-eval',
  setup({ onLoad }) {
    for (const [filter, from, to] of EVAL) {
      onLoad({ filter }, async ({ path }) => {
        const source = await readFile(path, 'utf8')
        if (!source.includes(from)) throw new Error(`Không còn thấy ${from} trong ${path}, hãy xem lại EVAL`)
        return { contents: source.replaceAll(from, to) }
      })
    }
  }
}

await rm('dist', { recursive: true, force: true })
await build({
  entryPoints: ['src/panel.js', 'src/editor.js', 'src/style.css'],
  outdir: 'dist',
  bundle: true,
  splitting: true, // thư viện nặng chỉ tải khi cần
  format: 'esm',
  target: 'es2022',
  minify: true,
  plugins: [removeEval]
})

const from = 'node_modules/pdfjs-dist'
await mkdir('vendor/pdf', { recursive: true })
await cp(`${from}/legacy/build/pdf.worker.min.mjs`, 'vendor/pdf/pdf.worker.min.mjs')
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(`${from}/${dir}`, `vendor/pdf/${dir}`, { recursive: true })
}

// Gom mọi icon vào một file, thay vì hơn 1.000 file SVG (Orca giới hạn 2.000 file mỗi plugin).
const theme = 'node_modules/material-icon-theme'
const { iconDefinitions, fileNames, fileExtensions, folderNames } = JSON.parse(await readFile(`${theme}/dist/material-icons.json`, 'utf8'))
const svg = {}
// Tên file SVG không phải lúc nào cũng trùng tên icon, nên lấy theo iconPath.
for (const [name, { iconPath }] of Object.entries(iconDefinitions)) {
  svg[name] = await readFile(`${theme}/dist/${iconPath}`, 'utf8')
}
await writeFile('dist/icons.json', JSON.stringify({ svg, files: fileNames, extensions: fileExtensions, folders: folderNames }))
await cp(`${theme}/LICENSE`, 'vendor/material-icon-theme-LICENSE.txt')
