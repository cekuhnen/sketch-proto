use fillcore::arrangement::{build, Arrangement, Seg, Src};
use fillcore::doc::{polyline_segments, Document, FillState};
use fillcore::geom::*;
use fillcore::rng::Rng;

fn poly(id: u32, pts: &[(f64, f64)]) -> Vec<Seg> {
    let n = (pts.len() - 1).max(1) as f32;
    let fl: Vec<((f64, f64), f32)> = pts.iter().enumerate().map(|(i, &p)| (p, i as f32 / n)).collect();
    polyline_segments(id, &fl)
}

/// Structural invariants every arrangement must satisfy — incremental or not.
fn check(arr: &Arrangement) {
    assert!(arr.stats.converged, "planarize did not converge in {} passes", arr.stats.passes);
    for e in arr.alive_edges() {
        for h in [2 * e, 2 * e + 1] {
            let n = arr.next[h];
            assert_ne!(n, usize::MAX, "half-edge {h} has no next");
            assert!(arr.edges[n >> 1].alive, "next of {h} is dead");
            assert_eq!(arr.dest(h), arr.origin(n), "next() broken at half-edge {h}");
            let c = arr.cyc_of[h];
            assert!(c != usize::MAX && arr.cycles[c].alive, "half-edge {h} has no live cycle");
        }
    }
    for (ci, c) in arr.cycles.iter().enumerate() {
        if !c.alive {
            continue;
        }
        let mut area2 = 0i128;
        let mut h = c.start;
        for _ in 0..c.len {
            assert_eq!(arr.cyc_of[h], ci, "cycle {ci} membership");
            area2 += cross0(arr.verts[arr.origin(h)], arr.verts[arr.dest(h)]);
            h = arr.next[h];
        }
        assert_eq!(h, c.start, "cycle {ci} does not close after len steps");
        assert_eq!(area2, c.area2, "cycle {ci} cached area");
    }
    let comps = arr.count_components();
    assert_eq!(arr.outer_cycle_count(), comps, "one outer cycle per component");
    let (v, e, f, c) = (arr.vertex_count() as i64, arr.edge_count() as i64, arr.face_count() as i64, comps as i64);
    assert_eq!(v - e + f, 1 + c, "Euler: V={v} E={e} F={f} C={c}");
    for fi in arr.bounded_faces() {
        let o = arr.faces[fi].outer.expect("bounded face without outer cycle");
        assert!(arr.cycles[o].alive && arr.cycles[o].area2 > 0 && arr.cycles[o].face == fi);
        for &hc in &arr.faces[fi].holes {
            assert!(arr.cycles[hc].alive && arr.cycles[hc].area2 <= 0 && arr.cycles[hc].face == fi);
        }
    }
    for (ci, cy) in arr.cycles.iter().enumerate() {
        if cy.alive && cy.area2 <= 0 {
            assert_eq!(cy.face, arr.expected_container(ci), "hole {ci} in the wrong face");
            assert!(arr.faces[cy.face].holes.contains(&ci));
        }
    }
    let edges: Vec<usize> = arr.alive_edges().collect();
    if edges.len() <= 3000 {
        for (x, &i) in edges.iter().enumerate() {
            let (a, b) = (arr.verts[arr.edges[i].a], arr.verts[arr.edges[i].b]);
            for &j in &edges[x + 1..] {
                let (c, d) = (arr.verts[arr.edges[j].a], arr.verts[arr.edges[j].b]);
                assert!(proper_crossing(a, b, c, d).is_none(), "edges {i} and {j} cross");
                for p in [c, d] {
                    assert!(!(near_interior(a, b, p, 0.0) && orient(a, b, p) == 0), "T-junction left on edge {i}");
                }
            }
        }
    }
}

fn near_any_edge(arr: &Arrangement, p: (f64, f64), dist: f64) -> bool {
    let q = P::from_f(p.0, p.1);
    let mut c = Vec::new();
    arr.query_edges(&BBox::of(q, q).expand((dist * SCALE).ceil() as i64 + 1), &mut c);
    c.iter().any(|&e| {
        let ed = &arr.edges[e as usize];
        closest_on_seg(arr.verts[ed.a].to_f(), arr.verts[ed.b].to_f(), p).1 <= dist * dist
    })
}

/// Oracle: the incrementally maintained arrangement must agree with a fresh rebuild.
fn same_as_fresh(doc: &Document, rng: &mut Rng, lo: f64, hi: f64, ctx: &str) {
    let fresh = doc.build_fresh();
    check(&fresh);
    let inc = doc.arr();
    let mut bad = Vec::new();
    for _ in 0..400 {
        let p = (rng.range(lo, hi), rng.range(lo, hi));
        if near_any_edge(&fresh, p, 0.3) || near_any_edge(inc, p, 0.3) {
            continue;
        }
        let (aa, ab) = (inc.face_area(inc.locate_f(p)), fresh.face_area(fresh.locate_f(p)));
        let ok = (aa.is_infinite() && ab.is_infinite()) || (aa - ab).abs() <= 0.5 + 0.01 * ab.abs();
        if !ok {
            bad.push((p, aa, ab));
        }
    }
    assert!(bad.is_empty(), "{ctx}: incremental ≠ fresh at {} probes, e.g. {:?}", bad.len(), &bad[..bad.len().min(3)]);
}

