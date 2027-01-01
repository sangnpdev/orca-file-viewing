export const ENCODINGS = ['utf-8', 'windows-1258', 'windows-1252', 'utf-16le', 'utf-16be', 'shift_jis', 'gb18030']

function bom([a, b, c]) {
  if (a === 0xef && b === 0xbb && c === 0xbf) return 'utf-8'
  if (a === 0xff && b === 0xfe) return 'utf-16le'
  if (a === 0xfe && b === 0xff) return 'utf-16be'
}

export const isBinary = (bytes) => !bom(bytes) && bytes.subarray(0, 8000).includes(0)

// `partial`: bytes bị cắt giữa chừng, nên ký tự cuối dở dang không phải là lỗi.
export function decode(bytes, { encoding = bom(bytes), partial = false } = {}) {
  if (encoding) return { text: new TextDecoder(encoding).decode(bytes), encoding }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: partial }), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('windows-1258').decode(bytes), encoding: 'windows-1258' }
  }
}
