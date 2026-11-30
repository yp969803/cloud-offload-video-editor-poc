import { useEffect, useRef, useState } from 'react'
import EnginePanel from './EnginePanel.jsx'

const SEG = 10 // keep equal to the server's chunk length
const seg = (base, hash, i) => `${base}/${hash}/seg-${String(i).padStart(4, '0')}.mp4`

// Plays the 360p proxy chunk by chunk. shortcut: swaps <video src> per chunk (no MSE), so a small gap between chunks is possible.
export default function Player({ hash, chunks, ready, audio, base }) {
  const v = useRef()
  const a = useRef()
  const [i, setI] = useState(0)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => { setI(0); setWaiting(false) }, [hash])
  // playback caught up with the encoder: continue as soon as the next chunk lands
  useEffect(() => { if (waiting && i + 1 < chunks) { setI(i + 1); setWaiting(false) } }, [chunks, waiting, i])
  if (!hash) return <div style={{ minHeight: 200, display: 'grid', placeItems: 'center', border: '1px dashed #8886' }}>Select a clip to play its proxy</div>
  if (!chunks) return <div style={{ minHeight: 200, display: 'grid', placeItems: 'center', border: '1px dashed #8886' }}>No chunk yet, still processing...</div>
  // The video chunks are muted; the separate audio proxy plays alongside and is re-synced to the video clock.
  // shortcut: autoplay may be blocked until the first click on play.
  const sync = (hard) => { const t = i * SEG + (v.current?.currentTime || 0); if (a.current && (hard || Math.abs(a.current.currentTime - t) > 0.3)) a.current.currentTime = t }
  const onEnd = () => (i + 1 < chunks ? setI(i + 1) : ready ? setI(0) : setWaiting(true))
  return (
    <div>
      <video ref={v} key={i} src={seg(base, hash, i)} crossOrigin="anonymous" autoPlay controls muted onEnded={onEnd}
        onPlay={() => { sync(true); a.current?.play().catch(() => {}) }} onPause={() => a.current?.pause()} onSeeked={() => sync(true)} onTimeUpdate={() => sync(false)} style={{ width: '100%', background: '#000' }} />
      {audio && <audio ref={a} src={`${base}/${hash}/audio.m4a`} crossOrigin="anonymous" preload="auto" />}
      <small>chunk {i + 1}/{chunks}{ready ? '' : ' (more still building)'}{waiting ? ' · waiting for next chunk' : ''}</small>
      <EnginePanel videoRef={v} />
    </div>
  )
}