// ───────────────────────── static arrangements ─────────────────────────

#[test]
fn single_square() {
    let arr = build(poly(1, &[(0., 0.), (10., 0.), (10., 10.), (0., 10.), (0., 0.)]));
    check(&arr);
    assert_eq!(arr.bounded_faces().count(), 1);
    let f = arr.locate_f((5., 5.));
    assert_ne!(f, 0);
    assert!((arr.face_area(f) - 100.0).abs() < 1e-6);
    assert_eq!(arr.locate_f((15., 5.)), 0);
}

#[test]
fn grid_of_lines() {
    let mut segs = vec![];
    for k in 0..5 {
        let c = k as f64 * 25.0;
        segs.extend(poly(k + 1, &[(0., c), (100., c)]));
        segs.extend(poly(k + 10, &[(c, 0.), (c, 100.)]));
    }
    let arr = build(segs);
    check(&arr);
    assert_eq!(arr.bounded_faces().count(), 16);
    for f in arr.bounded_faces() {
        assert!((arr.face_area(f) - 625.0).abs() < 1e-6);
    }
}

#[test]
fn overlapping_and_duplicate_strokes() {
    let mut segs = poly(1, &[(0., 0.), (10., 0.), (10., 10.), (0., 10.), (0., 0.)]);
    segs.extend(poly(2, &[(0., 0.), (10., 0.), (10., 10.), (0., 10.), (0., 0.)]));
    segs.extend(poly(3, &[(2., 0.), (8., 0.)]));
    segs.extend(poly(4, &[(5., -5.), (5., 15.)]));
    let arr = build(segs);
    check(&arr);
    assert_eq!(arr.bounded_faces().count(), 2);
}

#[test]
fn star_through_one_point() {
    let mut segs = vec![];
    for k in 0..8 {
        let a = k as f64 * std::f64::consts::PI / 8.0;
        segs.extend(poly(k + 1, &[(50. - 60. * a.cos(), 50. - 60. * a.sin()), (50. + 60. * a.cos(), 50. + 60. * a.sin())]));
    }
    segs.extend(poly(99, &[(10., 10.), (90., 10.), (90., 90.), (10., 90.), (10., 10.)]));
    let arr = build(segs);
    check(&arr);
    assert_eq!(arr.bounded_faces().count(), 16, "8 lines through the centre cut the square into 16 wedges");
}

#[test]
fn nested_components_become_holes() {
    let mut segs = poly(1, &[(0., 0.), (100., 0.), (100., 100.), (0., 100.), (0., 0.)]);
    segs.extend(poly(2, &[(40., 40.), (60., 40.), (60., 60.), (40., 60.), (40., 40.)]));
    let arr = build(segs);
    check(&arr);
    let ring = arr.locate_f((10., 10.));
    let inner = arr.locate_f((50., 50.));
    assert_ne!(ring, inner);
    assert_eq!(arr.faces[ring].holes.len(), 1);
    assert!((arr.face_area(ring) - (10000.0 - 400.0)).abs() < 1e-6);
    assert!((arr.face_area(inner) - 400.0).abs() < 1e-6);
}

#[test]
fn fuzz_random_soups() {
    for seed in 0..400u64 {
        let mut rng = Rng::new(seed);
        let mut segs: Vec<Seg> = vec![];
        let n = 5 + rng.below(40);
        for s in 0..n {
            let k = 2 + rng.below(6);
            let pts: Vec<(f64, f64)> = (0..k).map(|_| (rng.range(0., 100.), rng.range(0., 100.))).collect();
            segs.extend(poly(s as u32 + 1, &pts));
        }
        if seed % 3 == 0 {
            for s in segs.iter_mut() {
                s.a = P::new((s.a.x / 640) * 640, (s.a.y / 640) * 640);
                s.b = P::new((s.b.x / 640) * 640, (s.b.y / 640) * 640);
            }
        }
        let arr = build(segs);
        check(&arr);
        for _ in 0..200 {
            let p = (rng.range(-5., 105.), rng.range(-5., 105.));
            let f = arr.locate_f(p);
            if f == 0 {
                continue;
            }
            let q = P::from_f(p.0, p.1);
            let outer = arr.faces[f].outer.unwrap();
            assert_ne!(winding(arr.cycle_segments(outer), q), 0, "seed {seed}: point not in its face's outer cycle");
        }
    }
}

#[test]
fn unsnapped_tiny_offsets_converge() {
    let mut rng = Rng::new(7);
    let mut segs = vec![];
    for i in 0..200 {
        let y = 50.0 + rng.range(-0.02, 0.02);
        let x = rng.range(0., 90.);
        segs.push(Seg { a: P::from_f(x, y), b: P::from_f(x + 10.0, y + rng.range(-0.02, 0.02)), src: Src { stroke: i, ta: 0.0, tb: 1.0 } });
    }
    let arr = build(segs);
    check(&arr);
}

// ───────────────────────── incremental edits ─────────────────────────

