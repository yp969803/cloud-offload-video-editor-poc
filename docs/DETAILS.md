> Full notes and every results table. The short version is in [../README.md](../README.md).

> All "cloud" results here come from docker ffmpeg and MinIO on the same computer, with no internet in the path. Network-dependent numbers are best cases.

# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Cardboard POC (local, $0 AWS)

Proves the doc's proxy pipeline and shared timeline. MinIO stands in for S3. Open `/#poc`; `/` is the original demo.

```bash
npm run minio     # MinIO on :9000 (console :9001, minioadmin/minioadmin)
npm run server    # presign, ffmpeg proxy builder (host ffmpeg, else docker jrottenberg/ffmpeg), Yjs relay on :8787
npm run dev       # then open http://localhost:5173/#poc in two tabs
npm run agent     # script "agent" moves a clip; appears live in open tabs
npm run test3     # 5 users x 2,000 clips concurrent-edit validity test
```

Proxy chunks: all-intra 360p, 10 s each, at `proxy360/v1/<sha256>/seg-NNNN.mp4`. Per-chunk size, Mbps and encode time are logged by the server.

Rust/wgpu engine (`engine/`): one crate, WASM+WebGPU in the browser and native `engine-cli` on the server (`/render-frame`). Build with `npm run engine` (needs rustup, `wasm32-unknown-unknown`, `wasm-bindgen-cli`; `engine/.cargo/config.toml` points at the USTC crates mirror because crates.io was unreachable here, delete it if you can reach crates.io). In the player, "Compare with cloud" renders the frame both ways and prints the pixel diff. No WebGPU adapter means it renders in the cloud instead.

Audio: the browser builds a 96 kbps audio proxy with WebCodecs (AAC, else Opus) while the original uploads, then PUTs it to `proxy360/v1/<hash>/audio.m4a`. If the browser cannot, the server builds it with ffmpeg. The player plays it beside the muted video chunks. Tested end to end (see the table).

Timeline and layers: a time ruler, a playhead (click the ruler to seek, it follows playback), and one row per layer, top row on top. Per layer: hide, lock, move up/down. Drag a clip sideways to move it, up/down to change layer. Seeking picks the topmost visible layer's clip under the playhead. The single-clip player below it still shows one clip's proxy.

Compositing: the Composite preview draws every visible clip under the playhead onto one canvas, bottom layer first, with per-clip opacity and scale (sliders for the selected clip, saved in the shared timeline). It has its own play button and clock. Audio plays from the top clip only (no mixing). `shortcut:` one hidden `<video>` per clip, so a short blank can show at 10 s chunk boundaries; no blend modes, effects or transitions. Canvas animation does not run in a hidden browser pane, so look at it with the pane open.

