//! Benchmark: full build vs. incremental single-stroke edits on synthetic sketches.
//! `cargo run --release --example bench -- 1000 10000 30000`
//!
//! Strokes are short random-walk curves (loose line art / hatching) on a canvas whose
//! area grows with the stroke count, so density stays roughly constant.

use fillcore::doc::Document;
use fillcore::rng::Rng;
use std::time::{Duration, Instant};

fn walk(rng: &mut Rng, side: f64) -> Vec<(f64, f64)> {
    let (mut x, mut y) = (rng.range(0., side), rng.range(0., side));
    let mut dir = rng.range(0., std::f64::consts::TAU);
    let mut pts = vec![(x, y)];
    for _ in 0..5 {
        dir += rng.range(-0.6, 0.6);
        let step = rng.range(6., 14.);
        x += step * dir.cos();
        y += step * dir.sin();
        pts.push((x, y));
    }
    pts
}

fn pct(v: &mut [Duration], p: f64) -> Duration {
    v.sort();
    v[((v.len() - 1) as f64 * p).round() as usize]
}

fn main() {
    let sizes: Vec<usize> = std::env::args().skip(1).filter_map(|s| s.parse().ok()).collect();
    let sizes = if sizes.is_empty() { vec![1000, 10000, 30000] } else { sizes };
    println!(
        "{:>7} {:>8} {:>8} {:>7} {:>10} | {:>22} {:>22} {:>22} {:>22}",
        "strokes", "edges", "faces", "comps", "full build", "add stroke p50/p95", "move stroke p50/p95", "delete p50/p95", "tap+resolve 50 fills"
    );
    for n in sizes {
        let mut rng = Rng::new(42);
        let side = (n as f64).sqrt() * 30.0;
        let mut doc = Document::new();
        // Load: insert strokes without per-edit gap work, then one full build (like opening a file).
        doc.set_gap_tol(0.0);
        for _ in 0..n {
            let pts = walk(&mut rng, side);
            doc.add_stroke(pts, "#222", 1.0);
        }
        let t = Instant::now();
        doc.set_gap_tol(3.0); // full rebuild incl. gaps
        let t_full = t.elapsed();
        let arr = doc.arr();
        let (edges, faces, comps) = (arr.edge_count(), arr.face_count(), arr.outer_cycle_count());

        // 50 fills on random closed faces.
        let mut fills = 0;
        while fills < 50 {
            if doc.add_fill((rng.range(0., side), rng.range(0., side)), "#f90").is_ok() {
                fills += 1;
            }
        }

        let k = 200;
        let (mut adds, mut moves, mut dels) = (vec![], vec![], vec![]);
        let mut added = vec![];
        for _ in 0..k {
            let pts = walk(&mut rng, side);
            let t = Instant::now();
            added.push(doc.add_stroke(pts, "#222", 1.0));
            adds.push(t.elapsed());
        }
        let ids: Vec<u32> = doc.strokes().iter().map(|s| s.id).collect();
        for _ in 0..k {
            let id = ids[rng.below(ids.len())];
            let (dx, dy) = (rng.range(-8., 8.), rng.range(-8., 8.));
            let t = Instant::now();
            doc.transform_strokes(&[id], |p| (p.0 + dx, p.1 + dy));
            moves.push(t.elapsed());
        }
        for id in added {
            let t = Instant::now();
            doc.remove_stroke(id);
            dels.push(t.elapsed());
        }
        let t = Instant::now();
        let st = doc.resolve();
        let t_res = t.elapsed();
        std::hint::black_box(st);

        let f = |v: &mut Vec<Duration>| format!("{:.2?}/{:.2?}", pct(v, 0.5), pct(v, 0.95));
        println!(
            "{:>7} {:>8} {:>8} {:>7} {:>10.1?} | {:>22} {:>22} {:>22} {:>22.2?}",
            n,
            edges,
            faces,
            comps,
            t_full,
            f(&mut adds),
            f(&mut moves),
            f(&mut dels),
            t_res
        );
    }
}
