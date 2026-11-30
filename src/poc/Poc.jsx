import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { Y, maps, guard, addTrack, addClip, moveClip, setClip, setTrack, moveTrack, snapshot, restore, validate } from './timeline.js'
import { connect } from './sync.js'
import Player from './Player.jsx'
import Compositor from './Compositor.jsx'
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

const HEAD = 150 // px of the layer controls column

// Ruler + playhead + one row per layer (top row = top layer). Drag a clip sideways to move it, up/down to change layer.
function Timeline({ doc, selected, onSelect, t, onSeek }) {
  const { tracks, clips, assets } = maps(doc)
  const drag = useRef(null)
  const [ghost, setGhost] = useState(null)
  const last = useRef(null) // latest drag position; the release can arrive before React re-renders
  const rows = [...tracks.entries()].sort((a, b) => b[1].order - a[1].order)
  const W = Math.max(900, (Math.max(0, ...[...clips.values()].map((c) => c.start + c.dur)) + 10) * PX)
  const down = (e, id, c) => {
    onSelect(id)
    if (tracks.get(c.track)?.locked) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, x0: e.clientX, s0: c.start, track: c.track }
  }
  const move = (e) => {
    const d = drag.current; if (!d) return
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-tid]')?.dataset.tid
    const track = over && !tracks.get(over)?.locked ? over : d.track
    setGhost(last.current = { id: d.id, start: Math.max(0, d.s0 + (e.clientX - d.x0) / PX), track })
  }
  const up = () => {
    const g = last.current
    if (drag.current && g) moveClip(doc, drag.current.id, g.start, g.track)
    drag.current = last.current = null; setGhost(null)
  }
  const btn = { padding: '0 4px', fontSize: 11, lineHeight: '16px', cursor: 'pointer' }
  return (
    <div style={{ border: '1px solid #8884', borderRadius: 6, padding: 8, overflowX: 'auto' }}>
      {rows.length === 0 && <i>No tracks yet. Add one.</i>}
      <div style={{ position: 'relative', minWidth: HEAD + W }}>
        <div onClick={(e) => onSeek((e.clientX - e.currentTarget.getBoundingClientRect().left) / PX)}
          style={{ marginLeft: HEAD, height: 20, position: 'relative', cursor: 'pointer', borderBottom: '1px solid #8886', fontSize: 10 }}>
          {Array.from({ length: Math.floor(W / PX / 5) + 1 }, (_, k) => (
            <span key={k} style={{ position: 'absolute', left: k * 5 * PX, borderLeft: '1px solid #8886', paddingLeft: 2, height: 20 }}>{Math.floor((k * 5) / 60)}:{String((k * 5) % 60).padStart(2, '0')}</span>
          ))}
        </div>
        {rows.map(([tid, tr]) => (
          <div key={tid} data-tid={tid} style={{ display: 'flex', alignItems: 'center', height: 44, borderBottom: '1px solid #8882', background: tr.locked ? '#8881' : 'none' }}>
            <div style={{ width: HEAD, fontSize: 12 }}>
              <b>{tr.name}</b>{' '}
              <button style={btn} title={tr.hidden ? 'Show layer' : 'Hide layer'} onClick={() => setTrack(doc, tid, { hidden: !tr.hidden })}>{tr.hidden ? 'show' : 'hide'}</button>
              <button style={btn} title={tr.locked ? 'Unlock layer' : 'Lock layer'} onClick={() => setTrack(doc, tid, { locked: !tr.locked })}>{tr.locked ? 'unlock' : 'lock'}</button>
              <button style={btn} title="Move layer up" onClick={() => moveTrack(doc, tid, 1)}>▲</button>
              <button style={btn} title="Move layer down" onClick={() => moveTrack(doc, tid, -1)}>▼</button>
            </div>
            <div style={{ position: 'relative', flex: 1, height: 36, opacity: tr.hidden ? 0.35 : 1 }}>
              {[...clips.entries()].filter(([id, c]) => (ghost?.id === id ? ghost.track : c.track) === tid).map(([id, c]) => {
                const a = assets.get(c.hash), start = ghost?.id === id ? ghost.start : c.start
                const ready = a?.status === 'ready', playable = (a?.chunks || 0) > 0
                return (
                  <div key={id} onPointerDown={(e) => down(e, id, c)} onPointerMove={move} onPointerUp={up}
                    title={a ? `${a.name}: ${a.status} (${a.chunks} chunks)` : 'unknown asset'}
                    style={{ position: 'absolute', left: start * PX, width: Math.max(8, c.dur * PX), height: 36, boxSizing: 'border-box',
                      background: ready ? '#3b82f6' : playable ? '#f59e0b' : '#9ca3af', color: '#fff', fontSize: 12, padding: '2px 6px',
                      overflow: 'hidden', whiteSpace: 'nowrap', cursor: tr.locked ? 'not-allowed' : 'grab', touchAction: 'none',
                      outline: selected === id ? '2px solid #111' : 'none', borderRadius: 4 }}>
                    {a?.name || id}{!ready && ` · ${a?.status || '?'}`}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: HEAD + t * PX, width: 2, background: '#dc2626', pointerEvents: 'none' }} />
      </div>
    </div>
  )
}

export default function Poc() {
  const { doc, online } = useDoc()
  const { tracks, clips, assets, versions } = maps(doc)
  const [sel, setSel] = useState(null)
  const [mode, setMode] = useState('auto') // where work runs: 'auto' = browser when the device can, else cloud; 'browser' / 'cloud' force it
  const [t, setT] = useState(0) // playhead, seconds on the timeline
  const [seek, setSeek] = useState({ n: 0, s: 0 }) // request to jump the player: s = seconds into the selected clip
  const [msg, setMsg] = useState('')
  const errs = validate(doc)
  const clip = sel && clips.get(sel)
  const asset = clip && assets.get(clip.hash)

  // Clicking the ruler moves the playhead and selects the topmost visible layer's clip under it.
  const onSeek = (time) => {
    const at = Math.max(0, time), under = [...clips.entries()].filter(([, c]) => !tracks.get(c.track)?.hidden && at >= c.start && at < c.start + c.dur)
      .sort((x, y) => (tracks.get(y[1].track)?.order ?? 0) - (tracks.get(x[1].track)?.order ?? 0))[0]
    setT(at)
    if (!under) return setSel(null)
    setSel(under[0]); setSeek((q) => ({ n: q.n + 1, s: at - under[1].start + (under[1].in || 0) }))
  }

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
      const audioTask = mode === 'cloud' ? Promise.resolve(false) : encodeAudio(f).then(async (blob) => blob && (await fetch(audioUrl, { method: 'PUT', body: blob })).ok)
      const [put, browserAudio] = await Promise.all([fetch(url, { method: 'PUT', body: f }), audioTask.catch(() => false)])
      if (!put.ok) throw new Error(`upload failed ${put.status}`)
      // 'none': browser-only mode and this browser cannot encode audio, so the cloud must not step in
      const audio = browserAudio ? true : mode === 'browser' ? 'none' : false
      await fetch(`${API}/process`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hash, audio }) })
      setMsg(`uploaded; video proxies building in the cloud, audio ${browserAudio ? 'built in the browser' : audio === 'none' ? 'not built (browser could not, browser-only mode)' : 'built in the cloud'}`)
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
        <label style={{ fontSize: 13 }}>Run work in{' '}
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="auto">Auto (browser if it can, else cloud)</option><option value="browser">Browser only</option><option value="cloud">Cloud only</option>
          </select>
        </label>
        <button onClick={() => addTrack(doc, `V${tracks.size + 1}`)}>Add track</button>
        <button onClick={() => snapshot(doc, prompt('Version name', 'Client cut') || 'Version')}>Save version</button>
      </div>
      <Timeline doc={doc} selected={sel} onSelect={setSel} t={t} onSeek={onSeek} />
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16, marginTop: 12 }}>
        <div>
          <b>Composite preview</b>
          <Compositor clips={clips} tracks={tracks} assets={assets} t={t} setT={setT} base={`${S3}/proxy360/v1`} />
          {clip && (
            <div style={{ fontSize: 13, display: 'flex', gap: 12, margin: '6px 0 12px' }}>
              <label>opacity {Math.round((clip.opacity ?? 1) * 100)}% <input type="range" min="0" max="1" step="0.05" value={clip.opacity ?? 1} onChange={(e) => setClip(doc, sel, { opacity: +e.target.value })} /></label>
              <label>scale {Math.round((clip.scale ?? 1) * 100)}% <input type="range" min="0.1" max="1" step="0.05" value={clip.scale ?? 1} onChange={(e) => setClip(doc, sel, { scale: +e.target.value })} /></label>
            </div>
          )}
          <b>Single clip (engine)</b>
        <Player mode={mode} seek={seek} hash={clip?.hash} chunks={asset?.chunks || 0} ready={asset?.status === 'ready'} audio={asset?.audio === 'ready'} base={`${S3}/proxy360/v1`} />
        </div>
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
