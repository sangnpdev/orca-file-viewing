import { blobUrl, h } from '../dom.js'

const TYPES = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', mp4: 'video/mp4', webm: 'video/webm' }

export async function show(stage, file) {
  const type = TYPES[file.name.toLowerCase().split('.').pop()]
  const player = h(type.startsWith('audio') ? 'audio' : 'video', {
    controls: true, src: blobUrl(file.bytes, type, file.signal)
  })
  file.signal.addEventListener('abort', () => player.pause(), { once: true })
  await new Promise((done, fail) => {
    player.onloadedmetadata = done
    player.onerror = () => fail(new Error('định dạng không phát được'))
  })
  stage.append(h('div', { className: 'scroll media' }, player))
}
