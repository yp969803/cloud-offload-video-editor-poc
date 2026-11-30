import { useEffect, useRef, useState } from 'react'

const API = 'http://localhost:8787'
const W = 640, H = 360
let wasm // loaded once: { render_frame, ms, bytes }

async function loadWasm() {
  if (wasm) return wasm
  const t0 = performance.now()
  const [mod, url] = await Promise.all([import('./engine-pkg/engine.js'), import('./engine-pkg/engine_bg.wasm?url').then((m) => m.default)])
  const bytes = (await (await fetch(url)).arrayBuffer()).byteLength
  await mod.default({ module_or_path: url })
  return (wasm = { render_frame: mod.render_frame, ms: performance.now() - t0, bytes })
}

const grab = (video) => {
  const c = document.createElement('canvas'); c.width = W; c.height = H
  const x = c.getContext('2d', { willReadFrequently: true })
  x.drawImage(video, 0, 0, W, H)
  return x.getImageData(0, 0, W, H).data // throws if the frame is cross-origin tainted
}
const draw = (canvas, rgba) => {
  canvas.width = W; canvas.height = H
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), W, H), 0, 0)
}
const cloud = async (rgba, p) => {
  const q = new URLSearchParams({ w: W, h: H, ...p })
  const r = await fetch(`${API}/render-frame?${q}`, { method: 'POST', body: rgba })
  if (!r.ok) throw new Error(`cloud render failed: ${await r.text()}`)
  return new Uint8Array(await r.arrayBuffer())
}

// Renders the current video frame through the Rust/wgpu engine: in the browser (WASM + WebGPU) when available, else in the cloud.
export default function EnginePanel({ videoRef, mode = 'auto' }) {
  const a = useRef(), b = useRef()
  const [p, setP] = useState({ tx: 0.2, ty: 0.1, scale: 0.6, opacity: 0.8 })
  const [out, setOut] = useState('')
  const [gpu, setGpu] = useState(null) // null = checking; true only if WebGPU gives a real adapter
  useEffect(() => { (navigator.gpu?.requestAdapter() ?? Promise.resolve(null)).then((a) => setGpu(!!a), () => setGpu(false)) }, [])
  const run = async (compare) => {
    try {
      const rgba = new Uint8Array(grab(videoRef.current)), lines = []
      let local
      const inBrowser = mode !== 'cloud' && gpu
      if (mode === 'browser' && !gpu) return setOut('browser-only mode: no WebGPU adapter on this device, nothing rendered')
      if (inBrowser) {
        const e = await loadWasm(), t0 = performance.now()
        local = await e.render_frame(rgba, W, H, p.tx, p.ty, p.scale, p.opacity)
        lines.push(`browser: WASM+WebGPU render ${(performance.now() - t0).toFixed(0)} ms; wasm ${(e.bytes / 1024).toFixed(0)} KB, load+init ${e.ms.toFixed(0)} ms`)
        draw(a.current, local)
      } else lines.push(mode === 'cloud' ? 'cloud-only mode: rendering in the cloud' : 'browser: no WebGPU adapter, rendering in the cloud instead')
      if (compare || !inBrowser) {
        const t0 = performance.now(), remote = await cloud(rgba, p)
        lines.push(`cloud: native render ${(performance.now() - t0).toFixed(0)} ms (incl. round trip)`)
        draw(inBrowser ? b.current : a.current, remote)
        if (local) {
          let max = 0, sum = 0
          for (let i = 0; i < local.length; i++) { const d = Math.abs(local[i] - remote[i]); if (d > max) max = d; sum += d }
          lines.push(`diff browser vs cloud: max ${max}/255, mean ${(sum / local.length).toFixed(4)}/255`)
        }
      }
      setOut(lines.join('\n'))
    } catch (e) { setOut(`error: ${e.message}`) }
  }
  const s = (k, min, max, step) => (
    <label style={{ fontSize: 12, display: 'block' }}>{k} {p[k]}
      <input type="range" min={min} max={max} step={step} value={p[k]} onChange={(e) => setP({ ...p, [k]: +e.target.value })} style={{ width: '100%' }} />
    </label>
  )
  return (
    <div style={{ marginTop: 12, borderTop: '1px solid #8884', paddingTop: 8 }}>
      <b>Rust engine</b> <small>WebGPU: {gpu === null ? 'checking' : gpu ? 'available' : 'no adapter (cloud fallback)'}</small>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8 }}>{s('tx', -1, 1, 0.05)}{s('ty', -1, 1, 0.05)}{s('scale', 0.1, 1.5, 0.05)}{s('opacity', 0, 1, 0.05)}</div>
      <button onClick={() => run(false)}>Render this frame</button> <button onClick={() => run(true)}>Compare with cloud</button>
      <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <canvas ref={a} style={{ width: '50%', background: '#111' }} /><canvas ref={b} style={{ width: '50%', background: '#111' }} />
      </div>
      <pre style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{out}</pre>
    </div>
  )
}
