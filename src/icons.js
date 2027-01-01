import { baseName } from './paths.js'

// dist/icons.json do build.mjs tạo từ material-icon-theme: { svg, files, extensions, folders }.
const loaded = fetch(new URL('dist/icons.json', document.baseURI)).then((r) => r.json()).catch((error) => {
  console.warn(error)
  return null
})
const urls = new Map()

// Tên icon cho file hoặc thư mục. "a.spec.ts" thử "spec.ts" trước rồi mới tới "ts".
export function iconName({ files, extensions, folders }, path, dir = false, open = false) {
  const name = baseName(path).toLowerCase()
  if (dir) return (Object.hasOwn(folders, name) ? folders[name] : 'folder') + (open ? '-open' : '')
  if (Object.hasOwn(files, name)) return files[name]
  for (let dot = name.indexOf('.'); dot >= 0; dot = name.indexOf('.', dot + 1)) {
    const extension = name.slice(dot + 1)
    if (Object.hasOwn(extensions, extension)) return extensions[extension]
  }
  return 'file'
}

// Chỉ để trang trí nên alt rỗng: tên file đã nằm ngay bên cạnh.
export function icon(path, dir, open) {
  const img = Object.assign(document.createElement('img'), { className: 'icon', alt: '' })
  setIcon(img, path, dir, open)
  return img
}

export async function setIcon(img, path, dir, open) {
  img.icon = [path, dir, open]
  const data = await loaded
  if (!data || img.icon[0] !== path || img.icon[2] !== open) return
  let name = iconName(data, path, dir, open)
  const light = `${name}_light`
  if (document.documentElement.classList.contains('light') && light in data.svg) name = light
  if (!urls.has(name)) urls.set(name, URL.createObjectURL(new Blob([data.svg[name] ?? data.svg.file], { type: 'image/svg+xml' })))
  img.src = urls.get(name)
}

export function refreshIcons() {
  for (const img of document.querySelectorAll('img.icon')) setIcon(img, ...img.icon)
}
