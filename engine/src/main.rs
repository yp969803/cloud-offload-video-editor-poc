// engine-cli in.rgba w h tx ty scale opacity out.rgba   (raw RGBA8 files)
fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() != 9 { eprintln!("usage: engine-cli in.rgba w h tx ty scale opacity out.rgba"); std::process::exit(2); }
    let (w, h): (u32, u32) = (a[2].parse().unwrap(), a[3].parse().unwrap());
    let f = |i: usize| a[i].parse::<f32>().unwrap();
    let input = std::fs::read(&a[1]).expect("read input");
    match pollster::block_on(engine::render(&input, w, h, f(4), f(5), f(6), f(7))) {
        Ok(o) => std::fs::write(&a[8], o).expect("write output"),
        Err(e) => { eprintln!("{e}"); std::process::exit(1); }
    }
}
