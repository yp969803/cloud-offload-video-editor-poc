import { useEffect, useRef, useState } from 'react'

const SEG = 10, W = 640, H = 360 // SEG must equal the server's chunk length
const seg = (base, hash, i) => `${base}/${hash}/seg-${String(i).padStart(4, '0')}.mp4`

// Draws every visible clip under the playhead into one canvas, bottom layer first, with per-clip opacity and scale.
// Owns a clock while playing; the playhead `t` is pushed up with setT. Audio: only the top clip's audio plays (no mixing).
// shortcut: one hidden <video> per active clip, so a short blank can show when a clip moves to its next 10 s chunk (move to MSE or frame cache later).
export default function Compositor({ clips, tracks, assets, t, setT, base, fmt = (n) => n.toFixed(1) }) {
  const canvas = useRef(), audio = useRef()
  const [playing, setPlaying] = useState(false)
  const [n, setN] = useState(0) // layers drawn, for the label
  const live = useRef({}) // latest props for the animation loop
  const clock = useRef({ t: 0, last: 0 })
  const pool = useRef(new Map()) // clip id -> <video>
  live.current = { clips, tracks, assets, t, setT, playing }

  useEffect(() => {
    let raf, lastPush = 0
    const ctx = canvas.current.getContext('2d')
    const tick = (now) => {
      const { clips, tracks, assets, t, setT, playing } = live.current, c = clock.current
      if (!playing || Math.abs(t - c.t) > 0.5) c.t = t // a seek from the timeline wins over the running clock
      else c.t += (now - c.last) / 1000
      c.last = now
      const end = Math.max(0, ...[...clips.values()].map((x) => x.start + x.dur))
      if (playing && c.t >= end) { setPlaying(false); c.t = end }
      // active = visible clips under the playhead that have at least one chunk, bottom layer first
      const active = [...clips.entries()]
        .filter(([, x]) => !tracks.get(x.track)?.hidden && c.t >= x.start && c.t < x.start + x.dur && (assets.get(x.hash)?.chunks || 0) > 0)
        .sort((a, b) => (tracks.get(a[1].track)?.order ?? 0) - (tracks.get(b[1].track)?.order ?? 0))
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H)
      const ids = new Set(active.map(([id]) => id))
      for (const [id, v] of pool.current) if (!ids.has(id)) { v.pause(); v.removeAttribute('src'); v.load(); pool.current.delete(id) }
      for (const [id, x] of active) {
        const chunks = assets.get(x.hash).chunks, local = c.t - x.start + (x.in || 0)
        const idx = Math.min(Math.floor(local / SEG), chunks - 1), off = local - idx * SEG
        let v = pool.current.get(id)
        if (!v) { v = document.createElement('video'); v.muted = true; v.crossOrigin = 'anonymous'; v.playsInline = true; v.preload = 'auto'; pool.current.set(id, v) }
        if (v.dataset.idx !== String(idx)) {
          v.dataset.idx = idx; v.src = seg(base, x.hash, idx)
          v.onloadedmetadata = () => { v.currentTime = off; if (live.current.playing) v.play().catch(() => {}) }
        } else if (Math.abs(v.currentTime - off) > 0.3 && v.readyState >= 1) v.currentTime = off
        if (playing && v.paused && v.readyState >= 2) v.play().catch(() => {})
        if (!playing && !v.paused) v.pause()
        if (v.readyState >= 2) {
          const s = x.scale ?? 1
          ctx.globalAlpha = x.opacity ?? 1
          ctx.drawImage(v, (W - W * s) / 2, (H - H * s) / 2, W * s, H * s)
          ctx.globalAlpha = 1
        }
      }
      // audio of the top layer
      const top = active[active.length - 1], a = audio.current
      const ta = top && assets.get(top[1].hash)
      if (a) {
        if (ta?.audio === 'ready') {
          const url = `${base}/${top[1].hash}/audio.m4a`, want = c.t - top[1].start + (top[1].in || 0)
          if (a.dataset.url !== url) { a.dataset.url = url; a.src = url }
          if (a.readyState >= 1 && Math.abs(a.currentTime - want) > 0.3) a.currentTime = want
          if (playing && a.paused) a.play().catch(() => {})
        }
        if ((!playing || ta?.audio !== 'ready') && !a.paused) a.pause()
      }
      setN((p) => (p === active.length ? p : active.length))
      if (playing && now - lastPush > 100) { lastPush = now; setT(c.t) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); for (const v of pool.current.values()) v.pause(); pool.current.clear() }
  }, [base])

  return (
    <div>
      <canvas ref={canvas} width={W} height={H} className="screen" />
      <audio ref={audio} crossOrigin="anonymous" />
      <div className="transport">
        <button className="primary" style={{ minWidth: 72 }} onClick={() => setPlaying((p) => !p)}>{playing ? 'Pause' : 'Play'}</button>
        <span className="time">{fmt(t)}</span>
        <small>{n} layer{n === 1 ? '' : 's'} composited, bottom to top</small>
      </div>
    </div>
  )
}
