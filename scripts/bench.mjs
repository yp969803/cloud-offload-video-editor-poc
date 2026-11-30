// Runs a video through the POC pipeline (hash, presign, upload, proxy build) and prints timings and sizes.
// usage: node scripts/bench.mjs path/to/video.mp4
import fs from 'node:fs'
import crypto from 'node:crypto'
import WebSocket from 'ws'
import { Y, maps } from '../src/poc/timeline.js'
import { connect } from '../src/poc/sync.js'

const API = 'http://localhost:8787', S3 = 'http://localhost:9000/media/proxy360/v1'
const file = process.argv[2]
const size = fs.statSync(file).size
const sec = (t0) => ((performance.now() - t0) / 1000)
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json())

let t = performance.now()
const hash = await new Promise((res, rej) => {
  const h = crypto.createHash('sha256')
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej)
})
const hashS = sec(t)

const doc = new Y.Doc()
const stop = connect(doc, 'ws://localhost:8787/sync', WebSocket)
await new Promise((r) => setTimeout(r, 800))
const { assets } = maps(doc)
const events = [] // [seconds since process start, chunks, status]
let t0 = null, audioS = null // audioS: seconds after process start when the audio proxy became ready
assets.observe(() => {
  const a = assets.get(hash)
  if (a?.audio === 'ready' && t0 && audioS === null) audioS = sec(t0)
  if (a && t0 && (!events.length || events.at(-1)[1] !== a.chunks || events.at(-1)[2] !== a.status)) events.push([sec(t0), a.chunks, a.status])
})

t = performance.now()
const { url } = await post('/presign', { hash, name: file.split('/').pop() })
const put = await fetch(url, { method: 'PUT', body: fs.readFileSync(file) })
if (!put.ok) throw new Error(`upload ${put.status}`)
const uploadS = sec(t)

t0 = performance.now()
await post('/process', { hash })
const deadline = Date.now() + 15 * 60_000
while (Date.now() < deadline) {
  const a = assets.get(hash)
  if (a?.status === 'ready' || a?.status === 'error') break
  await new Promise((r) => setTimeout(r, 300))
}
const a = assets.get(hash)
const totalS = sec(t0)
if (a?.status !== 'ready') { console.log('FAILED', a); process.exit(1) }

const audioBytes = a.audio === 'ready' ? +(await fetch(`${S3}/${hash}/audio.m4a`, { method: 'HEAD' })).headers.get('content-length') : 0
const m = a.manifest, sizes = []
for (let i = 0; i < m.chunks; i++) sizes.push(+(await fetch(`${S3}/${hash}/seg-${String(i).padStart(4, '0')}.mp4`, { method: 'HEAD' })).headers.get('content-length'))
stop()
const firstChunkS = events.find((e) => e[1] >= 1)?.[0]
console.log(JSON.stringify({ file, originalMB: +(size / 1e6).toFixed(1), hashS: +hashS.toFixed(2), uploadS: +uploadS.toFixed(2), firstChunkS, totalBuildS: +totalS.toFixed(1),
  audio: a.audio, audioReadyS: audioS && +audioS.toFixed(1), audioKB: audioBytes / 1000 | 0,
  chunks: m.chunks, proxyMB: +(m.bytes / 1e6).toFixed(1), avgMbps: +m.avgMbps.toFixed(2),
  chunkKB: { min: Math.min(...sizes) / 1000 | 0, max: Math.max(...sizes) / 1000 | 0, last: sizes.at(-1) / 1000 | 0 },
  chunkTimeline: events.filter((e) => e[1] % 5 === 0 || e[2] !== 'processing').map((e) => `${e[0].toFixed(1)}s:${e[1]}`).join(' ') }, null, 2))
process.exit(0)
