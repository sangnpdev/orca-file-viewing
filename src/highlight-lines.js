// Tách HTML đã tô màu thành dòng, đóng và mở lại <span> ở mỗi dòng.
export function splitHighlighted(html) {
  const open = []
  return html.split('\n').map((line) => {
    const prefix = open.join('')
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (tag === '</span>') open.pop()
      else open.push(tag)
    }
    return prefix + line + '</span>'.repeat(open.length)
  })
}
