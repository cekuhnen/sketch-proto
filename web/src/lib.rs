//! WebAssembly bindings for fillcore with a plain C ABI and no dependencies.
//!
//! One global document. JS writes inputs into memory it gets from `fc_alloc`, then
//! calls the exports. `fc_scene` serializes everything the viewer draws into an f64
//! buffer that JS reads straight out of linear memory (layout below).
#![allow(clippy::missing_safety_doc)]

use fillcore::arrangement::Arrangement;
use fillcore::doc::{morph_at, Document, Fill, FillError, FillState, SideHint, Stroke, MAX_TRACK_STEP};
use std::cell::RefCell;
use std::collections::HashMap;

/// One layer = one independent document (its strokes close its own regions).
struct State {
    doc: Document,
    /// Deleted strokes and fills kept for undo, by id.
    trash: HashMap<u32, Stroke>,
    /// Where each deleted stroke was in the drawing order, so undo puts it back there.
    trash_pos: HashMap<u32, usize>,
    fill_trash: HashMap<u32, Fill>,
    scene: Vec<f64>,
    states: Vec<(u32, FillState)>,
    /// Layer whose regions this layer's fills use (0 = its own strokes).
    source: u32,
}

struct Layers {
    layers: HashMap<u32, State>,
    deleted: HashMap<u32, State>,
    cur: u32,
    next: u32,
    gap_tol: f64,
}

thread_local! {
    static L: RefCell<Layers> = RefCell::new(Layers { layers: HashMap::new(), deleted: HashMap::new(), cur: 0, next: 1, gap_tol: 3.0 });
}

impl State {
    fn new(gap_tol: f64) -> State {
        let mut doc = Document::new();
        doc.set_gap_tol(gap_tol);
        State { doc, trash: HashMap::new(), trash_pos: HashMap::new(), fill_trash: HashMap::new(), scene: Vec::new(), states: Vec::new(), source: 0 }
    }
}

/// Run `f` on the current layer (set with `fc_use_layer`).
fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    L.with(|l| {
        let mut l = l.borrow_mut();
        let cur = l.cur;
        f(l.layers.get_mut(&cur).expect("fc_use_layer: no such layer"))
    })
}

fn with_all<R>(f: impl FnOnce(&mut Layers) -> R) -> R {
    L.with(|l| f(&mut l.borrow_mut()))
}

/// Run `f` on layer `id` with the arrangement its fills resolve against: the source layer's
/// when one is set and exists, otherwise `None` (= its own).
fn on_fills<R>(l: &mut Layers, id: u32, f: impl FnOnce(&mut State, Option<&Arrangement>) -> R) -> R {
    let src = l.layers[&id].source;
    if src != 0 && src != id && l.layers.contains_key(&src) {
        let mut st = l.layers.remove(&id).unwrap();
        let r = f(&mut st, Some(l.layers[&src].doc.arr()));
        l.layers.insert(id, st);
        r
    } else {
        f(l.layers.get_mut(&id).unwrap(), None)
    }
}

fn with_fills<R>(f: impl FnOnce(&mut State, Option<&Arrangement>) -> R) -> R {
    with_all(|l| {
        let cur = l.cur;
        on_fills(l, cur, f)
    })
}

fn resolve_layer(l: &mut Layers, id: u32) {
    on_fills(l, id, |s, src| s.states = match src { Some(a) => s.doc.resolve_from(a), None => s.doc.resolve() });
}

/// Layers whose fills use `id`'s regions.
fn dependents(l: &Layers, id: u32) -> Vec<u32> {
    l.layers.iter().filter(|(&d, st)| d != id && st.source == id).map(|(&d, _)| d).collect()
}

fn hex(rgb: u32) -> String {
    format!("#{:06x}", rgb & 0xff_ffff)
}

fn unhex(s: &str) -> f64 {
    u32::from_str_radix(s.trim_start_matches('#'), 16).unwrap_or(0) as f64
}

