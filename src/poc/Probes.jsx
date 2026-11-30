import { useState } from 'react'
import { Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, ALL_FORMATS, canEncodeAudio } from 'mediabunny'

const heap = () => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null) // Chrome only
const SERVER = 'http://localhost:8787'

// Test 1: speed and memory of the browser building a proxy
export async function convert(file, video, audio) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() })
  const conv = await Conversion.init({ input, output, video, audio })
  if (!conv.isValid) return { error: 'cannot convert: ' + JSON.stringify(conv.discardedTracks.map((t) => t.reason)) }
  const dur = await input.computeDuration(), t0 = performance.now()
  let peak = heap() ?? 0
  const iv = setInterval(() => { peak = Math.max(peak, heap() ?? 0) }, 250)
  try { await conv.execute() } finally { clearInterval(iv) }
  const s = (performance.now() - t0) / 1000, bytes = output.target.buffer.byteLength
  return { mediaSec: +dur.toFixed(1), encodeSec: +s.toFixed(1), xRealtime: +(dur / s).toFixed(2), MB: +(bytes / 1e6).toFixed(1), Mbps: +((bytes * 8) / dur / 1e6).toFixed(2), peakJsHeapMB: peak || null }
}

// Same codec choice as the real pipeline (src/poc/audio.js): AAC if the browser can encode it, else Opus.
export async function runBench(f) {
  const codec = (await canEncodeAudio('aac')) ? 'aac' : 'opus'
  return {
    audioCodec: codec,
    proxy: await convert(f, { width: 640, height: 360, fit: 'contain', codec: 'avc', bitrate: 2_000_000, keyFrameInterval: 0 }, { codec }),
    audioOnly: await convert(f, { discard: true }, { codec }),
  }
}

async function probe() {
  const codecs = { h264: 'avc1.640028', hevc: 'hvc1.1.6.L93.B0', vp9: 'vp09.00.10.08', av1: 'av01.0.04M.08', prores: 'apch' }
  const dec = {}, enc = {}
  for (const [n, c] of Object.entries(codecs)) {
    dec[n] = (await globalThis.VideoDecoder?.isConfigSupported({ codec: c, codedWidth: 1920, codedHeight: 1080 }).catch(() => null))?.supported ?? false
    enc[n] = (await globalThis.VideoEncoder?.isConfigSupported({ codec: c, width: 640, height: 360 }).catch(() => null))?.supported ?? false
  }
  const gpu = navigator.gpu && (await navigator.gpu.requestAdapter().catch(() => null))
  return { webCodecs: !!globalThis.VideoDecoder, webgpuAdapter: !!gpu, fileSystemAccess: !!window.showOpenFilePicker, decode1080p: dec, encode360p: enc }
}

// Test 5: round trip to the cloud engine, one 640x360 RGBA frame
async function latency() {
  const w = 640, h = 360, body = new Uint8Array(w * h * 4).fill(128), ms = []
  for (let i = 0; i < 10; i++) {
    const t = performance.now()
    const r = await fetch(`${SERVER}/render-frame?w=${w}&h=${h}&tx=0&ty=0&scale=1&opacity=1`, { method: 'POST', body }).catch(() => null)
    if (!r?.ok) return { error: 'server unreachable (npm run server)' }
    await r.arrayBuffer(); ms.push(Math.round(performance.now() - t))
  }
  ms.sort((a, b) => a - b)
  return { medianMs: ms[5], maxMs: ms[9], note: 'one frame, no video encode' }
}

export default function Probes() {
  const [res, setRes] = useState({ ua: navigator.userAgent, cores: navigator.hardwareConcurrency, deviceMemoryGB: navigator.deviceMemory ?? null })
  const run = (k, fn) => async () => {
    setRes((r) => ({ ...r, [k]: 'running...' }))
    const v = await fn().catch((e) => ({ error: String(e) }))
    setRes((r) => ({ ...r, [k]: v }))
  }
  const bench = (f) => async () => runBench(f)
  return (
    <div style={{ maxWidth: 760, margin: '2rem auto', padding: '0 1rem', textAlign: 'left' }}>
      <h2>Cardboard prototype tests</h2>
      <button onClick={run('test2_capabilities', probe)}>Test 2: browser capabilities</button>{' '}
      <button onClick={run('test5_cloudRoundTrip', latency)}>Test 5: cloud round trip</button>
      <p>Test 1: <input type="file" accept="video/*" onChange={(e) => e.target.files[0] && run('test1_proxyBuild', bench(e.target.files[0]))()} /></p>
      <pre>{JSON.stringify(res, null, 2)}</pre>
    </div>
  )
}
