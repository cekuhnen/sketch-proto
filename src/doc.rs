//! Document model: strokes and fills are the only saved state.
//! The arrangement is a derived cache, kept current incrementally on every edit
//! (and rebuilt from scratch on load or after changing the gap tolerance).
//!
//! Fill storage is Mode S (docs/FILL_ENGINE.md §2.2): a seed point plus up to four
//! sparse side hints. No face boundary, contour or segment list is persisted.

use crate::arrangement::{build, Arrangement, Pending, Seg, Src, GAP};
use crate::gaps::find_gaps;
use crate::geom::*;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub struct Stroke {
    pub id: u32,
    /// Control points (canvas units).
    pub pts: Vec<(f64, f64)>,
    pub color: String,
    pub width: f64,
    /// Catmull-Rom smoothing through the control points (pen input) vs. straight polyline.
    pub smooth: bool,
}

impl Stroke {
    /// Flatten to a polyline with arc-length parameter t ∈ [0, 1].
    pub fn flatten(&self) -> Vec<((f64, f64), f32)> {
        let p = &self.pts;
        if p.len() < 2 {
            return vec![];
        }
        let mut pts: Vec<(f64, f64)> = Vec::new();
        if self.smooth {
            // Closed (first point = last): the spline wraps round, so there is no corner where it closes.
            let n = p.len();
            let closed = n >= 4 && ((p[0].0 - p[n - 1].0).powi(2) + (p[0].1 - p[n - 1].1).powi(2)).sqrt() < 1e-3;
            for i in 0..n - 1 {
                let p0 = if i > 0 { p[i - 1] } else if closed { p[n - 2] } else { p[0] };
                let (p1, p2) = (p[i], p[i + 1]);
                let p3 = if i + 2 < n { p[i + 2] } else if closed { p[1] } else { p[n - 1] };
                let len = ((p2.0 - p1.0).powi(2) + (p2.1 - p1.1).powi(2)).sqrt();
                let steps = ((len / 2.0).ceil() as usize).max(1);
                for k in 0..steps {
                    let u = k as f64 / steps as f64;
                    let (u2, u3) = (u * u, u * u * u);
                    let f = |a: f64, b: f64, c: f64, d: f64| {
                        0.5 * (2.0 * b + (-a + c) * u + (2.0 * a - 5.0 * b + 4.0 * c - d) * u2
                            + (-a + 3.0 * b - 3.0 * c + d) * u3)
                    };
                    pts.push((f(p0.0, p1.0, p2.0, p3.0), f(p0.1, p1.1, p2.1, p3.1)));
                }
            }
        } else {
            pts.extend_from_slice(&p[..p.len() - 1]);
        }
        pts.push(*p.last().unwrap());
        let mut acc = vec![0.0f64; pts.len()];
        for i in 1..pts.len() {
            let (a, b) = (pts[i - 1], pts[i]);
            acc[i] = acc[i - 1] + ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
        }
        let total = acc.last().copied().unwrap_or(0.0).max(1e-12);
        pts.into_iter().zip(acc).map(|(q, d)| (q, (d / total) as f32)).collect()
    }

    pub fn segments(&self) -> Vec<Seg> {
        polyline_segments(self.id, &self.flatten())
    }
}

/// Segments for a flattened polyline.
pub fn polyline_segments(stroke: u32, pts: &[((f64, f64), f32)]) -> Vec<Seg> {
    pts.windows(2)
        .map(|w| Seg {
            a: P::from_f(w[0].0 .0, w[0].0 .1),
            b: P::from_f(w[1].0 .0, w[1].0 .1),
            src: Src { stroke, ta: w[0].1, tb: w[1].1 },
        })
        .collect()
}

/// A sparse anchor: "the face on this side of stroke `stroke` at parameter `t`".
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SideHint {
    pub stroke: u32,
    pub t: f32,
    pub left: bool,
}

#[derive(Clone, Debug)]
pub struct Fill {
    pub id: u32,
    pub color: String,
    pub seed: (f64, f64),
    pub hints: Vec<SideHint>,
    /// Up to `SAMPLES` points spread over the region's interior (spatial anchor). They are
    /// re-derived only when some stop landing in the fill's region, so steady-state cost is
    /// one point location each.
    pub samples: Vec<(f64, f64)>,
    /// Area of the region the last time this fill was visible (tie-break in conflicts).
    pub area: f64,
    pub z: i32,
}

