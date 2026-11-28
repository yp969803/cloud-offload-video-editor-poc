Rust + wgpu engine. `src/lib.rs` is the single renderer (textured quad: translate, scale, opacity; nearest-neighbour, Rgba8Unorm so output bytes are comparable across GPUs).
Targets: `cdylib` via wasm-bindgen for the browser (`src/poc/engine-pkg/`), and the `engine-cli` binary for the server. Build both with `npm run engine` from the repo root.
