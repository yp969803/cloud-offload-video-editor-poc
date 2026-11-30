# Cardboard: a browser video editor that hands the hard parts to the cloud

I built this proof of concept to test one idea from my [technical proposal](https://docs.google.com/document/d/1gABF_J-1QpodDbayyz-Mwabwx54Nzg4ee0RkGn65ZCE/edit?usp=sharing): a professional video editor can run in any browser, on any machine, if the work the device can't handle gets sent to the cloud. This page covers what I built, what I measured, and what I'd do next.

![Two browser tabs editing the same project live](docs/collab-two-tabs.gif)

*Two tabs on the same project. Every edit in one shows up in the other. ([MP4](docs/collab-two-tabs.mp4), 19 s)*

## The short version

- **The browser can build editing proxies up to 1080p, but 4K has to go to the cloud.** On a 4-core machine the browser only just keeps ahead of playback at 1080p, and after 16 minutes it still hadn't finished a 5-minute 4K clip.
- **Live collaboration works.** Two tabs stay in sync, and in a stress test with 5 simulated users editing a 2,000-clip timeline, every merge ended up valid and every copy matched.
- **The browser's encoder made proxies 4 to 5 times bigger than ffmpeg's**, even though I asked it for 2 Mbps. If we lean on the browser, that changes the storage and bandwidth math.
- **Seeking inside a loaded chunk is fast (24 to 55 ms). Jumping to a new chunk isn't yet (84 to 168 ms).** Streaming is the next thing to fix.

One caveat up front: I didn't use a public cloud. "Cloud" here means ffmpeg and MinIO running in docker on my own machine, so none of these numbers include internet latency or real upload time.

## What I built

- **Upload and proxy pipeline.** Files are hashed, uploaded once with a presigned URL, and turned into 360p all-intra proxies in 10 s chunks. Each chunk goes live as soon as it's done, so editing starts within seconds.
- **Audio in two places.** The browser builds the audio proxy with WebCodecs (AAC, or Opus when the browser has no AAC encoder). If it can't, the server does it with ffmpeg. Audio plays in sync with the video chunks.
- **Shared timeline on Yjs.** Only the timeline syncs, a few KB. Media never does. A repair pass fixes merges that would leave clips overlapping, and it behaves the same on every peer, so they all end up identical.
- **Timeline with layers.** Ruler, playhead, hide, lock, reorder, and dragging clips between layers.
- **Composite preview.** Every visible layer is drawn into one canvas, with per-clip opacity and scale.
- **Versions.** A version saves only the timeline, not the media, and restores in one click.
- **One render engine for both sides.** A Rust/wgpu engine compiles to WASM for the browser and to a native binary for the server. With no WebGPU on the device, the frame renders on the server instead.
## How it fits together

```mermaid
flowchart LR
  B["Browser<br/>editor UI, WebCodecs, WASM engine"] -- "timeline edits (Yjs)" --> R["Sync relay"]
  R -- "live edits" --> O["Other tabs and the agent"]
  B -- "upload original" --> S[("Object storage<br/>originals and proxies")]
  S --> W["Workers<br/>ffmpeg, native engine"]
  W -- "10 s proxy chunks" --> S
  S -- "only the chunks being watched" --> B
  W -- "progress" --> R
```

## Results

Six 5-minute H.264 clips, 180p to 4K. One machine: 4 cores, 16 GB, Chrome 156, no WebGPU.

How fast each side builds the proxy, compared with real time (higher is better, above 1× means it keeps ahead of playback):

| Clip | "Cloud" (local docker ffmpeg) | Browser (Chrome 156, WebCodecs) |
|---|---|---|
| 180p | 6.3× | 3.8× |
| 360p | 5.5× | 2.4× |
| 720p | 3.4× | 2.3× |
| 1080p | 2.5× | 1.2× |
| 1920×800 | 2.1× | 1.1× |
| 4K | 0.69× | didn't finish in 16+ minutes |

| Test | Result |
|---|---|
| First playable chunk | 3 to 11 s up to 1080p, 20 s at 4K (local upload, so no real network time) |
| Proxy bitrate | ffmpeg 1.1 to 1.5 Mbps, browser 4.5 to 5.8 Mbps, with 2 Mbps requested |
| Audio | Browser encodes at 16 to 41× real time. On the server it was ready before the video on 5 of 6 clips. Stays in sync within about 0.1 s |
| Concurrent edits | 5 users, 2,000 clips, 20 rounds: always valid, always converged |
| Seeking (in the browser, Chrome 156) | 24 to 55 ms inside a loaded chunk, 84 to 168 ms to a new chunk (worst case 587 ms). New chunks came from local storage, so no network time is included |
| Six layers at once (in the browser, Chrome 156) | No dropped frames, 9.5 ms to draw each composite frame. This is draw time, not the on-screen frame rate |
| Render engine | 308 KB of WASM (68 KB gzipped). Server output is byte-identical to the native build |

## What I'd do next

1. Route 4K, and anything a device can't keep up with, to the cloud automatically, based on a quick speed check when a file is added.
2. Work out why the browser encoder overshoots the bitrate. If it can't be fixed, let the browser handle audio and leave video proxies to the cloud.
3. Stream chunks with Media Source Extensions instead of swapping files, to get chunk-to-chunk seeks under 100 ms.
4. Run the same tests on a real cloud and real devices: an old laptop, a Mac with Safari, Firefox. Measure upload and playback over a normal home connection.
5. Store each clip field separately, so two people changing different things on the same clip at the same moment don't overwrite each other. Right now one of the two edits can be lost.

## Limits

These numbers come from one machine, with no internet in the path and no public cloud, so treat them as relative. I didn't measure cost. I also couldn't check that browser and cloud renders match on a real GPU, because this machine has no WebGPU.

## Run it

```bash
npm install
npm run minio      # local S3 stand-in (docker)
npm run server     # uploads, ffmpeg proxy builder, sync relay on :8787
npm run dev        # open http://localhost:5173/#poc in two tabs
node scripts/bench.mjs path/to/video.mp4   # pipeline timings
npm run test3      # concurrent-edit test
```

Full tables, method and caveats are in [docs/DETAILS.md](docs/DETAILS.md).

---

Built by Yash Patel · [github.com/yp969803](https://github.com/yp969803)