#[test]
fn enclosing_an_island_and_removing_the_fence() {
    let mut doc = Document::new();
    doc.set_gap_tol(0.0);
    doc.add_polyline(vec![(40., 40.), (60., 40.), (60., 60.), (40., 60.), (40., 40.)], "#222", 1.0);
    check(doc.arr());
    let fence = doc.add_polyline(vec![(0., 0.), (100., 0.), (100., 100.), (0., 100.), (0., 0.)], "#222", 1.0);
    check(doc.arr());
    let ring = doc.arr().locate_f((10., 10.));
    assert!((doc.arr().face_area(ring) - 9600.0).abs() < 1e-6, "island became a hole of the new face");
    doc.remove_stroke(fence);
    check(doc.arr());
    assert_eq!(doc.arr().locate_f((10., 10.)), 0);
    // A fence drawn as two halves: the second half closes the loop.
    doc.add_polyline(vec![(0., 0.), (100., 0.), (100., 100.)], "#222", 1.0);
    check(doc.arr());
    doc.add_polyline(vec![(100., 100.), (0., 100.), (0., 0.)], "#222", 1.0);
    check(doc.arr());
    assert!((doc.arr().face_area(doc.arr().locate_f((10., 10.))) - 9600.0).abs() < 1e-6);
}

#[test]
fn fuzz_incremental_edits_match_fresh_rebuild() {
    for seed in 0..40u64 {
        let mut rng = Rng::new(1000 + seed);
        let mut doc = Document::new();
        doc.set_gap_tol(if seed % 2 == 0 { 2.0 } else { 0.0 });
        let mut removed = vec![];
        for op in 0..40 {
            let ids: Vec<u32> = doc.strokes().iter().map(|s| s.id).collect();
            let r = rng.f64();
            let walk = |rng: &mut Rng| {
                let (mut x, mut y) = (rng.range(0., 120.), rng.range(0., 120.));
                let mut pts = vec![(x, y)];
                for _ in 0..(2 + rng.below(4)) {
                    x += rng.range(-30., 30.);
                    y += rng.range(-30., 30.);
                    pts.push((x, y));
                }
                pts
            };
            let what;
            if ids.is_empty() || r < 0.4 {
                let pts = walk(&mut rng);
                if rng.f64() < 0.5 {
                    doc.add_stroke(pts, "#222", 1.0);
                } else {
                    doc.add_polyline(pts, "#222", 1.0);
                }
                what = "add";
            } else if r < 0.65 {
                let id = ids[rng.below(ids.len())];
                let (dx, dy) = (rng.range(-15., 15.), rng.range(-15., 15.));
                doc.transform_strokes(&[id], |p| (p.0 + dx, p.1 + dy));
                what = "move";
            } else if r < 0.8 {
                let id = ids[rng.below(ids.len())];
                doc.set_stroke_points(id, walk(&mut rng));
                what = "reshape";
            } else if r < 0.95 || removed.is_empty() {
                let id = ids[rng.below(ids.len())];
                removed.push(doc.remove_stroke(id).unwrap());
                what = "remove";
            } else {
                doc.insert_stroke(removed.pop().unwrap());
                what = "undo";
            }
            check(doc.arr());
            if op % 8 == 7 {
                same_as_fresh(&doc, &mut rng, -20., 140., &format!("seed {seed} op {op} ({what})"));
            }
        }
        same_as_fresh(&doc, &mut rng, -20., 140., &format!("seed {seed} final"));
    }
}

// ───────────────────────── gaps ─────────────────────────

fn c_shape(doc: &mut Document, gap: f64) -> u32 {
    let r = 30.0;
    let half = (gap / r) / 2.0;
    let pts: Vec<(f64, f64)> = (0..=64)
        .map(|k| {
            let a = half + (2.0 * std::f64::consts::PI - 2.0 * half) * k as f64 / 64.0;
            (50.0 + r * a.cos(), 50.0 + r * a.sin())
        })
        .collect();
    doc.add_stroke(pts, "#222", 1.5)
}

#[test]
fn gap_closing_respects_tolerance() {
    let mut doc = Document::new();
    doc.set_gap_tol(1.0);
    c_shape(&mut doc, 3.0);
    assert_eq!(doc.arr().locate_f((50., 50.)), 0, "gap of 3 must leak with tol 1");
    assert!(doc.add_fill((50., 50.), "#f90").is_err());
    doc.set_gap_tol(5.0);
    check(doc.arr());
    let f = doc.arr().locate_f((50., 50.));
    assert_ne!(f, 0, "gap of 3 must close with tol 5");
    assert!((doc.arr().face_area(f) - std::f64::consts::PI * 900.0).abs() < 60.0);
}

#[test]
fn gap_closes_incrementally_when_stroke_arrives() {
    let mut doc = Document::new();
    doc.set_gap_tol(5.0);
    c_shape(&mut doc, 3.0); // drawn after the tolerance is set → incremental path
    check(doc.arr());
    assert_ne!(doc.arr().locate_f((50., 50.)), 0);
}

#[test]
fn overshoot_does_not_create_gap_edges() {
    let mut doc = Document::new();
    doc.set_gap_tol(5.0);
    doc.add_polyline(vec![(0., 0.), (100., 0.)], "#222", 1.0);
    doc.add_polyline(vec![(50., -3.), (50., 40.)], "#222", 1.0);
    assert!(doc.arr().alive_edges().all(|e| !doc.arr().edges[e].is_gap()), "overshooting tail must not be gap-closed");
}

// ───────────────────────── fills ─────────────────────────

