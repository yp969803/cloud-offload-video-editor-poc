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