unsafe fn pts(ptr: *const f64, n: usize) -> Vec<(f64, f64)> {
    std::slice::from_raw_parts(ptr, 2 * n).chunks_exact(2).map(|c| (c[0], c[1])).collect()
}

// ───────────── memory ─────────────

#[no_mangle]
pub extern "C" fn fc_alloc(bytes: usize) -> *mut u8 {
    let mut v = Vec::<u64>::with_capacity(bytes.div_ceil(8));
    let p = v.as_mut_ptr() as *mut u8;
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn fc_free(ptr: *mut u8, bytes: usize) {
    drop(Vec::<u64>::from_raw_parts(ptr as *mut u64, 0, bytes.div_ceil(8)));
}

// ───────────── document ─────────────

/// Remove every layer. Create one with `fc_layer_new` before drawing.
#[no_mangle]
pub extern "C" fn fc_reset() {
    with_all(|l| {
        l.layers.clear();
        l.deleted.clear();
        l.cur = 0;
    });
}

/// New empty layer; returns its id and makes it current.
#[no_mangle]
pub extern "C" fn fc_layer_new() -> u32 {
    with_all(|l| {
        let id = l.next;
        l.next += 1;
        l.layers.insert(id, State::new(l.gap_tol));
        l.cur = id;
        id
    })
}

/// Delete a layer (kept for `fc_layer_restore`). Returns 1 if it existed.
#[no_mangle]
pub extern "C" fn fc_layer_delete(id: u32) -> u32 {
    with_all(|l| match l.layers.remove(&id) {
        Some(st) => {
            l.deleted.insert(id, st);
            1
        }
        None => 0,
    })
}

#[no_mangle]
pub extern "C" fn fc_layer_restore(id: u32) -> u32 {
    with_all(|l| match l.deleted.remove(&id) {
        Some(mut st) => {
            if st.doc.gap_tol() != l.gap_tol {
                st.doc.set_gap_tol(l.gap_tol);
            }
            l.layers.insert(id, st);
            1
        }
        None => 0,
    })
}

/// Make `id` the layer all other calls act on. Returns 1 if it exists.
#[no_mangle]
pub extern "C" fn fc_use_layer(id: u32) -> u32 {
    with_all(|l| {
        if l.layers.contains_key(&id) {
            l.cur = id;
            1
        } else {
            0
        }
    })
}

/// Gap tolerance for every layer (each rebuilds).
#[no_mangle]
pub extern "C" fn fc_set_gap_tol(tol: f64) {
    with_all(|l| {
        l.gap_tol = tol;
        for st in l.layers.values_mut() {
            st.doc.set_gap_tol(tol);
        }
    });
}

/// `smooth` = 1 for a Catmull-Rom pen stroke, 0 for a straight polyline.
#[no_mangle]
pub unsafe extern "C" fn fc_add_stroke(ptr: *const f64, n: usize, smooth: u32, rgb: u32, width: f64) -> u32 {
    let p = pts(ptr, n);
    with(|s| if smooth != 0 { s.doc.add_stroke(p, &hex(rgb), width) } else { s.doc.add_polyline(p, &hex(rgb), width) })
}

/// Bulk load without per-stroke gap work, then one full build (like opening a file).
#[no_mangle]
pub unsafe extern "C" fn fc_load_strokes(ptr: *const f64, counts: *const u32, n_strokes: usize, rgb: u32, width: f64) {
    let counts = std::slice::from_raw_parts(counts, n_strokes);
    with(|s| {
        let tol = s.doc.gap_tol();
        s.doc.set_gap_tol(0.0);
        let mut off = 0usize;
        for &c in counts {
            let p = pts(ptr.add(2 * off), c as usize);
            off += c as usize;
            s.doc.add_stroke(p, &hex(rgb), width);
        }
        s.doc.set_gap_tol(tol);
    });
}

/// Returns 1 if the stroke existed. The stroke is kept for `fc_restore_stroke`.
#[no_mangle]
pub extern "C" fn fc_remove_stroke(id: u32) -> u32 {
    with(|s| { if let Some(i) = s.doc.stroke_index(id) { s.trash_pos.insert(id, i); } match s.doc.remove_stroke(id) {
        Some(st) => {
            s.trash.insert(id, st);
            1
        }
        None => 0,
    } })
}

/// Undo of a delete: re-insert the same stroke (same id, so fill hints still match), where it was in the drawing order.
#[no_mangle]
pub extern "C" fn fc_restore_stroke(id: u32) -> u32 {
    with(|s| match s.trash.remove(&id) {
        Some(st) => {
            s.doc.insert_stroke(st);
            if let Some(i) = s.trash_pos.remove(&id) {
                let mut ids: Vec<u32> = s.doc.strokes().iter().map(|x| x.id).filter(|&x| x != id).collect();
                ids.insert(i.min(ids.len()), id);
                s.doc.reorder_strokes(&ids);
            }
            1
        }
        None => 0,
    })
}

/// Arrange: the active layer's strokes in this drawing order (back to front; strokes not listed stay after them).
#[no_mangle]
pub unsafe extern "C" fn fc_order_strokes(ids: *const u32, n: usize) {
    let ids = std::slice::from_raw_parts(ids, n).to_vec();
    with(|s| s.doc.reorder_strokes(&ids));
}

#[no_mangle]
pub unsafe extern "C" fn fc_move_strokes(ids: *const u32, n: usize, dx: f64, dy: f64) {
    let ids = std::slice::from_raw_parts(ids, n).to_vec();
    with_all(|l| {
        let cur = l.cur;
        let deps = dependents(l, cur);
        if deps.iter().all(|d| l.layers[d].doc.fills.is_empty()) {
            l.layers.get_mut(&cur).unwrap().doc.translate_strokes(&ids, dx, dy);
            return;
        }
        // Fills on other layers follow these strokes: step the move and resolve them in between,
        // like `Document::translate_strokes` does for a layer's own fills.
        let step = std::iter::once(cur).chain(deps.iter().copied()).map(|d| l.layers[&d].doc.track_step()).fold(f64::INFINITY, f64::min).max(MAX_TRACK_STEP);
        let steps = (((dx * dx + dy * dy).sqrt() / step).ceil() as usize).clamp(1, 32);
        let (sx, sy) = (dx / steps as f64, dy / steps as f64);
        for k in 0..steps {
            l.layers.get_mut(&cur).unwrap().doc.transform_strokes(&ids, |p| (p.0 + sx, p.1 + sy));
            if k + 1 < steps {
                resolve_layer(l, cur);
                for &d in &deps {
                    resolve_layer(l, d);
                }
            }
        }
    });
}

/// The general stroke edit behind trim, split, cut-erase, smooth, simplify, deform, rotate
/// and scale (and their undo): remove `remove` and add `n_add` strokes in one incremental edit.
/// `meta` holds 5 values per added stroke: id (0 = new), rgb, width, smooth, point count;
/// `pts` their control points. The ids used are written to `out_ids`.
/// With `track` set and the added strokes being exactly the removed ones (same ids), the
/// change is a morph: interpolated in small steps with fills resolved in between (this
/// layer's and those of layers filling from it), so fills follow rotated or deformed regions.
#[no_mangle]
pub unsafe extern "C" fn fc_set_strokes(remove: *const u32, n_remove: usize, meta: *const f64, n_add: usize, ptr: *const f64, track: u32, out_ids: *mut u32) {
    let remove = std::slice::from_raw_parts(remove, n_remove).to_vec();
    let meta = std::slice::from_raw_parts(meta, 5 * n_add);
    let total: usize = (0..n_add).map(|i| meta[5 * i + 4] as usize).sum();
    let flat = std::slice::from_raw_parts(ptr, 2 * total);
    let out = std::slice::from_raw_parts_mut(out_ids, n_add);
    with_all(|l| {
        let cur = l.cur;
        let deps = dependents(l, cur);
        let doc = &mut l.layers.get_mut(&cur).unwrap().doc;
        let mut add = Vec::with_capacity(n_add);
        let mut off = 0;
        for i in 0..n_add {
            let m = &meta[5 * i..5 * i + 5];
            let id = if m[0] == 0.0 { doc.alloc_id() } else { m[0] as u32 };
            doc.reserve_id(id);
            let n = m[4] as usize;
            let pts = flat[2 * off..2 * (off + n)].chunks_exact(2).map(|c| (c[0], c[1])).collect();
            off += n;
            out[i] = id;
            add.push(Stroke { id, pts, color: hex(m[0 + 1] as u32), width: m[2], smooth: m[3] != 0.0 });
        }
        let morph = track != 0 && add.len() == remove.len() && add.iter().all(|s| remove.contains(&s.id));
        if !morph {
            doc.replace_strokes(&remove, add);
            return;
        }
        if deps.iter().all(|d| l.layers[d].doc.fills.is_empty()) {
            l.layers.get_mut(&cur).unwrap().doc.morph_strokes(add);
            return;
        }
        // Fills on other layers use these regions: step the morph and resolve them in between.
        let doc = &l.layers[&cur].doc;
        let step = std::iter::once(cur).chain(deps.iter().copied()).map(|d| l.layers[&d].doc.track_step()).fold(f64::INFINITY, f64::min).max(MAX_TRACK_STEP);
        let n = ((doc.morph_distance(&add) / step).ceil() as usize).clamp(1, 32);
        let from: Vec<Stroke> = add.iter().filter_map(|t| doc.stroke(t.id).cloned()).collect();
        for k in 1..n {
            l.layers.get_mut(&cur).unwrap().doc.set_strokes(morph_at(&from, &add, k as f64 / n as f64));
            resolve_layer(l, cur);
            for &d in &deps {
                resolve_layer(l, d);
            }
        }
        l.layers.get_mut(&cur).unwrap().doc.set_strokes(add);
    });
}

#[no_mangle]
pub extern "C" fn fc_set_stroke_style(id: u32, rgb: u32, width: f64) -> u32 {
    with(|s| s.doc.set_stroke_style(id, &hex(rgb), width) as u32)
}

/// Nearest stroke whose flattened polyline is within `r`, or u32::MAX.
#[no_mangle]
pub extern "C" fn fc_pick_stroke(x: f64, y: f64, r: f64) -> u32 {
    // A tap anywhere on a stroke's ink picks it (half its width from the centre line), not only near the centre line:
    // wide marker / airbrush strokes are picked where you see them. Under the ink, the topmost stroke wins (as drawn);
    // otherwise the one whose edge is nearest, within r. A thin line (narrower than r) tapped within r of it wins over
    // a wide stroke around it, so a fine line under a big airbrush stroke can still be picked.
    with(|s| {
        let mut best = (r, u32::MAX);
        let mut inside = u32::MAX;
        let mut thin = (f64::INFINITY, u32::MAX);
        for st in s.doc.strokes() {
            let f = st.flatten();
            let hw = (st.width * 0.5).max(0.0);
            let mut d2min = f64::INFINITY;
            for w in f.windows(2) {
                let (a, b) = (w[0].0, w[1].0);
                let (ux, uy) = (b.0 - a.0, b.1 - a.1);
                let l2 = ux * ux + uy * uy;
                let t = if l2 > 0.0 { (((x - a.0) * ux + (y - a.1) * uy) / l2).clamp(0.0, 1.0) } else { 0.0 };
                let (dx, dy) = (a.0 + t * ux - x, a.1 + t * uy - y);
                d2min = d2min.min(dx * dx + dy * dy);
            }
            if !d2min.is_finite() {
                continue;
            }
            let d = d2min.sqrt();
            if hw < r && d <= r + hw && d < thin.0 {
                thin = (d, st.id);
            }
            if d <= hw {
                inside = st.id; // later strokes are drawn on top
            }
            let e = (d - hw).max(0.0);
            if e < best.0 || (e == 0.0 && best.0 == 0.0) {
                best = (e, st.id);
            }
        }
        if thin.1 != u32::MAX { thin.1 } else if inside != u32::MAX { inside } else { best.1 }
    })
}

/// Tap to fill. Returns the fill id, -1 if the region is open, -2 if it is too large.
#[no_mangle]
pub extern "C" fn fc_add_fill(x: f64, y: f64, rgb: u32) -> i32 {
    with_fills(|s, src| {
        let r = match src {
            Some(a) => s.doc.add_fill_from(a, (x, y), &hex(rgb)),
            None => s.doc.add_fill((x, y), &hex(rgb)),
        };
        match r {
            Ok(id) => id as i32,
            Err(FillError::NotClosed) => -1,
            Err(FillError::TooLarge) => -2,
        }
    })
}

#[no_mangle]
pub extern "C" fn fc_remove_fill(id: u32) -> u32 {
    with(|s| match s.doc.fills.iter().position(|f| f.id == id) {
        Some(i) => {
            let f = s.doc.fills.remove(i);
            s.fill_trash.insert(id, f);
            1
        }
        None => 0,
    })
}

/// Undo of a fill delete: the same fill (id, seed, hints, z) comes back.
#[no_mangle]
pub extern "C" fn fc_restore_fill(id: u32) -> u32 {
    with(|s| match s.fill_trash.remove(&id) {
        Some(f) => {
            s.doc.fills.push(f);
            1
        }
        None => 0,
    })
}

#[no_mangle]
pub extern "C" fn fc_set_fill_color(id: u32, rgb: u32) -> u32 {
    with(|s| match s.doc.fills.iter_mut().find(|f| f.id == id) {
        Some(f) => {
            f.color = hex(rgb);
            1
        }
        None => 0,
    })
}

/// The visible (active, highest z) fill whose region contains the point, or u32::MAX.
/// Uses the states from the last `fc_resolve`.
#[no_mangle]
pub extern "C" fn fc_pick_fill(x: f64, y: f64) -> u32 {
    with_fills(|s, src| {
        let face = src.unwrap_or(s.doc.arr()).locate_f((x, y));
        let mut best: Option<(i32, u32)> = None;
        for &(id, st) in &s.states {
            if st == (FillState::Active { face }) {
                if let Some(f) = s.doc.fills.iter().find(|f| f.id == id) {
                    if best.is_none_or(|b| f.z > b.0) {
                        best = Some((f.z, id));
                    }
                }
            }
        }
        best.map_or(u32::MAX, |b| b.1)
    })
}

/// Ids of strokes whose flattened points all lie inside the rectangle (marquee select).
/// Writes up to `cap` ids to `out` and returns the total count.
#[no_mangle]
pub unsafe extern "C" fn fc_strokes_in_rect(x0: f64, y0: f64, x1: f64, y1: f64, out: *mut u32, cap: usize) -> usize {
    with(|s| {
        let mut n = 0;
        for st in s.doc.strokes() {
            if st.pts.iter().all(|&(x, y)| x >= x0 && x <= x1 && y >= y0 && y <= y1) {
                if n < cap {
                    *out.add(n) = st.id;
                }
                n += 1;
            }
        }
        n
    })
}

#[no_mangle]
pub extern "C" fn fc_set_max_fill_area(a: f64) {
    with(|s| s.doc.max_fill_area = a);
}

/// Re-resolve every fill against the current arrangement (call after each edit).
#[no_mangle]
pub extern "C" fn fc_resolve() {
    with_all(|l| {
        let cur = l.cur;
        resolve_layer(l, cur)
    });
}

/// Resolve every layer whose fills use the current layer's regions (call after editing it).
/// Returns how many there were; their ids via `fc_dependents`.
#[no_mangle]
pub extern "C" fn fc_resolve_dependents() -> u32 {
    with_all(|l| {
        let deps = dependents(l, l.cur);
        for &d in &deps {
            resolve_layer(l, d);
        }
        deps.len() as u32
    })
}

/// Fills of the current layer use the regions of layer `src` (0 = its own strokes).
#[no_mangle]
pub extern "C" fn fc_set_fill_source(src: u32) {
    with(|s| s.source = src);
}

#[no_mangle]
pub extern "C" fn fc_counts(out: *mut f64) {
    with(|s| {
        let a = s.doc.arr();
        let v = [s.doc.strokes().len() as f64, a.edge_count() as f64, a.face_count() as f64, s.doc.fills.len() as f64];
        unsafe { std::ptr::copy_nonoverlapping(v.as_ptr(), out, v.len()) };
    });
}

/// Serialize the drawable scene; returns a pointer to f64s, length via `fc_scene_len`.
///
/// Layout: `[n_strokes, n_fills, n_gaps, n_open]`, then
/// * each stroke: `id, rgb, width, n, x0, y0, …` (flattened)
/// * each fill (z order): `id, rgb, state (0 active, 1 dormant, 2 shadowed), seed_x, seed_y, n_polys,` then per polygon `n, x0, y0, …`
/// * each gap edge: `x1, y1, x2, y2`
/// * each open end: `x, y`
///
/// `strokes` = 0 skips the stroke section (n_strokes = 0) when only fills changed.
#[no_mangle]
pub extern "C" fn fc_scene(strokes: u32) -> *const f64 {
    with_fills(|s, src| {
        let State { doc, scene: o, states, .. } = s;
        let arr = doc.arr();
        let farr = src.unwrap_or(arr);
        o.clear();
        o.extend([0.0; 4]);
        if strokes != 0 {
            for st in doc.strokes() {
                let f = st.flatten();
                o.extend([st.id as f64, unhex(&st.color), st.width, f.len() as f64]);
                for ((x, y), _) in f {
                    o.extend([x, y]);
                }
            }
            o[0] = doc.strokes().len() as f64;
        }
        let mut order: Vec<usize> = (0..doc.fills.len()).collect();
        order.sort_by_key(|&i| doc.fills[i].z);
        for i in order {
            let fill = &doc.fills[i];
            let st = states.iter().find(|(id, _)| *id == fill.id).map(|x| x.1).unwrap_or(FillState::Dormant);
            let code = match st {
                FillState::Active { .. } => 0.0,
                FillState::Dormant => 1.0,
                FillState::Shadowed { .. } => 2.0,
            };
            o.extend([fill.id as f64, unhex(&fill.color), code, fill.seed.0, fill.seed.1]);
            if let FillState::Active { face } = st {
                let polys = farr.face_polys(face);
                o.push(polys.len() as f64);
                for p in polys {
                    o.push(p.len() as f64);
                    for (x, y) in p {
                        o.extend([x, y]);
                    }
                }
            } else {
                o.push(0.0);
            }
        }
        o[1] = doc.fills.len() as f64;
        let mut gaps = 0;
        for e in arr.edges.iter().filter(|e| e.alive && e.is_gap()) {
            let (a, b) = (arr.verts[e.a].to_f(), arr.verts[e.b].to_f());
            o.extend([a.0, a.1, b.0, b.1]);
            gaps += 1;
        }
        o[2] = gaps as f64;
        let open = arr.open_vertices();
        for &v in &open {
            let (x, y) = arr.verts[v].to_f();
            o.extend([x, y]);
        }
        o[3] = open.len() as f64;
        o.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn fc_scene_len() -> usize {
    with(|s| s.scene.len())
}

// ───────────── save / open ─────────────
//
// A saved layer is its strokes (control points + style) and its fills (colour, z, seed, side
// hints, interior samples). No region geometry is stored: regions are rebuilt from the strokes
// on open and fills re-find theirs from their anchors.

/// Serialize the current layer for saving; returns a pointer to f64s (length `fc_scene_len`).
///
/// Layout: `[n_strokes, n_fills, source]`, then
/// * each stroke: `id, rgb, width, smooth, n, x0, y0, …` (control points)
/// * each fill: `id, rgb, z, area, seed_x, seed_y, n_hints, (stroke, t, left)…, n_samples, (x, y)…`
#[no_mangle]
pub extern "C" fn fc_dump() -> *const f64 {
    with(|s| {
        let State { doc, scene: o, source, .. } = s;
        o.clear();
        o.extend([doc.strokes().len() as f64, doc.fills.len() as f64, *source as f64]);
        for st in doc.strokes() {
            o.extend([st.id as f64, unhex(&st.color), st.width, st.smooth as u32 as f64, st.pts.len() as f64]);
            for &(x, y) in &st.pts {
                o.extend([x, y]);
            }
        }
        for f in &doc.fills {
            o.extend([f.id as f64, unhex(&f.color), f.z as f64, f.area, f.seed.0, f.seed.1, f.hints.len() as f64]);
            for h in &f.hints {
                o.extend([h.stroke as f64, h.t as f64, h.left as u32 as f64]);
            }
            o.push(f.samples.len() as f64);
            for &(x, y) in &f.samples {
                o.extend([x, y]);
            }
        }
        o.as_ptr()
    })
}

/// Replace the current layer's strokes with saved ones (ids kept) and build once.
/// `meta` = per stroke `id, rgb, width, smooth, n` (5 f64s); `pts` = all control points.
#[no_mangle]
pub unsafe extern "C" fn fc_load_layer_strokes(meta: *const f64, n_strokes: usize, pts: *const f64) {
    let meta = std::slice::from_raw_parts(meta, 5 * n_strokes);
    let mut off = 0usize;
    let mut strokes = Vec::with_capacity(n_strokes);
    for m in meta.chunks_exact(5) {
        let n = m[4] as usize;
        let p = std::slice::from_raw_parts(pts.add(2 * off), 2 * n).chunks_exact(2).map(|c| (c[0], c[1])).collect();
        off += n;
        strokes.push(Stroke { id: m[0] as u32, pts: p, color: hex(m[1] as u32), width: m[2], smooth: m[3] != 0.0 });
    }
    with(|s| s.doc.load_strokes(strokes));
}

/// Insert a saved fill into the current layer. `hints` = (stroke, t, left) triples.
#[no_mangle]
pub unsafe extern "C" fn fc_insert_fill(
    id: u32,
    rgb: u32,
    z: i32,
    area: f64,
    seed_x: f64,
    seed_y: f64,
    hints: *const f64,
    n_hints: usize,
    samples: *const f64,
    n_samples: usize,
) {
    let hints = std::slice::from_raw_parts(hints, 3 * n_hints)
        .chunks_exact(3)
        .map(|h| SideHint { stroke: h[0] as u32, t: h[1] as f32, left: h[2] != 0.0 })
        .collect();
    let samples = std::slice::from_raw_parts(samples, 2 * n_samples).chunks_exact(2).map(|c| (c[0], c[1])).collect();
    with(|s| s.doc.insert_fill(Fill { id, color: hex(rgb), seed: (seed_x, seed_y), hints, samples, area, z }));
}

// ───────────── regions for pixel tools ─────────────

/// Polygons (outer boundary + holes) of the closed region at (x, y) in the current layer's
/// arrangement, for the paint bucket's "fill regions from" mode. Writes
/// `[n_polys, (n, x0, y0, …)…]` to the buffer read via `fc_scene_len`; returns the number of
/// polygons, 0 if the point is not in a fillable region (open or too large).
#[no_mangle]
pub extern "C" fn fc_region_at(x: f64, y: f64) -> u32 {
    with(|s| {
        let arr = s.doc.arr();
        let face = arr.locate_f((x, y));
        s.scene.clear();
        if face == 0 || arr.face_area(face) > s.doc.max_fill_area {
            s.scene.push(0.0);
            return 0;
        }
        let polys = arr.face_polys(face);
        s.scene.push(polys.len() as f64);
        for p in &polys {
            s.scene.push(p.len() as f64);
            for &(px, py) in p {
                s.scene.extend([px, py]);
            }
        }
        polys.len() as u32
    })
}

/// Pointer to the buffer last written by `fc_region_at` / `fc_dump` / `fc_scene`.
#[no_mangle]
pub extern "C" fn fc_buffer() -> *const f64 {
    with(|s| s.scene.as_ptr())
}