fn quad_doc() -> (Document, u32, u32) {
    let mut doc = Document::new();
    doc.add_polyline(vec![(0., 0.), (100., 0.), (100., 100.), (0., 100.), (0., 0.)], "#222", 1.5);
    let h = doc.add_polyline(vec![(-5., 50.), (105., 50.)], "#222", 1.5);
    let v = doc.add_polyline(vec![(50., -5.), (50., 105.)], "#222", 1.5);
    (doc, h, v)
}

fn face_of(st: &[(u32, FillState)], id: u32) -> usize {
    match st.iter().find(|s| s.0 == id).unwrap().1 {
        FillState::Active { face } => face,
        other => panic!("fill {id} not active: {other:?}"),
    }
}

#[test]
fn fills_survive_small_edits() {
    let (mut doc, h, _) = quad_doc();
    let tl = doc.add_fill((25., 25.), "#f66").unwrap();
    let br = doc.add_fill((75., 75.), "#66f").unwrap();
    doc.transform_strokes(&[h], |p| (p.0, p.1 + 15.0));
    check(doc.arr());
    let st = doc.resolve();
    assert!((doc.arr().face_area(face_of(&st, tl)) - 50.0 * 65.0).abs() < 1.0);
    assert!((doc.arr().face_area(face_of(&st, br)) - 50.0 * 35.0).abs() < 1.0);
}

#[test]
fn fills_follow_a_moved_drawing() {
    let (mut doc, _, _) = quad_doc();
    let ids: Vec<u32> = [(25., 25.), (75., 25.), (25., 75.), (75., 75.)].iter().map(|&p| doc.add_fill(p, "#f66").unwrap()).collect();
    let all: Vec<u32> = doc.strokes().iter().map(|s| s.id).collect();
    doc.transform_strokes(&all, |p| (p.0 + 400.0, p.1 + 120.0));
    check(doc.arr());
    let st = doc.resolve();
    let mut faces: Vec<usize> = ids.iter().map(|&id| face_of(&st, id)).collect();
    faces.sort();
    faces.dedup();
    assert_eq!(faces.len(), 4, "each quadrant keeps its own fill");
    for f in &doc.fills {
        assert_ne!(doc.arr().locate_f(f.seed), 0);
    }
}

#[test]
fn merge_shadows_and_undo_restores() {
    let (mut doc, _, v) = quad_doc();
    let left = doc.add_fill((25., 25.), "#f66").unwrap();
    let right = doc.add_fill((75., 25.), "#66f").unwrap();
    let saved = doc.remove_stroke(v).unwrap();
    check(doc.arr());
    let st = doc.resolve();
    let get = |st: &[(u32, FillState)], id| st.iter().find(|s| s.0 == id).unwrap().1;
    assert!(matches!(get(&st, right), FillState::Active { .. }), "higher z wins the merged face");
    assert_eq!(get(&st, left), FillState::Shadowed { by: right });
    doc.insert_stroke(saved);
    check(doc.arr());
    let st = doc.resolve();
    assert_ne!(face_of(&st, left), face_of(&st, right));
}

#[test]
fn opening_a_region_makes_fill_dormant_then_returns() {
    let mut doc = Document::new();
    doc.set_gap_tol(2.0);
    let s = doc.add_polyline(vec![(0., 0.), (50., 0.), (50., 50.), (0., 50.), (0., 0.)], "#222", 1.0);
    let id = doc.add_fill((25., 25.), "#9c6").unwrap();
    let orig = doc.stroke(s).unwrap().pts.clone();
    let mut open = orig.clone();
    open.pop();
    doc.set_stroke_points(s, open);
    check(doc.arr());
    assert_eq!(doc.resolve()[0], (id, FillState::Dormant));
    doc.set_stroke_points(s, orig);
    check(doc.arr());
    assert!(matches!(doc.resolve()[0].1, FillState::Active { .. }));
}

fn ring(cx: f64, cy: f64, r: f64, gap: Option<(f64, f64)>) -> Vec<(f64, f64)> {
    // Dense polyline circle; `gap` = (center angle, half width) leaves the loop open there.
    let n = 96;
    let (a0, a1) = match gap {
        Some((c, w)) => (c + w, c + std::f64::consts::TAU - w),
        None => (0.0, std::f64::consts::TAU),
    };
    (0..=n).map(|k| a0 + (a1 - a0) * k as f64 / n as f64).map(|a| (cx + r * a.cos(), cy + r * a.sin())).collect()
}

