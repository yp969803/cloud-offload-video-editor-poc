import { useEffect, useRef, useState } from 'react'
import EnginePanel from './EnginePanel.jsx'

const seg = (base, hash, i) => `${base}/${hash}/seg-${String(i).padStart(4, '0')}.mp4`

// Plays the 360p proxy chunk by chunk. shortcut: swaps <video src> per chunk (no MSE), so a small gap between chunks is possible.
export default function Player({ hash, chunks, ready, base }) {
  const v = useRef()
  const [i, setI] = useState(0)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => { setI(0); setWaiting(false) }, [hash])
  // playback caught up with the encoder: continue as soon as the next chunk lands
  useEffect(() => { if (waiting && i + 1 < chunks) { setI(i + 1); setWaiting(false) } }, [chunks, waiting, i])
  if (!hash) return <div style={{ minHeight: 200, display: 'grid', placeItems: 'center', border: '1px dashed #8886' }}>Select a clip to play its proxy</div>
  if (!chunks) return <div style={{ minHeight: 200, display: 'grid', placeItems: 'center', border: '1px dashed #8886' }}>No chunk yet, still processing...</div>
  const onEnd = () => (i + 1 < chunks ? setI(i + 1) : ready ? setI(0) : setWaiting(true))
  return (
    <div>
      <video ref={v} key={i} src={seg(base, hash, i)} crossOrigin="anonymous" autoPlay controls muted onEnded={onEnd} style={{ width: '100%', background: '#000' }} />
      <small>chunk {i + 1}/{chunks}{ready ? '' : ' (more still building)'}{waiting ? ' · waiting for next chunk' : ''}</small>
      <EnginePanel videoRef={v} />
    </div>
  )
}