Run-location toggle (toolbar, `/#poc`): Auto (browser when the device can, else cloud), Browser only, Cloud only. It applies to the audio proxy build and the Rust engine frame render. Browser only never falls back (no audio proxy / no render if the browser can't); Cloud only never uses the browser. Video proxies always build in the cloud and playback/compositing always run in the browser, because there is no browser video-proxy builder yet.

Not built: browser-side video proxy building, audio mixing, compositing in the Rust engine / export, auth.
`shortcut:` whole-file hashing and single-PUT upload (fine under about 1 GB); chunk playback swaps `<video src>` (small gaps possible, move to MSE).

## Demo: two tabs editing the same project

![Two browser tabs editing the same project live](collab-two-tabs.gif)

19 s recording ([MP4](collab-two-tabs.mp4)): Tab A adds a layer, Tab B drags a clip up to it, Tab A hides a layer, Tab B locks one, and each edit shows up in the other tab. Recorded from a headless Chrome at about 5.7 frames per second, so it plays step by step. The cursor dot and caption bar are added by the recording page, not the app.

## What is tested

| Area | Test | Result |
|---|---|---|
| Proxy pipeline | 5:00 1280x720 video (68.2 MB) uploaded and built into 10 s all-intra 360p chunks (`node scripts/bench.mjs <video>`) | 30 chunks in 56.8 s (5.3x real time), first chunk after 2.2 s |
| Proxy size | Same run | 84.5 MB, average 2.25 Mbps (1.7 to 2.8 Mbps per chunk), about 1.0 GB per hour of footage |
| Playback | Chunk played from MinIO in Chrome | 640x360 plays while later chunks are still building |
| Storage and streaming cost | Derived from the measured bitrate at S3 and CloudFront list prices | about $0.023 per hour of footage per month stored, about $0.086 per hour watched |
| Shared timeline | Two overlapping clips written to the shared doc | Server validation moved the second clip to the end of the first |
| Concurrent edits | `npm run test3`: 5 users, 2,000 clips, 20 rounds of random edits | Every merge was repaired to a valid timeline and all peers converged |
| Rust engine, native | `engine-cli` renders a frame (scale, offset, opacity) on software Vulkan | Frame rendered as specified |
| Rust engine, cloud path | `POST /render-frame` | Output byte-identical to `engine-cli` |
| Rust engine, WASM | `npm run engine` | 308 KB wasm (68 KB gzipped) |
| Cloud fallback | Player in a browser without a WebGPU adapter | Frame rendered on the server in 128 ms including the round trip |
| Audio, cloud path | 25 s 1280x720 test video with AAC audio uploaded to the server, which built the audio proxy with ffmpeg | `audio.m4a` published (266 KB, AAC), 3 video chunks |
| Audio, no track | 5 s video with no audio track | No `audio.m4a`, video chunks still finished, job did not fail |
| Audio, browser path | Same file picked in `/#poc` in the in-app browser (no AAC encoder, so Opus) | Browser-built `audio.m4a` uploaded (308 KB, Opus, 25.0 s), loads and plays |
| Audio sync | Played the clip in the player: across the chunk 1 to 2 boundary and after a seek | Audio about 0.07 s behind video throughout |
| Timeline and layers | In the browser: click ruler to seek, hide a layer, drag a clip to another layer, drag onto a locked layer, move a layer down | Seek lands on the right chunk and offset, playhead follows playback, hidden layer is skipped, clip moved layers, locked layer refused the drag, order changed, timeline stayed valid |
| Compositing | Top layer (25 s test clip, 50% opacity, 50% scale) over a bottom-layer clip, in the in-app browser | Both layers drawn bottom to top (seen in a screenshot); changing opacity changed the pixels; hiding the top layer dropped to 1 layer; playback ran the playhead and audio in step across a chunk boundary. Not covered: sliders to 0% and re-show gave inconsistent samples because the pane throttles animation |
| Run-location toggle | In the in-app browser: upload in each mode; engine render in each mode (no WebGPU adapter here) | Cloud only: server built audio. Browser only and Auto: browser built audio. Engine: browser only rendered nothing and said why, cloud only rendered in the cloud (449 ms), auto fell back to the cloud (664 ms). Not tested: browser-only render on a device with WebGPU |

## Prototype tests (open `/#probes`)

Browser capability matrix (test 2), in-browser 360p all-intra proxy build speed (test 1, pick a video), cloud round trip (test 5, needs `npm run server`). Run on each machine/browser and copy the JSON. Not run yet.

## Test results by source quality

Six 5-minute clips (H.264, from `test-videos/clips`, not in git): Big Buck Bunny 180p, 360p, 720p, 1080p and 4K (3840x2160 30 fps, MP3 audio), and Tears of Steel 1920x800. One machine: 4 cores, 16 GB, Chrome 156 in the in-app browser, no WebGPU adapter. "Cloud" is local docker ffmpeg plus local MinIO, not AWS, so read the numbers as relative.

**Cloud proxy pipeline** (`node scripts/bench.mjs <clip>`, 360p all-intra, 10 s chunks, audio built in parallel):

| Clip | First chunk | Total build | Speed | Proxy bitrate | Audio ready |
|---|---|---|---|---|---|
| 180p | 4.5 s | 47 s | 6.3x real time | 1.09 Mbps | 47 s |
| 360p | 3.3 s | 55 s | 5.5x | 1.28 Mbps | 47 s |
| 720p | 5.7 s | 89 s | 3.4x | 1.26 Mbps | 67 s |
| 1080p | 10.8 s | 119 s | 2.5x | 1.26 Mbps | 62 s |
| 1920x800 | 7.8 s | 146 s | 2.1x | 1.49 Mbps | 55 s |
| 4K | 19.9 s | 436 s | 0.69x (slower than real time) | 1.48 Mbps | 46 s |

Hash of the whole file took 0.2 to 1.6 s and the local upload 0.7 to 3.8 s per clip (local MinIO, not a real connection). Audio finished before the video on every clip except 180p, where both ended together.

**Browser, WebCodecs** (360p all-intra proxy with audio, then audio alone; audio is Opus because this Chrome has no AAC encoder):

| Clip | Video proxy | Speed | Proxy bitrate | Peak JS heap | Audio only |
|---|---|---|---|---|---|
| 180p | 79 s | 3.8x real time | 4.5 Mbps | 221 MB | 7 s (41x) |
| 360p | 124 s | 2.4x | 5.7 Mbps | 260 MB | 11 s (26x) |
| 720p | 129 s | 2.3x | 5.8 Mbps | 296 MB | 8 s (37x) |
| 1080p | 257 s | 1.2x | 5.8 Mbps | 279 MB | 9 s (35x) |
| 1920x800 | 267 s | 1.1x | 5.2 Mbps | 251 MB | 18 s (16x) |
| 4K | **did not finish**: stopped by hand after more than 16 minutes (5-minute clip) | well under 1x | - | - | - |

Capability probe (3840x2160 decode, 640x360 encode): H.264, VP9 and AV1 yes, HEVC no, AAC encode no, Opus encode yes, MP3 decode yes.

What it shows:
- The browser keeps ahead of playback up to 1080p on this machine, only just (1.1 to 1.2x), and cannot build a 4K proxy in a usable time. 4K needs the cloud on a machine like this. The cloud was also slower than real time on 4K (0.69x) on 4 shared cores.
- Browser proxies came out at 4.5 to 5.8 Mbps although 2 Mbps was requested, 4 to 5 times the server's 1.1 to 1.5 Mbps. The doc's assumed 1.5 to 3 Mbps held for the cloud, not for the browser encoder.
- Audio is cheap in both places (16 to 41x real time in the browser).
- Not measured: seek latency, composite frame rate, other browsers and devices, WebGPU, real AWS.

## Seek latency and multi-layer playback

Same machine and clips as above. The 360p proxy chunks come from local MinIO, so there is no real network time. Proxy chunks look the same whatever the source quality, so differences between clips below are mostly noise, not a quality effect.

**Seek latency** (time from setting `currentTime` to the `seeked` event, 25 seeks each, in Chrome; the doc's target is under 100 ms):

| Clip | Inside a loaded chunk: median / p95 | Jump to a new 10 s chunk: median / p95 / max |
|---|---|---|
| 180p | 55 / 130 ms | 116 / 267 / 432 ms |
| 360p | 54 / 105 ms | 168 / 305 / 587 ms |
| 720p | 53 / 85 ms | 133 / 301 / 303 ms |
| 1080p | 36 / 70 ms | 113 / 175 / 191 ms |
| 1920x800 | 44 / 74 ms | 161 / 229 / 268 ms |
| 4K | 24 / 41 ms | 84 / 115 / 142 ms |

Seeking within a loaded chunk meets the 100 ms target at the median; a few p95 values go over it on the 180p and 360p runs (130 and 105 ms). Jumping to a different chunk misses it, 84 to 168 ms at the median and up to 587 ms worst case, because the next chunk has to load and be opened first. `shortcut:` chunks are swapped as separate files, not streamed with MSE.

**Several layers at once** (1, 2, 3, 4 and 6 proxy videos playing together for 8 s, plus the cost of drawing them into one canvas):

| Layers | Draw cost per composite frame | Dropped frames | Pace |
|---|---|---|---|
| 1 | 1.1 ms | 0 | real time, 23.4 fps |
| 2 | 6.0 ms | 0 | real time |
| 3 | 5.3 ms | 0 | real time |
| 4 | 8.2 ms | 0 | real time |
| 6 | 9.5 ms (about 106 fps ceiling) | 0 | real time (5 at 24 fps, the 4K clip's proxy at 29.5 fps) |

Six 360p layers decode in step at real time with no dropped frames, and drawing them costs under 10 ms a frame. Compositing the proxies is not the bottleneck on this machine.

**Not measured:** the on-screen frame rate of the composite preview. The in-app browser pane was throttled (about 0.5 to 4 animation frames per second even with nothing running), so the number would have measured the throttle, not the compositor. Run `/#poc` with six layers in a normal browser window to get it. Draw cost was also timed without display sync, so it is an upper bound.