/// The screenshot bug: a closed loop A, an open loop B overlapping it, the crescent of A and
/// the lens A∩B filled. Dragging either stroke in small live steps must keep each fill in its
/// own region (no swap, no merge), in every direction and for either fill order.
#[test]
fn fills_track_regions_while_a_stroke_is_dragged() {
    let (ra, rb) = (60.0, 55.0);
    for dir in 0..8 {
        let ang = dir as f64 * std::f64::consts::TAU / 8.0;
        for moving_b in [true, false] {
            for lens_first in [false, true] {
                let mut doc = Document::new();
                doc.set_gap_tol(3.0);
                let a = doc.add_polyline(ring(0.0, 0.0, ra, None), "#222", 1.0);
                // B's center sits at distance 80 from A's center along `ang`; its gap faces away from A.
                let (mut bx, mut by) = (80.0 * ang.cos(), 80.0 * ang.sin());
                let b = doc.add_polyline(ring(bx, by, rb, Some((ang + 0.6, 0.35))), "#222", 1.0);
                let lens_pt = |bx: f64, by: f64| {
                    let d = (bx * bx + by * by).sqrt();
                    let m = (d - rb + ra) / 2.0; // middle of the overlap along the centre line
                    (bx / d * m, by / d * m)
                };
                let cres_pt = |bx: f64, by: f64| {
                    let d = (bx * bx + by * by).sqrt();
                    (-bx / d * 30.0, -by / d * 30.0)
                };
                let (l0, c0) = (lens_pt(bx, by), cres_pt(bx, by));
                let (lens, cres) = if lens_first {
                    let l = doc.add_fill(l0, "#4aa3df").unwrap();
                    (l, doc.add_fill(c0, "#c2412d").unwrap())
                } else {
                    let c = doc.add_fill(c0, "#c2412d").unwrap();
                    (doc.add_fill(l0, "#4aa3df").unwrap(), c)
                };
                // Drag outward in 1.5-unit steps until the overlap is ~12 units wide.
                let step = (1.5 * ang.cos(), 1.5 * ang.sin());
                let mut moved = 0.0;
                while 80.0 + moved + 1.5 < ra + rb - 12.0 {
                    moved += 1.5;
                    if moving_b {
                        doc.transform_strokes(&[b], |p| (p.0 + step.0, p.1 + step.1));
                    } else {
                        doc.transform_strokes(&[a], |p| (p.0 - step.0, p.1 - step.1));
                    }
                    bx = (80.0 + moved) * ang.cos();
                    by = (80.0 + moved) * ang.sin();
                    // Express truth in A's frame: when A moves, shift the probes with it.
                    let off = if moving_b { (0.0, 0.0) } else { (-moved * ang.cos(), -moved * ang.sin()) };
                    let (bxa, bya) = if moving_b { (bx, by) } else { (80.0 * ang.cos(), 80.0 * ang.sin()) };
                    let _ = (bxa, bya);
                    let lp = lens_pt(bx, by);
                    let cp = cres_pt(bx, by);
                    let lp = (lp.0 + off.0, lp.1 + off.1);
                    let cp = (cp.0 + off.0, cp.1 + off.1);
                    let st = doc.resolve();
                    let ctx = format!("dir {dir} moving_b {moving_b} lens_first {lens_first} moved {moved}");
                    let get = |id| st.iter().find(|s| s.0 == id).unwrap().1;
                    assert_eq!(get(lens), FillState::Active { face: doc.arr().locate_f(lp) }, "lens fill left the lens: {ctx}");
                    assert_eq!(get(cres), FillState::Active { face: doc.arr().locate_f(cp) }, "crescent fill left the crescent: {ctx}");
                }
            }
        }
    }
}

/// Like the test above, but B slides sideways (tangent to A) and in coarse steps, the way a
/// fast mouse drag delivers pointer events. The lens moves along A's rim far from its seed.
#[test]
fn fills_track_regions_during_coarse_sideways_drags() {
    let (ra, rb) = (60.0, 55.0);
    let mut failures = vec![];
    for dir in 0..8 {
        let ang = dir as f64 * std::f64::consts::TAU / 8.0;
        for step_len in [3.0, 8.0, 15.0, 25.0, 40.0, 90.0] {
            for lens_first in [false, true] {
                let mut doc = Document::new();
                doc.set_gap_tol(3.0);
                let d0 = 85.0;
                let mut bc = (d0 * ang.cos(), d0 * ang.sin());
                let b = doc.add_stroke(ring(bc.0, bc.1, rb, Some((ang + 0.6, 0.35))), "#222", 1.0);
                doc.add_stroke(ring(0.0, 0.0, ra, None), "#222", 1.0);
                let lens_pt = |c: (f64, f64)| {
                    let d = (c.0 * c.0 + c.1 * c.1).sqrt();
                    let m = (d - rb + ra) / 2.0;
                    (c.0 / d * m, c.1 / d * m)
                };
                let cres_pt = |c: (f64, f64)| {
                    let d = (c.0 * c.0 + c.1 * c.1).sqrt();
                    (-c.0 / d * 35.0, -c.1 / d * 35.0)
                };
                let (lens, cres) = if lens_first {
                    let l = doc.add_fill(lens_pt(bc), "#4aa3df").unwrap();
                    (l, doc.add_fill(cres_pt(bc), "#c2412d").unwrap())
                } else {
                    let c = doc.add_fill(cres_pt(bc), "#c2412d").unwrap();
                    (doc.add_fill(lens_pt(bc), "#4aa3df").unwrap(), c)
                };
                // Orbit B's centre around A at radius d0 (tangent drag), for 120 degrees.
                let total = 120f64.to_radians();
                let n = ((total * d0) / step_len).ceil() as usize;
                for k in 1..=n {
                    let a = ang + total * k as f64 / n as f64;
                    let nc = (d0 * a.cos(), d0 * a.sin());
                    let (dx, dy) = (nc.0 - bc.0, nc.1 - bc.1);
                    // translate_strokes sub-steps long jumps (a raw transform fails beyond ~40 units).
                    doc.translate_strokes(&[b], dx, dy);
                    bc = nc;
                    let st = doc.resolve();
                    let get = |id| st.iter().find(|s| s.0 == id).unwrap().1;
                    let ok_l = get(lens) == FillState::Active { face: doc.arr().locate_f(lens_pt(bc)) };
                    let ok_c = get(cres) == FillState::Active { face: doc.arr().locate_f(cres_pt(bc)) };
                    if !(ok_l && ok_c) {
                        failures.push(format!("dir {dir} step {step_len} lens_first {lens_first} k {k}/{n}: lens {:?} cres {:?}", get(lens), get(cres)));
                        break;
                    }
                }
            }
        }
    }
    assert!(failures.is_empty(), "{} of 96 drags lost a fill:\n{}", failures.len(), failures.join("\n"));
}

