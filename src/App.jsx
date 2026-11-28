import { useRef, useState } from 'react'
import './App.css'

export default function App() {
  const video = useRef()
  const [src, setSrc] = useState()
  const [dur, setDur] = useState(0)
  const [range, setRange] = useState([0, 0])
  const [time, setTime] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [start, end] = range

  const onFile = (e) => {
    const f = e.target.files[0]
    if (f) setSrc(URL.createObjectURL(f))
  }

  const onMeta = () => {
    const d = video.current.duration
    setDur(d)
    setRange([0, d])
  }

  // Keep playback inside the trimmed range.
  const onTime = () => {
    const v = video.current
    if (v.currentTime >= end) v.pause()
    setTime(v.currentTime)
  }

  const play = () => {
    const v = video.current
    if (v.currentTime < start || v.currentTime >= end) v.currentTime = start
    v.play()
  }

  const seek = (t) => {
    video.current.currentTime = t
    setTime(t)
  }

  // shortcut: real-time re-record via MediaRecorder (webm, Chromium/Firefox), export takes as long as the clip; upgrade to ffmpeg.wasm for fast/mp4.
  const exportClip = async () => {
    const v = video.current
    const stream = (v.captureStream || v.mozCaptureStream).call(v)
    const rec = new MediaRecorder(stream)
    const chunks = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    rec.onstop = () => {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }))
      a.download = 'clip.webm'
      a.click()
      setExporting(false)
    }
    v.pause()
    v.currentTime = start
    await new Promise((r) => (v.onseeked = r))
    v.onseeked = null
    setExporting(true)
    rec.start()
    v.onpause = () => {
      v.onpause = null
      rec.stop()
    }
    v.play()
  }

  return (
    <main>
      <h1>Video Editor</h1>
      <input type="file" accept="video/*" onChange={onFile} disabled={exporting} />
      {src && (
        <>
          <video
            ref={video}
            src={src}
            controls={!exporting}
            onLoadedMetadata={onMeta}
            onTimeUpdate={onTime}
          />
          <div className="timeline">
            <label>
              Start {start.toFixed(1)}s
              <input type="range" min={0} max={dur} step={0.1} value={start}
                onChange={(e) => { const s = Math.min(+e.target.value, end - 0.1); setRange([s, end]); seek(s) }} />
            </label>
            <label>
              End {end.toFixed(1)}s
              <input type="range" min={0} max={dur} step={0.1} value={end}
                onChange={(e) => { const n = Math.max(+e.target.value, start + 0.1); setRange([start, n]); seek(n) }} />
            </label>
            <small>Playhead {time.toFixed(1)}s · clip length {(end - start).toFixed(1)}s</small>
          </div>
          <div className="actions">
            <button onClick={play} disabled={exporting}>Play clip</button>
            <button onClick={exportClip} disabled={exporting}>
              {exporting ? 'Exporting…' : 'Export trimmed clip'}
            </button>
          </div>
        </>
      )}
    </main>
  )
}