/// Interior samples per fill.
pub const SAMPLES: usize = 9;
/// Shortest longest-step `translate_strokes` takes before re-resolving fills (canvas units);
/// bigger fills allow bigger steps (`Document::track_step`).
pub const MAX_TRACK_STEP: f64 = 8.0;
/// Side hints per fill (spread around the boundary: nearest boundary point to each sample).
pub const HINTS: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FillState {
    /// Rendered into this face of the current arrangement.
    Active { face: usize },
    /// Region open, missing or oversized — kept, shows a "broken fill" marker.
    Dormant,
    /// Same face as a fill with higher z; kept so undo/redraw restores it.
    Shadowed { by: u32 },
}

#[derive(Debug, PartialEq, Eq)]
pub enum FillError {
    NotClosed,
    TooLarge,
}

pub struct Document {
    strokes: Vec<Stroke>,
    pub fills: Vec<Fill>,
    gap_tol: f64,
    /// Leak guard: faces larger than this (canvas units²) are not filled.
    pub max_fill_area: f64,
    next_id: u32,
    arr: Arrangement,
}

impl Default for Document {
    fn default() -> Self {
        Document { strokes: vec![], fills: vec![], gap_tol: 4.0, max_fill_area: 1e9, next_id: 1, arr: Arrangement::new() }
    }
}

fn fillable(arr: &Arrangement, max_area: f64, face: usize) -> Result<(), FillError> {
    if face == 0 {
        return Err(FillError::NotClosed);
    }
    if arr.face_area(face) > max_area {
        return Err(FillError::TooLarge);
    }
    Ok(())
}

impl Document {
    pub fn new() -> Document {
        Document::default()
    }

    /// The live arrangement (always consistent with the strokes).
    pub fn arr(&self) -> &Arrangement {
        &self.arr
    }
    pub fn strokes(&self) -> &[Stroke] {
        &self.strokes
    }
    pub fn stroke(&self, id: u32) -> Option<&Stroke> {
        self.strokes.iter().find(|s| s.id == id)
    }
    pub fn gap_tol(&self) -> f64 {
        self.gap_tol
    }

    /// Gap tolerance in canvas units (the UI converts from screen px). Rebuilds.
    pub fn set_gap_tol(&mut self, tol: f64) {
        self.gap_tol = tol;
        self.rebuild();
    }

    pub fn segments(&self) -> Vec<Seg> {
        self.strokes.iter().flat_map(|s| s.segments()).collect()
    }

    /// A fresh arrangement built from scratch (load / compaction / test oracle).
    pub fn build_fresh(&self) -> Arrangement {
        let mut arr = build(self.segments());
        let gaps = find_gaps(&arr, self.gap_tol, None);
        if !gaps.is_empty() {
            arr.edit(&[], gaps.into_iter().map(Pending::from).collect());
        }
        arr
    }

    pub fn rebuild(&mut self) {
        self.arr = self.build_fresh();
    }

    // ─────────────── loading (file open) ───────────────

    /// Replace all strokes with `strokes` (ids kept) and build the arrangement once from
    /// scratch, like opening a file. Fills are kept; call `insert_fill` and `resolve` after.
    pub fn load_strokes(&mut self, strokes: Vec<Stroke>) {
        self.next_id = self.next_id.max(strokes.iter().map(|s| s.id + 1).max().unwrap_or(1));
        self.strokes = strokes;
        self.rebuild();
    }

    /// Insert a saved fill (id, colour, anchors, z) as is. Its anchors are re-checked by the
    /// next `resolve`; nothing about the region's shape is stored.
    pub fn insert_fill(&mut self, f: Fill) {
        self.next_id = self.next_id.max(f.id + 1);
        self.fills.retain(|x| x.id != f.id);
        self.fills.push(f);
    }

    // ─────────────── stroke edits (all incremental) ───────────────