/// Dragging B off A makes the lens vanish. The lens fill must not take over A's crescent
/// (which has its own fill, even though the lens fill is newer). It waits hidden and comes
/// back when B is dragged back, for either fill order.
#[test]
fn vanished_region_does_not_steal_a_neighbour_and_returns() {
    for (lens_first, open_b) in [(false, false), (true, false), (false, true), (true, true)] {
        let mut doc = Document::new();
        doc.set_gap_tol(3.0);
        doc.add_polyline(ring(0.0, 0.0, 60.0, None), "#222", 1.0);
        // B open (gap facing away from A) or closed: both must behave.
        let gap = if open_b { Some((0.0, 0.4)) } else { None };
        let b = doc.add_polyline(ring(90.0, 0.0, 50.0, gap), "#222", 1.0);
        let (lens, cres) = if lens_first {
            let l = doc.add_fill((45.0, 0.0), "#4aa3df").unwrap();
            (l, doc.add_fill((-30.0, 0.0), "#c2412d").unwrap())
        } else {
            let c = doc.add_fill((-30.0, 0.0), "#c2412d").unwrap();
            (doc.add_fill((45.0, 0.0), "#4aa3df").unwrap(), c)
        };
        let get = |st: &[(u32, FillState)], id| st.iter().find(|s| s.0 == id).unwrap().1;
        // Away in 5-unit steps until B no longer touches A (centre distance > 110).
        for _ in 0..8 {
            doc.translate_strokes(&[b], 5.0, 0.0);
            let st = doc.resolve();
            assert_eq!(get(&st, cres), FillState::Active { face: doc.arr().locate_f((-30.0, 0.0)) }, "crescent keeps its fill (lens_first {lens_first} open_b {open_b})");
        }
        let st = doc.resolve();
        assert!(!matches!(get(&st, lens), FillState::Active { .. }), "lens fill must not be visible once its region is gone");
        // Back again: the lens reappears and its fill returns.
        for _ in 0..8 {
            doc.translate_strokes(&[b], -5.0, 0.0);
            doc.resolve();
        }
        let st = doc.resolve();
        assert_eq!(get(&st, lens), FillState::Active { face: doc.arr().locate_f((45.0, 0.0)) }, "lens fill returns (lens_first {lens_first} open_b {open_b})");
        assert_eq!(get(&st, cres), FillState::Active { face: doc.arr().locate_f((-30.0, 0.0)) });
    }
}

fn demo_circle(cx: f64, cy: f64, r: f64, wob: f64) -> Vec<(f64, f64)> {
    // Same as the viewer's demo `circle()` (64 Catmull-Rom control points).
    (0..=64)
        .map(|k| {
            let a = std::f64::consts::TAU * k as f64 / 64.0;
            let rr = r * (1.0 + wob * (3.0 * a + cx).sin());
            (cx + rr * a.cos(), cy + rr * a.sin())
        })
        .collect()
}

/// The viewer demo: a Venn of three circles with all 7 regions filled. Dragging the bottom
/// circle down-right makes the lower lenses vanish. Their fills must not take over the
/// yellow / blue crescents (which keep their own colours), at any pointer step size.
#[test]
fn venn_drag_keeps_crescent_colours() {
    for step in [1.0, 3.0, 6.0, 12.0] {
        let mut doc = Document::new();
        doc.set_gap_tol(3.0);
        doc.add_stroke(demo_circle(120.0, 120.0, 70.0, 0.02), "#222", 1.5);
        doc.add_stroke(demo_circle(200.0, 120.0, 70.0, 0.02), "#222", 1.5);
        let bottom = doc.add_stroke(demo_circle(160.0, 190.0, 70.0, 0.02), "#222", 1.5);
        let seeds = [(95.0, 100.0), (225.0, 100.0), (160.0, 225.0), (160.0, 140.0), (160.0, 100.0), (125.0, 160.0), (195.0, 160.0)];
        let ids: Vec<u32> = seeds.iter().map(|&p| doc.add_fill(p, "#888").unwrap()).collect();
        let (yellow, blue, pink) = (ids[0], ids[1], ids[2]);
        let (tx, ty) = (70.0, 140.0); // far enough that the bottom circle only touches nothing
        let n = ((tx * tx + ty * ty) as f64).sqrt() / step;
        let n = n.ceil() as usize;
        for k in 0..n {
            doc.translate_strokes(&[bottom], tx / n as f64, ty / n as f64);
            let st = doc.resolve();
            let get = |id| st.iter().find(|s| s.0 == id).unwrap().1;
            let ctx = format!("step {step} k {k}/{n}");
            assert_eq!(get(yellow), FillState::Active { face: doc.arr().locate_f((70.0, 110.0)) }, "yellow crescent lost its fill: {ctx}");
            assert_eq!(get(blue), FillState::Active { face: doc.arr().locate_f((250.0, 110.0)) }, "blue crescent lost its fill: {ctx}");
            let moved = (160.0 + tx * (k + 1) as f64 / n as f64, 225.0 + ty * (k + 1) as f64 / n as f64);
            assert_eq!(get(pink), FillState::Active { face: doc.arr().locate_f(moved) }, "pink lost its circle: {ctx}");
        }
        // Drag it back: every one of the 7 regions gets its own colour again.
        for _ in 0..n {
            doc.translate_strokes(&[bottom], -tx / n as f64, -ty / n as f64);
            doc.resolve();
        }
        let st = doc.resolve();
        for (k, &p) in seeds.iter().enumerate() {
            let got = st.iter().find(|s| s.0 == ids[k]).unwrap().1;
            assert_eq!(got, FillState::Active { face: doc.arr().locate_f(p) }, "region {k} did not get its fill back (step {step})");
        }
    }
}

