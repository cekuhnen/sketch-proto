//! Timing probe for the random-soup fuzz case: `cargo run --release --example soup -- <seed>`
use fillcore::arrangement::{build, Seg};
use fillcore::doc::polyline_segments;
use fillcore::rng::Rng;
use std::time::Instant;

fn main() {
    let seed: u64 = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    let mut rng = Rng::new(seed);
    let mut segs: Vec<Seg> = vec![];
    let n = 5 + rng.below(40);
    for s in 0..n {
        let k = 2 + rng.below(6);
        let pts: Vec<((f64, f64), f32)> =
            (0..k).map(|i| ((rng.range(0., 100.), rng.range(0., 100.)), i as f32 / (k - 1) as f32)).collect();
        segs.extend(polyline_segments(s as u32 + 1, &pts));
    }
    if std::env::args().nth(2).as_deref() == Some("lattice") {
        use fillcore::geom::P;
        for s in segs.iter_mut() {
            s.a = P::new((s.a.x / 640) * 640, (s.a.y / 640) * 640);
            s.b = P::new((s.b.x / 640) * 640, (s.b.y / 640) * 640);
        }
    }
    let t = Instant::now();
    let arr = build(segs);
    println!(
        "seed {seed}: {} strokes, passes {}, V {} E {} F {} C {} in {:?}",
        n,
        arr.stats.passes,
        arr.vertex_count(),
        arr.edge_count(),
        arr.face_count(),
        arr.count_components(),
        t.elapsed()
    );
    let t = Instant::now();
    for _ in 0..200 {
        let _ = arr.locate_f((rng.range(0., 100.), rng.range(0., 100.)));
    }
    println!("200 locates in {:?}", t.elapsed());
}
