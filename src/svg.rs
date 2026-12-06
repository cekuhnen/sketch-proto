//! Debug renderer: fills under ink, gap edges dashed, open ends as red dots, seeds as crosses.

use crate::doc::{Document, FillState};
use std::fmt::Write;

pub fn render(doc: &Document, states: &[(u32, FillState)], title: &str) -> String {
    let arr = doc.arr();
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for s in doc.strokes() {
        for &(x, y) in &s.pts {
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x);
            y1 = y1.max(y);
        }
    }
    if !x0.is_finite() {
        (x0, y0, x1, y1) = (0.0, 0.0, 100.0, 100.0);
    }
    let pad = 20.0;
    let mut o = String::new();
    let _ = writeln!(
        o,
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="{} {} {} {}" width="{}" height="{}" font-family="sans-serif">"#,
        x0 - pad,
        y0 - pad - 14.0,
        x1 - x0 + 2.0 * pad,
        y1 - y0 + 2.0 * pad + 14.0,
        ((x1 - x0 + 2.0 * pad) * 2.0) as i64,
        ((y1 - y0 + 2.0 * pad + 14.0) * 2.0) as i64
    );
    let _ = writeln!(o, r##"<rect x="{}" y="{}" width="100%" height="100%" fill="#fbfaf7"/>"##, x0 - pad, y0 - pad - 14.0);
    let _ = writeln!(o, r##"<text x="{}" y="{}" font-size="8" fill="#555">{}</text>"##, x0 - pad + 2.0, y0 - pad - 3.0, title);

    // Fills (draw in z order).
    let mut order: Vec<usize> = (0..doc.fills.len()).collect();
    order.sort_by_key(|&i| doc.fills[i].z);
    for i in order {
        let fill = &doc.fills[i];
        let Some(&(_, st)) = states.iter().find(|(id, _)| *id == fill.id) else { continue };
        if let FillState::Active { face } = st {
            let mut d = String::new();
            for poly in arr.face_polys(face) {
                for (k, (x, y)) in poly.iter().enumerate() {
                    let _ = write!(d, "{}{:.2} {:.2} ", if k == 0 { "M" } else { "L" }, x, y);
                }
                d.push_str("Z ");
            }
            let _ = writeln!(o, r#"<path d="{d}" fill="{}" fill-rule="evenodd" fill-opacity="0.85"/>"#, fill.color);
        }
    }
    // Ink on top.
    for s in doc.strokes() {
        let pts: Vec<String> = s.flatten().iter().map(|((x, y), _)| format!("{x:.2},{y:.2}")).collect();
        let _ = writeln!(
            o,
            r#"<polyline points="{}" fill="none" stroke="{}" stroke-width="{}" stroke-linecap="round" stroke-linejoin="round"/>"#,
            pts.join(" "),
            s.color,
            s.width
        );
    }
    // Gap edges and open ends.
    for e in arr.edges.iter().filter(|e| e.is_gap()) {
        let (a, b) = (arr.verts[e.a].to_f(), arr.verts[e.b].to_f());
        let _ = writeln!(
            o,
            r##"<line x1="{:.2}" y1="{:.2}" x2="{:.2}" y2="{:.2}" stroke="#e0218a" stroke-width="0.8" stroke-dasharray="1.5 1"/>"##,
            a.0, a.1, b.0, b.1
        );
    }
    for v in arr.open_vertices() {
        let (x, y) = arr.verts[v].to_f();
        let _ = writeln!(o, r##"<circle cx="{x:.2}" cy="{y:.2}" r="1.8" fill="#e5484d"/>"##);
    }
    // Seeds.
    for fill in &doc.fills {
        let (x, y) = fill.seed;
        let st = states.iter().find(|(id, _)| *id == fill.id).map(|s| s.1);
        let col = match st {
            Some(FillState::Active { .. }) => "#222",
            _ => "#e5484d",
        };
        let _ = writeln!(
            o,
            r#"<path d="M{} {}h6M{} {}v6" stroke="{col}" stroke-width="0.8"/>"#,
            x - 3.0,
            y,
            x,
            y - 3.0
        );
    }
    o.push_str("</svg>\n");
    o
}