/// Colours on their own document, regions from a separate line-art document: fills follow
/// line-art edits (drag, delete + undo), and strokes on the colour document don't split them.
#[test]
fn fills_from_another_documents_regions() {
    let mut lines = Document::new();
    lines.set_gap_tol(3.0);
    lines.add_stroke(demo_circle(120.0, 120.0, 70.0, 0.02), "#222", 1.5);
    lines.add_stroke(demo_circle(200.0, 120.0, 70.0, 0.02), "#222", 1.5);
    let bottom = lines.add_stroke(demo_circle(160.0, 190.0, 70.0, 0.02), "#222", 1.5);
    let mut colors = Document::new();
    // A stroke on the colour layer crossing everything must not matter.
    colors.add_polyline(vec![(0.0, 0.0), (300.0, 300.0)], "#c00", 1.0);
    let seeds = [(95.0, 100.0), (225.0, 100.0), (160.0, 225.0), (160.0, 140.0), (160.0, 100.0), (125.0, 160.0), (195.0, 160.0)];
    let ids: Vec<u32> = seeds.iter().map(|&p| colors.add_fill_from(lines.arr(), p, "#888").unwrap()).collect();
    assert!(colors.add_fill((95.0, 100.0), "#888").is_err(), "the colour layer's own strokes close nothing here");
    let check = |colors: &mut Document, lines: &Document, ctx: &str| {
        let st = colors.resolve_from(lines.arr());
        for (k, &p) in seeds.iter().enumerate() {
            let got = st.iter().find(|s| s.0 == ids[k]).unwrap().1;
            assert_eq!(got, FillState::Active { face: lines.arr().locate_f(p) }, "region {k} ({ctx})");
        }
    };
    check(&mut colors, &lines, "initial");
    // Small drag of the bottom circle in pointer-sized steps: all 7 regions still exist.
    for _ in 0..6 {
        lines.translate_strokes(&[bottom], 1.0, 1.0);
        colors.resolve_from(lines.arr());
    }
    let seeds_moved: Vec<(f64, f64)> = seeds.iter().map(|&(x, y)| (x, y)).collect();
    let st = colors.resolve_from(lines.arr());
    let pink = st.iter().find(|s| s.0 == ids[2]).unwrap().1;
    assert_eq!(pink, FillState::Active { face: lines.arr().locate_f((166.0, 231.0)) }, "pink follows the dragged circle");
    let _ = seeds_moved;
    for _ in 0..6 {
        lines.translate_strokes(&[bottom], -1.0, -1.0);
        colors.resolve_from(lines.arr());
    }
    check(&mut colors, &lines, "after drag back");
    // Delete the bottom circle: its regions merge away; undo brings every colour back.
    let saved = lines.remove_stroke(bottom).unwrap();
    colors.resolve_from(lines.arr());
    lines.insert_stroke(saved);
    check(&mut colors, &lines, "after delete + undo");
}

/// Save/open round trip at the document level: strokes (with ids) and fills (anchors only,
/// no region geometry) rebuilt into a fresh document resolve to the same regions.
#[test]
fn reload_from_strokes_and_fill_anchors_matches() {
    let mut a = Document::new();
    a.set_gap_tol(3.0);
    a.add_stroke(demo_circle(120.0, 120.0, 70.0, 0.02), "#222", 1.5);
    a.add_stroke(demo_circle(200.0, 120.0, 70.0, 0.02), "#222", 1.5);
    let b = a.add_stroke(demo_circle(160.0, 190.0, 70.0, 0.02), "#222", 1.5);
    let seeds = [(95.0, 100.0), (225.0, 100.0), (160.0, 225.0), (160.0, 140.0), (160.0, 100.0), (125.0, 160.0), (195.0, 160.0)];
    for &p in &seeds {
        a.add_fill(p, "#888").unwrap();
    }
    a.remove_stroke(b); // leave a hole in the id sequence and some dormant fills
    let sa = a.resolve();
    let mut c = Document::new();
    c.set_gap_tol(3.0);
    c.load_strokes(a.strokes().to_vec());
    for f in &a.fills {
        c.insert_fill(f.clone());
    }
    let sc = c.resolve();
    assert_eq!(sa.len(), sc.len());
    for ((ia, sta), (ic, stc)) in sa.iter().zip(&sc) {
        assert_eq!(ia, ic);
        match (sta, stc) {
            (FillState::Active { face: fa }, FillState::Active { face: fc }) => {
                let pa = a.arr().face_area(*fa);
                let pc = c.arr().face_area(*fc);
                assert!((pa - pc).abs() < 1e-6 * pa.max(1.0), "fill {ia}: area {pa} vs {pc}");
            }
            (x, y) => assert_eq!(std::mem::discriminant(x), std::mem::discriminant(y), "fill {ia}: {x:?} vs {y:?}"),
        }
    }
    // New ids never collide with loaded ones.
    let n = c.add_stroke(vec![(0.0, 0.0), (1.0, 1.0)], "#000", 1.0);
    assert!(a.strokes().iter().all(|s| s.id != n) && a.fills.iter().all(|f| f.id != n));
}

