//! Gap closing: invisible edges from open stroke ends to nearby geometry.
//!
//! Gap edges are a derived layer. After an edit, the document removes gap edges
//! near the change and re-derives them only there, so a gap line that no longer
//! closes anything disappears.
//! Preference: open end → open end, then open end → nearest edge.

use crate::arrangement::{Arrangement, Seg, Src, GAP};
use crate::geom::*;
use std::collections::{HashMap, HashSet};

/// Vertices reachable from `v` along non-gap edges within path length `limit` (grid units).
fn nearby_chain(arr: &Arrangement, v: usize, limit: f64) -> HashSet<usize> {
    let mut best: HashMap<usize, f64> = HashMap::new();
    let mut stack = vec![(v, 0.0f64)];
    best.insert(v, 0.0);
    while let Some((u, d)) = stack.pop() {
        for &h in &arr.out[u] {
            if arr.edges[h >> 1].is_gap() {
                continue;
            }
            let w = arr.dest(h);
            let (a, b) = (arr.verts[u], arr.verts[w]);
            let nd = d + (len2(a, b) as f64).sqrt();
            if nd <= limit && best.get(&w).is_none_or(|&old| nd < old) {
                best.insert(w, nd);
                stack.push((w, nd));
            }
        }
    }
    best.into_keys().collect()
}

/// Gap segments for open stroke ends inside `region` (or everywhere when `None`).
/// Gaps that already exist as edges are skipped.
pub fn find_gaps(arr: &Arrangement, tol: f64, region: Option<BBox>) -> Vec<Seg> {
    let tol_g = tol * SCALE;
    if tol_g <= 0.0 {
        return vec![];
    }
    let tol2 = tol_g * tol_g;
    let mut cand: Vec<u32> = Vec::new();

    let open: Vec<usize> = match region {
        None => arr.open_vertices(),
        Some(r) => {
            arr.query_edges(&r, &mut cand);
            let mut vs: Vec<usize> = cand
                .iter()
                .flat_map(|&e| {
                    let ed = &arr.edges[e as usize];
                    [ed.a, ed.b]
                })
                .filter(|&v| r.contains(arr.verts[v]) && arr.is_open(v))
                .collect();
            vs.sort_unstable();
            vs.dedup();
            vs
        }
    };

    let mut pairs: HashSet<(P, P)> = HashSet::new();
    let mut out = Vec::new();
    let gap_src = Src { stroke: GAP, ta: 0.0, tb: 0.0 };
    let mut push = |p: P, q: P, out: &mut Vec<Seg>| {
        let key = if p < q { (p, q) } else { (q, p) };
        if p != q && !arr.has_gap_edge(p, q) && pairs.insert(key) {
            out.push(Seg { a: p, b: q, src: gap_src });
        }
    };

    for &v in &open {
        let p = arr.verts[v];
        let qbox = BBox::of(p, p).expand(tol_g.ceil() as i64);
        let excl = nearby_chain(arr, v, tol_g * 2.5);
        let pf = (p.x as f64, p.y as f64);
        arr.query_edges(&qbox, &mut cand);

        // 1) nearest other open endpoint.
        let mut best_v: Option<(f64, usize)> = None;
        for &e in &cand {
            let ed = &arr.edges[e as usize];
            if ed.is_gap() {
                continue;
            }
            for w in [ed.a, ed.b] {
                if w == v || excl.contains(&w) || !arr.is_open(w) {
                    continue;
                }
                let d2 = len2(p, arr.verts[w]) as f64;
                if d2 <= tol2 && best_v.is_none_or(|(bd, bw)| d2 < bd || (d2 == bd && w < bw)) {
                    best_v = Some((d2, w));
                }
            }
        }
        if let Some((_, w)) = best_v {
            push(p, arr.verts[w], &mut out);
            continue;
        }

        // 2) nearest point on another edge.
        let mut best_e: Option<(f64, P)> = None;
        for &e in &cand {
            let ed = &arr.edges[e as usize];
            if ed.is_gap() || excl.contains(&ed.a) || excl.contains(&ed.b) {
                continue;
            }
            let (a, b) = (arr.verts[ed.a], arr.verts[ed.b]);
            let (u, d2) = closest_on_seg((a.x as f64, a.y as f64), (b.x as f64, b.y as f64), pf);
            if d2 <= tol2 && best_e.is_none_or(|(bd, _)| d2 < bd) {
                let q = P::new(
                    (a.x as f64 + u * (b.x - a.x) as f64).round() as i64,
                    (a.y as f64 + u * (b.y - a.y) as f64).round() as i64,
                );
                best_e = Some((d2, q));
            }
        }
        if let Some((_, q)) = best_e {
            push(p, q, &mut out);
        }
    }
    out
}
