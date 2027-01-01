const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export async function request(name, input, options) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await orca.plugin.request(name, input, options)
    } catch (error) {
      if (error.code !== 'rate_limited' || attempt >= 5) throw error
      await sleep(error.retryAfterMs ?? 1000)
    }
  }
}

export const MAX_BYTES = 64 * 1024 * 1024

// `limit`: chỉ đọc phần đầu. Không có `limit` thì đọc cả file, quá MAX_BYTES là lỗi.
export async function readFile(root, rel, { limit, signal, onProgress } = {}) {
  const parts = []
  let offset = 0
  let first = null
  for (;;) {
    const part = await request('read', { root, rel, offset }, { signal })
    signal?.throwIfAborted()
    first ??= part
    if (!limit && part.size > MAX_BYTES) throw new Error('File quá lớn để xem ở đây (tối đa 64 MB)')
    if (part.mtime !== first.mtime || part.size !== first.size) {
      throw new Error('File vừa thay đổi, hãy tải lại')
    }
    if (part.bytes) {
      parts.push(Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0)))
      offset += part.bytes
    }
    const end = Math.min(part.size, limit ?? Infinity)
    onProgress?.(offset, end)
    if (!part.bytes || offset >= end) break
  }
  const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
  return { bytes: limit ? bytes.subarray(0, limit) : bytes, size: first.size, mtime: first.mtime }
}