#[test]
fn repeated_ids_in_a_move_do_not_duplicate_strokes() {
    let mut doc = Document::new();
    let a = doc.add_stroke(vec![(0., 0.), (10., 0.), (10., 10.)], "#000", 1.0);
    doc.add_stroke(vec![(20., 0.), (30., 10.)], "#000", 1.0);
    doc.transform_strokes(&[a, a], |p| (p.0 + 1.0, p.1));
    assert_eq!(doc.strokes().len(), 2);
    assert_eq!(doc.strokes().iter().find(|s| s.id == a).unwrap().pts[0], (1., 0.));
}

/// Rotating and scaling a part of the drawing (morph) keeps each fill in its region.
#[test]
fn fills_follow_rotated_and_scaled_strokes() {
    let mut doc = Document::new();
    // A box split by a vertical line; the line and the box are separate strokes.
    let boxid = doc.add_polyline(vec![(0., 0.), (200., 0.), (200., 100.), (0., 100.), (0., 0.)], "#000", 1.0);
    let line = doc.add_polyline(vec![(60., -20.), (60., 120.)], "#000", 1.0);
    let left = doc.add_fill((20., 50.), "#f00").unwrap();
    let right = doc.add_fill((150., 50.), "#00f").unwrap();
    doc.resolve();
    let area_of = |doc: &mut Document, id: u32| -> f64 {
        let st = doc.resolve();
        match st.iter().find(|x| x.0 == id).map(|x| x.1) { Some(FillState::Active { face }) => doc.arr().face_area(face).abs(), _ => 0.0 }
    };
    // Rotate the line by 30° about (60, 50), then move it far right while scaling it.
    let rot = |p: (f64, f64), a: f64, c: (f64, f64)| { let (s, co) = a.sin_cos(); let (x, y) = (p.0 - c.0, p.1 - c.1); (c.0 + x * co - y * s, c.1 + x * s + y * co) };
    let mut s = doc.stroke(line).unwrap().clone();
    s.pts = s.pts.iter().map(|&p| rot(p, 30f64.to_radians(), (60., 50.))).collect();
    doc.morph_strokes(vec![s]);
    doc.resolve();
    let (l1, r1) = (area_of(&mut doc, left), area_of(&mut doc, right));
    assert!(l1 > 0.0 && r1 > 0.0 && l1 < r1, "after rotate: left {l1} right {r1}");
    let mut s = doc.stroke(line).unwrap().clone();
    s.pts = s.pts.iter().map(|&(x, y)| (x + 90.0, 50.0 + (y - 50.0) * 1.3)).collect();
    doc.morph_strokes(vec![s]);
    doc.resolve();
    let (l2, r2) = (area_of(&mut doc, left), area_of(&mut doc, right));
    assert!(l2 > l1 && r2 < r1 && r2 > 0.0, "after move+scale: left {l1}→{l2}, right {r1}→{r2}");
    let _ = boxid;
}

/// Trimming: replacing a stroke by two pieces with a gap keeps fills on the regions that
/// survive (here the overhang of a line is cut off; the regions don't change).
#[test]
fn trimming_an_overhang_keeps_fills() {
    let mut doc = Document::new();
    doc.add_polyline(vec![(0., 0.), (100., 0.), (100., 100.), (0., 100.), (0., 0.)], "#000", 1.0);
    let line = doc.add_polyline(vec![(50., -30.), (50., 130.)], "#000", 1.0);
    let a = doc.add_fill((20., 50.), "#f00").unwrap();
    let b = doc.add_fill((80., 50.), "#00f").unwrap();
    doc.resolve();
    let mut piece = doc.stroke(line).unwrap().clone();
    piece.pts = vec![(50., 0.), (50., 100.)];
    let s = doc.stroke(line).unwrap().clone();
    let (id2, mut top) = (doc.alloc_id(), s.clone());
    top.id = id2;
    top.pts = vec![(50., -30.), (50., -10.)]; // a stray piece kept outside
    doc.replace_strokes(&[line], vec![piece, top]);
    let st = doc.resolve();
    for id in [a, b] {
        assert!(matches!(st.iter().find(|x| x.0 == id).map(|x| x.1), Some(FillState::Active { .. })), "fill {id} lost: {st:?}");
    }
}
