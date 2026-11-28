//! One engine, two targets: wasm (browser, WebGPU) and native (server, Vulkan/lavapipe).
//! Draws an RGBA frame as a textured quad with translate/scale/opacity over a dark background.
use wasm_bindgen::prelude::*;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Params {
    tx: f32,
    ty: f32,
    scale: f32,
    opacity: f32,
}

const SHADER: &str = r#"
struct P { tx: f32, ty: f32, scale: f32, opacity: f32 };
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var tex: texture_2d<f32>;
struct V { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  var q = array<vec2<f32>, 6>(vec2(-1.,-1.), vec2(1.,-1.), vec2(-1.,1.), vec2(-1.,1.), vec2(1.,-1.), vec2(1.,1.));
  let c = q[i];
  var o: V;
  o.pos = vec4(c * p.scale + vec2(p.tx, p.ty), 0., 1.);
  o.uv = vec2((c.x + 1.) * 0.5, 1. - (c.y + 1.) * 0.5);
  return o;
}
@fragment fn fs(v: V) -> @location(0) vec4<f32> {
  // texelFetch, not a sampler: nearest-neighbour keeps browser and server output identical on any GPU
  let d = vec2<f32>(textureDimensions(tex));
  let c = textureLoad(tex, vec2<i32>(clamp(v.uv * d, vec2(0.), d - vec2(1.))), 0);
  return vec4(c.rgb, c.a * p.opacity);
}
"#;

pub async fn render(rgba: &[u8], w: u32, h: u32, tx: f32, ty: f32, scale: f32, opacity: f32) -> Result<Vec<u8>, String> {
    if rgba.len() != (w * h * 4) as usize {
        return Err(format!("expected {} bytes, got {}", w * h * 4, rgba.len()));
    }
    let instance = wgpu::Instance::default();
    let adapter = instance.request_adapter(&wgpu::RequestAdapterOptions::default()).await.map_err(|e| format!("no adapter: {e}"))?;
    let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor::default()).await.map_err(|e| format!("no device: {e}"))?;

    let size = wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 };
    let fmt = wgpu::TextureFormat::Rgba8Unorm; // not sRGB: bytes in = bytes out, so frames are comparable
    let src = device.create_texture(&wgpu::TextureDescriptor {
        label: None, size, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
        format: fmt, usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST, view_formats: &[],
    });
    queue.write_texture(src.as_image_copy(), rgba, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4 * w), rows_per_image: Some(h) }, size);
    let dst = device.create_texture(&wgpu::TextureDescriptor {
        label: None, size, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2,
        format: fmt, usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC, view_formats: &[],
    });
    let params = Params { tx, ty, scale, opacity };
    let ubuf = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: 16, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
    queue.write_buffer(&ubuf, 0, bytemuck::bytes_of(&params));

    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(SHADER.into()) });
    let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: None, layout: None,
        vertex: wgpu::VertexState { module: &module, entry_point: Some("vs"), compilation_options: Default::default(), buffers: &[] },
        fragment: Some(wgpu::FragmentState {
            module: &module, entry_point: Some("fs"), compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState { format: fmt, blend: Some(wgpu::BlendState::ALPHA_BLENDING), write_mask: wgpu::ColorWrites::ALL })],
        }),
        primitive: wgpu::PrimitiveState::default(), depth_stencil: None, multisample: wgpu::MultisampleState::default(), multiview_mask: None, cache: None,
    });
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None, layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: ubuf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&src.create_view(&Default::default())) },
        ],
    });

    let padded = (4 * w + 255) / 256 * 256; // copy rows must be 256-byte aligned
    let out = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: (padded * h) as u64, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
    let mut enc = device.create_command_encoder(&Default::default());
    {
        let view = dst.create_view(&Default::default());
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: None,
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &view, depth_slice: None, resolve_target: None,
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color { r: 0.1, g: 0.1, b: 0.1, a: 1.0 }), store: wgpu::StoreOp::Store },
            })],
            depth_stencil_attachment: None, timestamp_writes: None, occlusion_query_set: None, multiview_mask: None,
        });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind, &[]);
        pass.draw(0..6, 0..1);
    }
    enc.copy_texture_to_buffer(dst.as_image_copy(), wgpu::TexelCopyBufferInfo { buffer: &out, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(padded), rows_per_image: Some(h) } }, size);
    queue.submit([enc.finish()]);

    let (tx_done, rx_done) = futures_channel::oneshot::channel();
    out.slice(..).map_async(wgpu::MapMode::Read, move |r| { let _ = tx_done.send(r); });
    #[cfg(not(target_arch = "wasm32"))]
    device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| format!("poll: {e}"))?;
    rx_done.await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    let data = out.slice(..).get_mapped_range().map_err(|e| e.to_string())?;
    let mut res = Vec::with_capacity((4 * w * h) as usize);
    for row in 0..h as usize { res.extend_from_slice(&data[row * padded as usize..row * padded as usize + 4 * w as usize]); }
    Ok(res)
}

#[wasm_bindgen]
pub async fn render_frame(rgba: Vec<u8>, w: u32, h: u32, tx: f32, ty: f32, scale: f32, opacity: f32) -> Result<Vec<u8>, JsValue> {
    render(&rgba, w, h, tx, ty, scale, opacity).await.map_err(|e| JsValue::from_str(&e))
}
