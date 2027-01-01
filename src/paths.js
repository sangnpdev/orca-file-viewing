export const baseName = (rel) => rel.slice(rel.lastIndexOf('/') + 1)
export const dirName = (rel) => rel.slice(0, Math.max(0, rel.lastIndexOf('/')))

// Link tương đối trong file `from` -> đường dẫn trong root. null nếu ra ngoài root hoặc không phải link tương đối.
export function resolveLink(from, href) {
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || /^[\\/]{2}/.test(href)) return null
  let target = href.split(/[?#]/)[0]
  try { target = decodeURIComponent(target) } catch { /* tên file có dấu % */ }
  const parts = target.startsWith('/') ? [] : dirName(from).split('/').filter(Boolean)
  for (const part of target.split(/[\\/]/)) {
    if (part === '..') { if (parts.pop() === undefined) return null }
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/') || null
}
