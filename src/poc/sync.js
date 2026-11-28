// Minimal Yjs sync over WebSocket (y-websocket protocol, sync messages only). Same code for browser, Node client and server.
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import * as sync from 'y-protocols/sync'

const SYNC = 0

// Wire one open WebSocket to a doc. Returns a detach function.
export function attach(ws, doc) {
  ws.binaryType = 'arraybuffer'
  const send = (enc) => ws.readyState === 1 && ws.send(encoding.toUint8Array(enc))
  const onUpdate = (update, origin) => {
    if (origin === ws) return
    const e = encoding.createEncoder()
    encoding.writeVarUint(e, SYNC)
    sync.writeUpdate(e, update)
    send(e)
  }
  doc.on('update', onUpdate)
  ws.addEventListener('message', (ev) => {
    const d = decoding.createDecoder(new Uint8Array(ev.data))
    if (decoding.readVarUint(d) !== SYNC) return
    const e = encoding.createEncoder()
    encoding.writeVarUint(e, SYNC)
    sync.readSyncMessage(d, e, doc, ws)
    if (encoding.length(e) > 1) send(e) // reply (step2) only when there is one
  })
  const hello = () => {
    const e = encoding.createEncoder()
    encoding.writeVarUint(e, SYNC)
    sync.writeSyncStep1(e, doc)
    send(e)
  }
  if (ws.readyState === 1) hello()
  else ws.addEventListener('open', hello)
  return () => doc.off('update', onUpdate)
}

// Client with auto-reconnect.
export function connect(doc, url, WS = WebSocket) {
  let ws, off, stopped = false
  const open = () => {
    ws = new WS(url)
    off = attach(ws, doc)
    ws.addEventListener('close', () => {
      off()
      if (!stopped) setTimeout(open, 1000)
    })
    ws.addEventListener('error', () => {})
  }
  open()
  return () => {
    stopped = true
    ws.close()
  }
}
