// POC server: presigned uploads, chunked all-intra 360p proxy builder (ffmpeg), Yjs relay. Talks to MinIO via the S3 SDK.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { WebSocketServer } from 'ws'
import { S3Client, CreateBucketCommand, PutBucketPolicyCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { Y, guard, maps } from '../src/poc/timeline.js'
import { attach } from '../src/poc/sync.js'

const PORT = 8787, BUCKET = 'media', S3_URL = process.env.S3_URL || 'http://localhost:9000'
const ENGINE_CLI = path.resolve('engine/target/release/engine-cli')
const WORK = path.resolve('.work'), SEG = 10, PROXY = 'proxy360/v1'
fs.mkdirSync(WORK, { recursive: true })

const s3 = new S3Client({
  region: 'us-east-1', endpoint: S3_URL, forcePathStyle: true,
  credentials: { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
})
const send = (cmd) => s3.send(cmd)

// --- shared doc, persisted to disk ---
const doc = new Y.Doc()
const DOC_FILE = path.join(WORK, 'doc.bin')
if (fs.existsSync(DOC_FILE)) Y.applyUpdate(doc, fs.readFileSync(DOC_FILE))
let t
doc.on('update', () => { clearTimeout(t); t = setTimeout(() => fs.writeFileSync(DOC_FILE, Y.encodeStateAsUpdate(doc)), 300) })
guard(doc) // validation pass runs server-side too, so agent/script edits are checked

// --- ffmpeg: host binary if present, else the container ---
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
const ffmpeg = (dir, args) => hasFfmpeg
  ? spawn('ffmpeg', args, { cwd: dir })
  : spawn('docker', ['run', '--rm', '-v', `${dir}:/w`, '-w', '/w', '-u', `${process.getuid()}`, 'jrottenberg/ffmpeg:6.1-alpine', ...args])

const jobs = new Map()
async function process_(hash, audioMode) { // audioMode: true = browser built it, 'none' = do not build, else build here
  const browserAudio = audioMode === true
  if (jobs.has(hash)) return
  jobs.set(hash, true)
  const dir = path.join(WORK, hash)
  fs.rmSync(dir, { recursive: true, force: true }) // a re-run must not publish stale segments from an earlier run
  fs.mkdirSync(dir, { recursive: true })
  const t0 = Date.now()
  const { assets } = maps(doc)
  const setAsset = (p) => assets.set(hash, { ...assets.get(hash), ...p })
  try {
    const obj = await send(new GetObjectCommand({ Bucket: BUCKET, Key: `originals/${hash}` }))
    await pipeline(obj.Body, fs.createWriteStream(path.join(dir, 'in')))
    setAsset({ status: 'processing', chunks: 0 })
    // Audio proxy: one continuous encode (no segment seams) in parallel with the video. Skipped when the browser already built it.
    const audioP = audioMode === 'none' ? Promise.resolve(setAsset({ audio: 'none' })) : browserAudio ? Promise.resolve(setAsset({ audio: 'ready' })) : (async () => {
      const a = ffmpeg(dir, ['-y', '-i', 'in', '-vn', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', 'audio.m4a'])
      a.stderr.resume()
      // a non-zero exit also covers files with no audio track
      if ((await new Promise((r) => a.on('close', r))) !== 0) return setAsset({ audio: 'none' })
      // shortcut: published as one file when the encode finishes (not in pieces as it goes); fine while audio encodes far faster than real time
      await send(new PutObjectCommand({ Bucket: BUCKET, Key: `${PROXY}/${hash}/audio.m4a`, Body: fs.readFileSync(path.join(dir, 'audio.m4a')), ContentType: 'audio/mp4' }))
      setAsset({ audio: 'ready' })
    })()
    // All-intra (-g 1): every frame decodes alone, so segments cut exactly every SEG seconds and seeks are fast.
    const p = ffmpeg(dir, ['-y', '-i', 'in', '-an', '-vf', 'scale=-2:360', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '1', '-crf', '28',
      '-f', 'segment', '-segment_time', String(SEG), '-reset_timestamps', '1', '-segment_format_options', 'movflags=+faststart', 'seg-%04d.mp4'])
    let log = ''; p.stderr.on('data', (d) => (log += d))
    const exited = new Promise((r) => p.on('close', r))
    let done = 0, bytes = 0, finished = false
    const publish = async (final) => {
      // a segment is complete once the next one exists (or ffmpeg has exited)
      const n = fs.readdirSync(dir).filter((f) => /^seg-\d+\.mp4$/.test(f)).length
      const ready = final ? n : n - 1
      for (; done < ready; done++) {
        const f = `seg-${String(done).padStart(4, '0')}.mp4`, body = fs.readFileSync(path.join(dir, f))
        await send(new PutObjectCommand({ Bucket: BUCKET, Key: `${PROXY}/${hash}/${f}`, Body: body, ContentType: 'video/mp4' }))
        bytes += body.length
        console.log(`[${hash.slice(0, 8)}] ${f} ${(body.length / 1024).toFixed(0)} KB = ${((body.length * 8) / SEG / 1e6).toFixed(2)} Mbps, t+${((Date.now() - t0) / 1000).toFixed(1)}s`)
        setAsset({ chunks: done + 1 })
      }
    }
    exited.then(() => (finished = true))
    while (!finished) { await publish(false); await new Promise((r) => setTimeout(r, 400)) }
    const code = await exited
    if (code !== 0) throw new Error(log.split('\n').slice(-5).join('\n'))
    await publish(true)
    const secs = (Date.now() - t0) / 1000
    const manifest = { hash, chunkSeconds: SEG, chunks: done, bytes, encodeSeconds: secs, avgMbps: (bytes * 8) / (done * SEG) / 1e6 }
    await send(new PutObjectCommand({ Bucket: BUCKET, Key: `${PROXY}/${hash}/manifest.json`, Body: JSON.stringify(manifest), ContentType: 'application/json' }))
    await audioP
    setAsset({ status: 'ready', chunks: done, manifest })
    console.log(`[${hash.slice(0, 8)}] ready`, manifest)
  } catch (e) {
    console.error('process failed', e.message)
    setAsset({ status: 'error', error: e.message.slice(0, 200) })
  } finally {
    jobs.delete(hash)
  }
}

// --- HTTP ---
const body = (req) => new Promise((r) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => r(s ? JSON.parse(s) : {})) })
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  const json = (o, c = 200) => res.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o))
  try {
    if (req.url === '/health') return json({ ok: true, ffmpeg: hasFfmpeg ? 'host' : 'docker' })
    if (req.method === 'POST' && req.url === '/presign') {
      const { hash, name } = await body(req)
      if (!/^[0-9a-f]{64}$/.test(hash || '')) return json({ error: 'bad hash' }, 400)
      maps(doc).assets.set(hash, { name: String(name || hash).slice(0, 120), status: 'uploading', chunks: 0 })
      const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: `originals/${hash}` }), { expiresIn: 600 })
      // the browser may upload its own audio proxy next to the video chunks
      const audioUrl = await getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: `${PROXY}/${hash}/audio.m4a`, ContentType: 'audio/mp4' }), { expiresIn: 600 })
      return json({ url, audioUrl })
    }
    if (req.method === 'POST' && req.url === '/process') {
      const { hash, audio } = await body(req)
      if (!/^[0-9a-f]{64}$/.test(hash || '')) return json({ error: 'bad hash' }, 400)
      process_(hash, audio) // runs in background; progress flows through the shared doc
      return json({ started: true })
    }
    if (req.method === 'POST' && req.url.startsWith('/render-frame')) {
      // cloud path of the same Rust engine (native wgpu); raw RGBA in, raw RGBA out
      const q = new URL(req.url, 'http://x').searchParams
      const [w, h] = [+q.get('w'), +q.get('h')]
      if (!(w > 0 && h > 0 && w * h <= 4096 * 4096)) return json({ error: 'bad size' }, 400)
      const chunks = []; for await (const c of req) chunks.push(c)
      const dir = fs.mkdtempSync(path.join(WORK, 'r-')), inp = path.join(dir, 'in.rgba'), outp = path.join(dir, 'out.rgba')
      fs.writeFileSync(inp, Buffer.concat(chunks))
      const r = spawnSync(ENGINE_CLI, [inp, w, h, ...['tx', 'ty', 'scale', 'opacity'].map((k) => +q.get(k)), outp].map(String))
      const ok = r.status === 0
      const data = ok ? fs.readFileSync(outp) : null
      fs.rmSync(dir, { recursive: true, force: true })
      return ok ? res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(data) : json({ error: String(r.stderr || r.error) }, 500)
    }
    json({ error: 'not found' }, 404)
  } catch (e) { json({ error: e.message }, 500) }
})
const wss = new WebSocketServer({ server, path: '/sync' })
wss.on('connection', (ws) => { const off = attach(ws, doc); ws.on('close', off) })

// bucket + anonymous read so the browser can fetch proxy chunks directly (localhost only)
try { await send(new CreateBucketCommand({ Bucket: BUCKET })) } catch (e) { if (!/Owned|Exists/.test(e.name + e.message)) throw e }
await send(new PutBucketPolicyCommand({ Bucket: BUCKET, Policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: '*', Action: ['s3:GetObject'], Resource: [`arn:aws:s3:::${BUCKET}/${PROXY}/*`] }] }) }))
server.listen(PORT, () => console.log(`server on :${PORT} (ffmpeg: ${hasFfmpeg ? 'host' : 'docker'}, s3: ${S3_URL})`))