    pub fn add_stroke(&mut self, pts: Vec<(f64, f64)>, color: &str, width: f64) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.replace_strokes(&[], vec![Stroke { id, pts, color: color.into(), width, smooth: true }]);
        id
    }

    /// Straight-segment stroke (shape tools, tests).
    pub fn add_polyline(&mut self, pts: Vec<(f64, f64)>, color: &str, width: f64) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        self.replace_strokes(&[], vec![Stroke { id, pts, color: color.into(), width, smooth: false }]);
        id
    }

    pub fn set_stroke_points(&mut self, id: u32, pts: Vec<(f64, f64)>) {
        let Some(mut s) = self.stroke(id).cloned() else { return };
        s.pts = pts;
        self.replace_strokes(&[id], vec![s]);
    }

    /// Apply `f` to every control point of the given strokes (move / transform tool).
    /// Translate strokes so fills track their regions (drag, nudge, undo of a move).
    ///
    /// Fills follow a region through a move by voting with interior samples and side hints
    /// (see `resolve`). That is reliable while each step is small compared to the region, so a
    /// long move of part of the drawing is split into steps of at most `MAX_TRACK_STEP` units
    /// with a resolve after each (at most 32 steps). Moving every stroke at once needs no
    /// splitting: all side hints agree.
    pub fn translate_strokes(&mut self, ids: &[u32], dx: f64, dy: f64) {
        let len = (dx * dx + dy * dy).sqrt();
        let partial = ids.len() < self.strokes.len();
        let n = if partial && !self.fills.is_empty() { ((len / self.track_step()).ceil() as usize).clamp(1, 32) } else { 1 };
        for k in 0..n {
            // Exact total: step k moves from k/n to (k+1)/n of the way.
            let (f0, f1) = (k as f64 / n as f64, (k + 1) as f64 / n as f64);
            let (sx, sy) = (dx * (f1 - f0), dy * (f1 - f0));
            self.transform_strokes(ids, |p| (p.0 + sx, p.1 + sy));
            if k + 1 < n {
                self.resolve();
            }
        }
    }

    /// The longest tracking step for this document's fills: a tenth of the narrowest fill's width
    /// (its region's area over the spread of its interior samples, a long thin region counting
    /// as thin), never less than `MAX_TRACK_STEP`. Each step is then small next to every region,
    /// so a fill's samples keep voting for its own region, while big regions need far fewer
    /// resolves than fixed `MAX_TRACK_STEP` steps (each a full resolve: dragging a curve that
    /// bounds a large fill took up to 32 of them per pointer move). Fills with no samples (not
    /// visible) don't count.
    pub fn track_step(&self) -> f64 {
        let mut w = f64::INFINITY;
        for f in &self.fills {
            if f.samples.len() < 2 || !(f.area.abs() > 0.0) {
                continue;
            }
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for &(x, y) in &f.samples {
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
            let a = f.area.abs();
            let spread = (x1 - x0).hypot(y1 - y0).max(a.sqrt());
            w = w.min(a / spread);
        }
        if w.is_finite() { (0.1 * w).max(MAX_TRACK_STEP) } else { MAX_TRACK_STEP }
    }

    pub fn transform_strokes(&mut self, ids: &[u32], f: impl Fn((f64, f64)) -> (f64, f64)) {
        // A repeated id would otherwise be cloned twice and come back as two strokes.
        let mut ids = ids.to_vec();
        ids.sort_unstable();
        ids.dedup();
        let new: Vec<Stroke> = ids
            .iter()
            .filter_map(|&id| self.stroke(id).cloned())
            .map(|mut s| {
                s.pts = s.pts.iter().map(|&p| f(p)).collect();
                s
            })
            .collect();
        self.replace_strokes(&ids, new);
    }

    pub fn remove_stroke(&mut self, id: u32) -> Option<Stroke> {
        let s = self.stroke(id).cloned()?;
        self.replace_strokes(&[id], vec![]);
        Some(s)
    }

    /// Change a stroke's color and width. Style is not geometry, so the arrangement and
    /// fills are untouched (this is SketchBook Designer's "edit stroke type" without handles).
    pub fn set_stroke_style(&mut self, id: u32, color: &str, width: f64) -> bool {
        match self.strokes.iter_mut().find(|s| s.id == id) {
            Some(s) => {
                s.color = color.into();
                s.width = width;
                true
            }
            None => false,
        }
    }

    /// A fresh stroke id (for pieces created by trim / split / cut).
    pub fn alloc_id(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        id
    }

    /// Make sure future ids don't collide with `id` (strokes inserted with a given id).
    pub fn reserve_id(&mut self, id: u32) {
        self.next_id = self.next_id.max(id + 1);
    }

    /// Largest control-point displacement between the strokes and `targets` (same ids, same
    /// point counts; others don't count).
    pub fn morph_distance(&self, targets: &[Stroke]) -> f64 {
        let mut d: f64 = 0.0;
        for t in targets {
            if let Some(s) = self.stroke(t.id) {
                if s.pts.len() == t.pts.len() {
                    for (a, b) in s.pts.iter().zip(&t.pts) {
                        d = d.max(((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt());
                    }
                }
            }
        }
        d
    }

    /// Change strokes to new geometry so fills track their regions: rotate, scale, deform,
    /// smooth, and the undo of all of these. Each target replaces the stroke with its id.
    /// Like `translate_strokes`, the change is split into steps where no control point moves
    /// more than `MAX_TRACK_STEP` (at most 32), with a resolve after each, by interpolating
    /// control points; targets with a different point count change in the last step.
    pub fn morph_strokes(&mut self, targets: Vec<Stroke>) {
        let n = if self.fills.is_empty() { 1 } else { ((self.morph_distance(&targets) / self.track_step()).ceil() as usize).clamp(1, 32) };
        let from: Vec<Stroke> = targets.iter().filter_map(|t| self.stroke(t.id).cloned()).collect();
        for k in 1..n {
            self.set_strokes(morph_at(&from, &targets, k as f64 / n as f64));
            self.resolve();
        }
        self.set_strokes(targets);
    }

    /// Replace strokes by id with the given ones in one incremental edit.
    pub fn set_strokes(&mut self, add: Vec<Stroke>) {
        let ids: Vec<u32> = add.iter().map(|s| s.id).collect();
        for &id in &ids {
            self.reserve_id(id);
        }
        self.replace_strokes(&ids, add);
    }

    /// Re-insert a previously removed stroke with its original id (undo).
    /// Change only the drawing order (back to front): the listed strokes in that order, then any not listed, as they
    /// were. Geometry, regions and fills don't depend on it.
    pub fn reorder_strokes(&mut self, order: &[u32]) {
        let pos: HashMap<u32, usize> = order.iter().enumerate().map(|(i, &id)| (id, i)).collect();
        self.strokes.sort_by_key(|s| pos.get(&s.id).copied().unwrap_or(usize::MAX));
    }
    /// Where a stroke is in the drawing order (0 = at the back).
    pub fn stroke_index(&self, id: u32) -> Option<usize> {
        self.strokes.iter().position(|s| s.id == id)
    }

    pub fn insert_stroke(&mut self, s: Stroke) {
        self.next_id = self.next_id.max(s.id + 1);
        self.replace_strokes(&[s.id], vec![s]);
    }

    /// The single incremental edit primitive: remove some strokes, add others,
    /// then re-derive gap edges only around the changed geometry.
    pub fn replace_strokes(&mut self, remove: &[u32], add: Vec<Stroke>) {
        let mut bb = BBox::EMPTY;
        let mut removal: Vec<(usize, u32)> = Vec::new();
        for &id in remove {
            if let Some(es) = self.arr.stroke_edges.get(&id) {
                for &e in es {
                    let ed = &self.arr.edges[e];
                    bb.add(self.arr.verts[ed.a]);
                    bb.add(self.arr.verts[ed.b]);
                    removal.push((e, id));
                }
            }
        }
        let mut pend: Vec<Pending> = Vec::new();
        for s in &add {
            for seg in s.segments() {
                bb.add(seg.a);
                bb.add(seg.b);
                pend.push(seg.into());
            }
        }
        // The drawing order: a stroke put back with the id it had (moved, reshaped, restyled) keeps its place, so
        // what was in front stays in front; new strokes go on top.
        let mut keep: HashMap<u32, Stroke> = HashMap::new();
        let mut rest: Vec<Stroke> = Vec::new();
        for s in add {
            if remove.contains(&s.id) && !keep.contains_key(&s.id) && self.strokes.iter().any(|o| o.id == s.id) {
                keep.insert(s.id, s);
            } else {
                rest.push(s);
            }
        }
        let old = std::mem::take(&mut self.strokes);
        for o in old {
            if remove.contains(&o.id) {
                if let Some(n) = keep.remove(&o.id) {
                    self.strokes.push(n);
                }
            } else {
                self.strokes.push(o);
            }
        }
        self.strokes.extend(rest);
        if bb == BBox::EMPTY {
            return;
        }

        // Gap edges depend on geometry within a few tolerances of their open end:
        // drop those near the change and re-derive them (see gaps.rs).
        let tol_g = (self.gap_tol * SCALE).ceil() as i64;
        if tol_g > 0 {
            let r1 = bb.expand(5 * tol_g);
            removal.extend(self.arr.gap_edges_touching(&r1));
        }
        self.arr.edit(&removal, pend);
        if tol_g > 0 {
            let r2 = bb.expand(6 * tol_g);
            let gaps = find_gaps(&self.arr, self.gap_tol, Some(r2));
            if !gaps.is_empty() {
                self.arr.edit(&[], gaps.into_iter().map(Pending::from).collect());
            }
        }
    }

    // ─────────────── fills ───────────────

    /// Tap-to-fill. Returns the new fill id.
    pub fn add_fill(&mut self, seed: (f64, f64), color: &str) -> Result<u32, FillError> {
        let arr = std::mem::take(&mut self.arr);
        let r = self.add_fill_from(&arr, seed, color);
        self.arr = arr;
        r
    }

    /// Tap-to-fill against the regions of another arrangement (e.g. a line-art layer), while
    /// the fill itself belongs to this document (a colour layer). Resolve such fills with
    /// `resolve_from` on the same arrangement.
    pub fn add_fill_from(&mut self, arr: &Arrangement, seed: (f64, f64), color: &str) -> Result<u32, FillError> {
        let face = arr.locate_f(seed);
        fillable(arr, self.max_fill_area, face)?;
        let id = self.next_id;
        self.next_id += 1;
        let z = self.fills.iter().map(|f| f.z).max().unwrap_or(0) + 1;
        let samples = capture_samples(arr, face, seed);
        let hints = capture_hints(arr, face, &samples);
        let area = arr.face_area(face);
        self.fills.push(Fill { id, color: color.into(), seed, hints, samples, area, z });
        Ok(id)
    }

    /// Re-resolve every fill against this document's own arrangement.
    pub fn resolve(&mut self) -> Vec<(u32, FillState)> {
        resolve_fills(&mut self.fills, &self.arr, self.max_fill_area)
    }

    /// Re-resolve every fill against another arrangement (fills created with `add_fill_from`).
    pub fn resolve_from(&mut self, arr: &Arrangement) -> Vec<(u32, FillState)> {
        resolve_fills(&mut self.fills, arr, self.max_fill_area)
    }
}

/// Re-resolve every fill against the current arrangement (docs/FILL_ENGINE.md §5).
/// Moves seeds when the hints show a face moved away, refreshes hints.
/// Strokes part of the way (`t` ∈ [0, 1]) from `from` to `to`, matched by id: control points
/// are interpolated where the counts agree; otherwise the stroke keeps its `from` shape.
pub fn morph_at(from: &[Stroke], to: &[Stroke], t: f64) -> Vec<Stroke> {
    to.iter()
        .map(|b| match from.iter().find(|a| a.id == b.id) {
            Some(a) if a.pts.len() == b.pts.len() => {
                let mut s = b.clone();
                s.pts = a.pts.iter().zip(&b.pts).map(|(p, q)| (p.0 + (q.0 - p.0) * t, p.1 + (q.1 - p.1) * t)).collect();
                s
            }
            Some(a) => a.clone(),
            None => b.clone(),
        })
        .collect()
}

pub fn resolve_fills(fills: &mut [Fill], arr: &Arrangement, max_area: f64) -> Vec<(u32, FillState)> {
    // Pass 1: every fill proposes a face with a claim score, without touching its anchors.
    //
    // Two independent anchors vote (face 0, the open outside, never wins):
    // * samples are fixed in space: they follow the region through small and medium moves
    //   of one of its strokes (live drags), where side hints split between faces;
    // * side hints ride on strokes: they follow the region when the drawing moves as a
    //   whole and the samples all land outside.
    // Score = fraction of samples + fraction of hints (0..2). This replaces the earlier
    // "strict hint majority, else seed" rule, which a two-stroke region (a lens) could
    // never satisfy, so its fill fell back to a stale seed and merged with a neighbour.
    struct Claim {
        face: usize,
        score: f64,
        sample_faces: Vec<usize>,
        unanimous: bool,
    }
    let mut claims: Vec<Option<Claim>> = Vec::with_capacity(fills.len());
    for fill in fills.iter() {
        let sample_faces: Vec<usize> = fill.samples.iter().map(|&p| arr.locate_f(p)).collect();
        let hint_faces: Vec<usize> = fill.hints.iter().filter_map(|h| hint_face(arr, h)).collect();
        let mut score: HashMap<usize, f64> = HashMap::new();
        for &f in &sample_faces {
            *score.entry(f).or_default() += 1.0 / sample_faces.len() as f64;
        }
        for &f in &hint_faces {
            *score.entry(f).or_default() += 1.0 / hint_faces.len() as f64;
        }
        let best = score.iter().filter(|(&f, _)| f != 0).max_by(|a, b| a.1.total_cmp(b.1).then(b.0.cmp(a.0))).map(|(&f, &v)| (f, v));
        let (face, sc) = best.unwrap_or_else(|| (arr.locate_f(fill.seed), 0.0));
        if fillable(arr, max_area, face).is_err() {
            claims.push(None); // Dormant: region open, gone or oversized
            continue;
        }
        let unanimous = !sample_faces.is_empty()
            && sample_faces.iter().all(|&f| f == face)
            && hint_faces.len() == fill.hints.len()
            && hint_faces.iter().all(|&f| f == face);
        claims.push(Some(Claim { face, score: sc, sample_faces, unanimous }));
    }

    // Pass 2: one fill per face. The strongest claim wins. Near-equal claims are broken by
    // the size each fill's region had before: a region that shrank to nothing under a drag
    // (its samples all ended up in the neighbour) must not cover the neighbour, which keeps
    // its colour. Regions of similar size (a real merge, e.g. the stroke between two equal
    // regions was erased) go to the highest z as before.
    const TIE: f64 = 0.25;
    let mut owner: HashMap<usize, usize> = HashMap::new(); // face -> fill index
    for (i, c) in claims.iter().enumerate() {
        let Some(c) = c else { continue };
        match owner.get(&c.face) {
            None => {
                owner.insert(c.face, i);
            }
            Some(&j) => {
                let o = claims[j].as_ref().unwrap();
                let (fi, fj) = (&fills[i], &fills[j]);
                let better = if (c.score - o.score).abs() > TIE {
                    c.score > o.score
                } else if fi.area > 2.0 * fj.area || fj.area > 2.0 * fi.area {
                    fi.area > fj.area
                } else {
                    fi.z > fj.z
                };
                if better {
                    owner.insert(c.face, i);
                }
            }
        }
    }

    // Pass 3: winners refresh their anchors; losers and dormant fills keep theirs, so they
    // come back when their region reappears (undo, drag back, gap closed).
    let mut states: Vec<(u32, FillState)> = Vec::with_capacity(fills.len());
    for (i, (fill, claim)) in fills.iter_mut().zip(claims).enumerate() {
        let Some(c) = claim else {
            states.push((fill.id, FillState::Dormant));
            continue;
        };
        let win = owner[&c.face];
        if win != i {
            // `by` is filled in below once all ids are known.
            states.push((fill.id, FillState::Shadowed { by: win as u32 }));
            continue;
        }
        states.push((fill.id, FillState::Active { face: c.face }));
        fill.area = arr.face_area(c.face);
        if c.unanimous {
            continue; // nothing under this fill's anchors changed: keep them (cheap path)
        }
        if c.sample_faces.is_empty() || c.sample_faces.iter().any(|&f| f != c.face) {
            // The region moved or reshaped under some samples: re-spread them inside it.
            let seed = if arr.locate_f(fill.seed) == c.face {
                fill.seed
            } else {
                fill.samples
                    .iter()
                    .zip(&c.sample_faces)
                    .find(|(_, &f)| f == c.face)
                    .map(|(&p, _)| p)
                    .or_else(|| arr.interior_point(c.face))
                    .unwrap_or(fill.seed)
            };
            fill.seed = seed;
            fill.samples = capture_samples(arr, c.face, seed);
        }
        fill.hints = capture_hints(arr, c.face, &fill.samples);
    }
    let ids: Vec<u32> = fills.iter().map(|f| f.id).collect();
    for (_, st) in states.iter_mut() {
        if let FillState::Shadowed { by } = st {
            *by = ids[*by as usize];
        }
    }
    states
}

/// Up to `SAMPLES` points spread over the interior of `face`: the seed plus centres of a
/// grid over the face's bounding box that fall inside it (refined once for thin faces).
pub fn capture_samples(arr: &Arrangement, face: usize, seed: (f64, f64)) -> Vec<(f64, f64)> {
    let polys = arr.face_polys(face);
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for &(x, y) in polys.first().map(|p| p.as_slice()).unwrap_or(&[]) {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    let inside = |p: (f64, f64)| {
        let mut c = false;
        for poly in &polys {
            let n = poly.len();
            for i in 0..n {
                let (a, b) = (poly[i], poly[(i + 1) % n]);
                if (a.1 > p.1) != (b.1 > p.1) && p.0 < a.0 + (p.1 - a.1) / (b.1 - a.1) * (b.0 - a.0) {
                    c = !c;
                }
            }
        }
        c
    };
    let mut out = vec![seed];
    if !x0.is_finite() {
        return out;
    }
    for g in [5usize, 12] {
        let mut pts = vec![];
        for i in 0..g {
            for j in 0..g {
                let p = (x0 + (x1 - x0) * (i as f64 + 0.5) / g as f64, y0 + (y1 - y0) * (j as f64 + 0.5) / g as f64);
                if inside(p) {
                    pts.push(p);
                }
            }
        }
        if pts.len() >= SAMPLES - 1 || g == 12 {
            // Take an evenly strided subset so the samples cover the whole face.
            let k = pts.len().min(SAMPLES - 1);
            for m in 0..k {
                out.push(pts[m * pts.len() / k]);
            }
            break;
        }
    }
    out
}

/// Side hints spread around the boundary of `face`: for each anchor (sample) point, the
/// nearest boundary sample of every stroke on that boundary; at most `HINTS`, distinct.
pub fn capture_hints(arr: &Arrangement, face: usize, anchors: &[(f64, f64)]) -> Vec<SideHint> {
    // best[(anchor, stroke)] = (d2, hint)
    let mut best: HashMap<(usize, u32), (f64, SideHint)> = HashMap::new();
    for c in arr.face_cycles(face) {
        for h in arr.cycle_halfedges(c) {
            let e = &arr.edges[h >> 1];
            let (a, b) = (arr.verts[e.a].to_f(), arr.verts[e.b].to_f());
            for (k, &p) in anchors.iter().enumerate() {
                let (u, d2) = closest_on_seg(a, b, p);
                for s in &e.srcs {
                    if s.stroke == GAP {
                        continue;
                    }
                    // Half-edge h is a→b when even. The stroke runs a→b when tb > ta.
                    let forward = (h & 1 == 0) == (s.tb > s.ta);
                    let hint = SideHint { stroke: s.stroke, t: s.ta + (s.tb - s.ta) * u as f32, left: forward };
                    if best.get(&(k, s.stroke)).is_none_or(|(bd, _)| d2 < *bd) {
                        best.insert((k, s.stroke), (d2, hint));
                    }
                }
            }
        }
    }
    let mut v: Vec<(usize, f64, SideHint)> = best.into_iter().map(|((k, _), (d, h))| (k, d, h)).collect();
    // Round-robin over anchors (nearest first within each) so hints cover the whole boundary.
    v.sort_by(|x, y| x.0.cmp(&y.0).then(x.1.total_cmp(&y.1)).then(x.2.stroke.cmp(&y.2.stroke)));
    let mut per: Vec<Vec<SideHint>> = vec![vec![]; anchors.len()];
    for (k, _, h) in v {
        per[k].push(h);
    }
    let mut out: Vec<SideHint> = vec![];
    let mut round = 0;
    while out.len() < HINTS && per.iter().any(|p| round < p.len()) {
        for p in &per {
            if let Some(h) = p.get(round) {
                if out.len() < HINTS && !out.iter().any(|o| o.stroke == h.stroke && (o.t - h.t).abs() < 1e-4 && o.left == h.left) {
                    out.push(*h);
                }
            }
        }
        round += 1;
    }
    out
}

/// Face on the hinted side of the stroke at parameter t, if that stroke still exists.
pub fn hint_face(arr: &Arrangement, hint: &SideHint) -> Option<usize> {
    for &e in arr.stroke_edges.get(&hint.stroke)? {
        for s in &arr.edges[e].srcs {
            if s.stroke != hint.stroke {
                continue;
            }
            let (lo, hi) = if s.ta <= s.tb { (s.ta, s.tb) } else { (s.tb, s.ta) };
            if hint.t >= lo && hint.t <= hi && lo < hi {
                let fwd = if s.tb > s.ta { 2 * e } else { 2 * e + 1 };
                let h = if hint.left { fwd } else { fwd ^ 1 };
                return Some(arr.face_of(h));
            }
        }
    }
    None
}
