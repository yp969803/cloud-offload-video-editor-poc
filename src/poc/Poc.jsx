import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Y, maps, guard, addTrack, addClip, moveClip, snapshot, restore, validate } from './timeline.js'
import { connect } from './sync.js'
import Player from './Player.jsx'
import { encodeAudio } from './audio.js'

const API = 'http://localhost:8787', S3 = 'http://localhost:9000/media', PX = 12 // px per second

const sha256 = async (file) => {
  // shortcut: whole file in memory, fine for POC clips; stream/chunk the hash for multi-GB files
  const h = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const duration = (file) => new Promise((r) => {
  const v = document.createElement('video')
  v.onloadedmetadata = () => r(v.duration)
  v.onerror = () => r(10)
  v.src = URL.createObjectURL(file)
})

function useDoc() {
  const doc = useMemo(() => new Y.Doc(), [])
  const [, bump] = useReducer((n) => n + 1, 0)
  const [online, setOnline] = useState(false)
  useEffect(() => {
    const off = guard(doc)
    const stop = connect(doc, 'ws://localhost:8787/sync')
    doc.on('update', bump)
    const t = setInterval(() => setOnline(doc.store.clients.size > 0), 1000)
    return () => { clearInterval(t); doc.off('update', bump); off(); stop() }
  }, [doc])
  return { doc, online }
}

function Timeline({ doc, selected, onSelect }) {
  const { tracks, clips, assets } = maps(doc)
  const drag = useRef(null)
  const [ghost, setGhost] = useState(null)
  const rows = [...tracks.entries()].sort((a, b) => a[1].order - b[1].order)
  const down = (e, id, c) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, x0: e.clientX, s0: c.start }
    onSelect(id)
  }
  const move = (e) => drag.current && setGhost({ id: drag.current.id, start: Math.max(0, drag.current.s0 + (e.clientX - drag.current.x0) / PX) })
  const up = () => {
    if (drag.current && ghost) moveClip(doc, drag.current.id, ghost.start)
    drag.current = null; setGhost(null)
  }
  return (
    <div style={{ border: '1px solid #8884', borderRadius: 6, padding: 8, overflowX: 'auto' }}>
      {rows.length === 0 && <i>No tracks yet. Add one.</i>}
      {rows.map(([tid, t]) => (
        <div key={tid} style={{ display: 'flex', alignItems: 'center', height: 44, borderBottom: '1px solid #8882' }}>
          <b style={{ width: 40 }}>{t.name}</b>
          <div style={{ position: 'relative', flex: 1, height: 36, minWidth: 900 }}>
            {[...clips.entries()].filter(([, c]) => c.track === tid).map(([id, c]) => {
              const a = assets.get(c.hash), start = ghost?.id === id ? ghost.start : c.start
              const ready = a?.status === 'ready', playable = (a?.chunks || 0) > 0
              return (
                <div key={id} onPointerDown={(e) => down(e, id, c)} onPointerMove={move} onPointerUp={up}
                  title={a ? `${a.name}: ${a.status} (${a.chunks} chunks)` : 'unknown asset'}
                  style={{ position: 'absolute', left: start * PX, width: Math.max(8, c.dur * PX), height: 36, boxSizing: 'border-box',
                    background: ready ? '#3b82f6' : playable ? '#f59e0b' : '#9ca3af', color: '#fff', fontSize: 12, padding: '2px 6px',
                    overflow: 'hidden', whiteSpace: 'nowrap', cursor: 'grab', touchAction: 'none',
                    outline: selected === id ? '2px solid #111' : 'none', borderRadius: 4 }}>
                  {a?.name || id}{!ready && ` · ${a?.status || '?'}`}
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

export default function Poc() {
  const { doc, online } = useDoc()
  const { tracks, clips, assets, versions } = maps(doc)
  const [sel, setSel] = useState(null)
  const [msg, setMsg] = useState('')
  const errs = validate(doc)
  const clip = sel && clips.get(sel)
  const asset = clip && assets.get(clip.hash)

  const onFile = async (e) => {
    const f = e.target.files[0]; e.target.value = ''
    if (!f) return
    try {
      setMsg('hashing...')
      const [hash, dur] = await Promise.all([sha256(f), duration(f)])
      if (!tracks.size) addTrack(doc, 'V1')
      const tid = [...tracks.keys()][0]
      const end = Math.max(0, ...[...clips.values()].filter((c) => c.track === tid).map((c) => c.start + c.dur))
      const id = `c${Date.now().toString(36)}`
      addClip(doc, id, { track: tid, hash, start: end, dur, in: 0 }) // editable before upload finishes
      setMsg('uploading...')
      const { url, audioUrl } = await (await fetch(`${API}/presign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash, name: f.name }) })).json()
      // audio proxy is built in the browser while the original uploads; null means the cloud builds it instead
      const audioTask = encodeAudio(f).then(async (blob) => blob && (await fetch(audioUrl, { method: 'PUT', body: blob })).ok)
      const [put, browserAudio] = await Promise.all([fetch(url, { method: 'PUT', body: f }), audioTask.catch(() => false)])
      if (!put.ok) throw new Error(`upload failed ${put.status}`)
      await fetch(`${API}/process`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash, audio: !!browserAudio }) })
      setMsg(`uploaded; video proxies building in the cloud, audio ${browserAudio ? 'built in the browser' : 'built in the cloud'}`)
    } catch (err) { setMsg(`error: ${err.message}`) }
  }

  const vlist = [...versions.entries()].sort((a, b) => b[1].ts - a[1].ts)
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: 16, fontFamily: 'system-ui', textAlign: 'left' }}>
      <h2 style={{ margin: 0 }}>Cardboard POC</h2>
      <p style={{ margin: '4px 0 12px', fontSize: 13 }}>
        Sync: <b style={{ color: online ? '#16a34a' : '#dc2626' }}>{online ? 'connected' : 'offline'}</b> ·
        Timeline: <b style={{ color: errs.length ? '#dc2626' : '#16a34a' }}>{errs.length ? `${errs.length} problems` : 'valid'}</b> · {msg}
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <label><input type="file" accept="video/*" onChange={onFile} /></label>
        <button onClick={() => addTrack(doc, `V${tracks.size + 1}`)}>Add track</button>
        <button onClick={() => snapshot(doc, prompt('Version name', 'Client cut') || 'Version')}>Save version</button>
      </div>
      <Timeline doc={doc} selected={sel} onSelect={setSel} />
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16, marginTop: 12 }}>
        <Player hash={clip?.hash} chunks={asset?.chunks || 0} ready={asset?.status === 'ready'} audio={asset?.audio === 'ready'} base={`${S3}/proxy360/v1`} />
        <div>
          <b>Versions</b> <small>(timeline only, no media copied)</small>
          {vlist.length === 0 && <div style={{ fontSize: 13 }}><i>none yet</i></div>}
          {vlist.map(([id, v]) => (
            <div key={id} style={{ fontSize: 13, display: 'flex', justifyContent: 'space-between', gap: 6, padding: '2px 0' }}>
              <span>{v.name} <small>{new Date(v.ts).toLocaleTimeString()} · {Object.keys(v.clips).length} clips</small></span>
              <button onClick={() => restore(doc, id)}>Restore</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
