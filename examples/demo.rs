//! Visual walkthrough: `cargo run --release --example demo` → writes out/demo_*.svg
//!
//! 1. A hand-drawn loop with a small gap, cut by two wiggly strokes; three taps fill.
//! 2. One stroke is dragged down — fills stay in their regions and reshape.
//! 3. The whole drawing is moved far away — fills follow via their side hints.
//! 4. A stroke is deleted — two regions merge, the lower-z fill is shadowed.
//! 5. Undo — the shadowed fill comes back.

use fillcore::doc::{Document, FillState};
use fillcore::svg::render;
use std::f64::consts::PI;

fn report(step: &str, states: &[(u32, FillState)]) {
    let s: Vec<String> = states
        .iter()
        .map(|(id, st)| match st {
            FillState::Active { face } => format!("#{id}→face {face}"),
            FillState::Dormant => format!("#{id} dormant"),
            FillState::Shadowed { by } => format!("#{id} shadowed by #{by}"),
        })
        .collect();
    println!("{step:<34} {}", s.join(", "));
}

fn main() {
    std::fs::create_dir_all("out").unwrap();
    let mut doc = Document::new();
    doc.set_gap_tol(6.0);

    // A slightly wobbly loop, open by ~3.5 units at the right.
    let loop_pts: Vec<(f64, f64)> = (0..=40)
        .map(|k| {
            let a = 0.025 + (2.0 * PI - 0.05) * k as f64 / 40.0;
            let r = 70.0 + 4.0 * (3.0 * a).sin();
            (100.0 + r * a.cos(), 100.0 + r * a.sin())
        })
        .collect();
    doc.add_stroke(loop_pts, "#1d1d1f", 2.2);
    let h = doc.add_stroke(vec![(18., 92.), (70., 80.), (130., 104.), (185., 88.)], "#1d1d1f", 2.0);
    doc.add_stroke(vec![(96., 18.), (108., 80.), (92., 130.), (104., 184.)], "#1d1d1f", 2.0);

    let colors = [("#f5a524", (55., 60.)), ("#3fa9f5", (150., 145.)), ("#7bd389", (150., 60.)), ("#f76b8a", (55., 140.))];
    for (c, p) in colors {
        doc.add_fill(p, c).expect("tap should land in a closed region");
    }
    let st = doc.resolve();
    report("1 initial", &st);
    std::fs::write("out/demo_1_initial.svg", render(&doc, &st, "1 · initial: gap closed (pink dashes), 4 fills")).unwrap();

    doc.transform_strokes(&[h], |p| (p.0, p.1 + 30.0));
    let st = doc.resolve();
    report("2 drag horizontal stroke down", &st);
    std::fs::write("out/demo_2_drag.svg", render(&doc, &st, "2 · horizontal stroke dragged down 30")).unwrap();

    let all: Vec<u32> = doc.strokes().iter().map(|s| s.id).collect();
    doc.transform_strokes(&all, |p| (p.0 + 260.0, p.1 + 40.0));
    let st = doc.resolve();
    report("3 move whole drawing", &st);
    std::fs::write("out/demo_3_moved.svg", render(&doc, &st, "3 · whole drawing moved: fills followed")).unwrap();

    let saved = doc.remove_stroke(h).unwrap();
    let st = doc.resolve();
    report("4 delete horizontal stroke", &st);
    std::fs::write("out/demo_4_deleted.svg", render(&doc, &st, "4 · stroke deleted: regions merged")).unwrap();

    doc.insert_stroke(saved);
    let st = doc.resolve();
    report("5 undo", &st);
    std::fs::write("out/demo_5_undo.svg", render(&doc, &st, "5 · undo: shadowed fills return")).unwrap();
    println!("wrote out/demo_*.svg");
}
