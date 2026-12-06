//! Persistent, incrementally updated planar arrangement (half-edge structure).
//!
//! Half-edge `h` of edge `e` is `2e` (a→b) or `2e+1` (b→a); `twin(h) = h ^ 1`.
//! The face of a half-edge lies on its LEFT. Bounded faces are traced CCW
//! (positive signed area). Every connected component also has exactly one
//! non-positive cycle — its outer boundary — which is a hole of the face that
//! encloses the component (or of the infinite face 0).
//!
//! Everything goes through one operation, [`Arrangement::edit`]: remove stroke
//! sources from edges and insert new segments. It planarizes only the new
//! geometry against a persistent edge index, rewires half-edges at the touched
//! vertices only, retraces only the cycles through them and patches the face /
//! hole bookkeeping. A full build is one big edit on an empty arrangement.
//! This is driven by stroke edits over the whole layer group — never a planar
//! map built around a click point.

use crate::geom::*;
use crate::grid::{CellIndex, Grid};
use std::collections::{HashMap, HashSet};

/// Stroke id used for invisible gap-closing edges.
pub const GAP: u32 = u32::MAX;
const NONE: usize = usize::MAX;

const SNAP_THR2: f64 = 1.0; // vertices within 1 grid unit of a segment get snapped onto it
const REUSE_R2: i128 = 2; // crossings within ~1.4 grid units of an endpoint reuse it
const TINY_L2: i128 = 8; // segments up to ~2.8 grid units long weld instead of split
const MAX_PASSES: usize = 24;
const EDGE_CELL: i64 = 4096; // 64 canvas units
const FACE_CELL: i64 = 16384; // 256 canvas units

/// Where a piece of geometry came from: stroke id and stroke parameter at each end.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Src {
    pub stroke: u32,
    pub ta: f32,
    pub tb: f32,
}

impl Src {
    fn flipped(self) -> Src {
        Src { stroke: self.stroke, ta: self.tb, tb: self.ta }
    }
    fn at(self, u: f32) -> f32 {
        self.ta + (self.tb - self.ta) * u
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Seg {
    pub a: P,
    pub b: P,
    pub src: Src,
}

/// A segment waiting to be inserted (may carry several overlapping sources).
#[derive(Clone, Debug)]
pub struct Pending {
    pub a: P,
    pub b: P,
    pub srcs: Vec<Src>,
}

impl From<Seg> for Pending {
    fn from(s: Seg) -> Pending {
        Pending { a: s.a, b: s.b, srcs: vec![s.src] }
    }
}

#[derive(Clone, Debug)]
pub struct Edge {
    pub a: usize,
    pub b: usize,
    /// All sources of this edge, each oriented so `ta` is at vertex `a`.
    pub srcs: Vec<Src>,
    pub alive: bool,
}

impl Edge {
    pub fn is_gap(&self) -> bool {
        self.srcs.iter().all(|s| s.stroke == GAP)
    }
}

#[derive(Clone, Debug)]
pub struct Cycle {
    pub alive: bool,
    pub start: usize,
    pub len: usize,
    /// Twice the signed area.
    pub area2: i128,
    pub bbox: BBox,
    pub face: usize,
    /// For outer boundaries (area2 ≤ 0): a point just left of the leftmost vertex,
    /// in doubled coordinates. It is outside the component and in its enclosing face.
    pub rep: (i64, i64),
}

#[derive(Clone, Debug, Default)]
pub struct Face {
    pub alive: bool,
    pub outer: Option<usize>,
    pub holes: Vec<usize>,
}

#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub passes: usize,
    pub converged: bool,
    pub cycles_killed: usize,
    pub cycles_traced: usize,
    pub halfedges_walked: usize,
}

#[derive(Clone)]
pub struct Arrangement {
    pub verts: Vec<P>,
    /// Outgoing half-edges per vertex, sorted CCW by angle (empty = dead vertex).
    pub out: Vec<Vec<usize>>,
    pub edges: Vec<Edge>,
    pub next: Vec<usize>,
    pub cyc_of: Vec<usize>,
    pub cycles: Vec<Cycle>,
    pub faces: Vec<Face>,
    pub stroke_edges: HashMap<u32, Vec<usize>>,
    /// Stats of the most recent edit.
    pub stats: Stats,
    vmap: HashMap<P, usize>,
    ekey: HashMap<(usize, usize), usize>,
    free_verts: Vec<usize>,
    free_edges: Vec<usize>,
    free_cycles: Vec<usize>,
    free_faces: Vec<usize>,
    edge_index: CellIndex,
    face_index: CellIndex,
    hole_index: CellIndex,
}

/// Interaction of two segments: split points for each and point welds.
fn interact(s: (P, P), t: (P, P), sp: &mut Vec<P>, tp: &mut Vec<P>, welds: &mut Vec<(P, P)>) -> bool {
    if let Some(mut p) = proper_crossing(s.0, s.1, t.0, t.1) {
        // Reuse an endpoint when the rounded crossing lands next to it,
        // instead of minting a near-duplicate vertex (prevents split creep).
        if let Some(&q) = [s.0, s.1, t.0, t.1].iter().min_by_key(|&&q| len2(p, q)) {
            if len2(p, q) <= REUSE_R2 {
                p = q;
            }
        }
        let mut any = false;
        if p != s.0 && p != s.1 {
            sp.push(p);
            any = true;
        }
        if p != t.0 && p != t.1 {
            tp.push(p);
            any = true;
        }
        return any;
    }
    let mut any = false;
    for (seg, others, dst) in [(s, [t.0, t.1], &mut *sp), (t, [s.0, s.1], &mut *tp)] {
        for p in others {
            if !near_interior(seg.0, seg.1, p, SNAP_THR2) {
                continue;
            }
            any = true;
            if len2(seg.0, seg.1) <= TINY_L2 {
                // Sub-pixel segment: splitting would only reshuffle pixel corners
                // forever. Weld p onto the nearest endpoint instead.
                let q = if len2(p, seg.0) <= len2(p, seg.1) { seg.0 } else { seg.1 };
                welds.push((p, q));
            } else {
                dst.push(p);
            }
        }
    }
    any
}

/// Split a pending segment at the given points (sorted along it).
fn split_pending(p: Pending, pts: &mut Vec<P>, out: &mut Vec<Pending>) {
    pts.sort_by_key(|&q| dot(p.a, p.b, q));
    pts.dedup();
    let l2 = len2(p.a, p.b) as f64;
    let (mut prev, mut uprev) = (p.a, 0.0f32);
    for &q in pts.iter() {
        if q == prev || q == p.b {
            continue;
        }
        let u = (dot(p.a, p.b, q) as f64 / l2).clamp(0.0, 1.0) as f32;
        out.push(Pending { a: prev, b: q, srcs: p.srcs.iter().map(|s| Src { stroke: s.stroke, ta: s.at(uprev), tb: s.at(u) }).collect() });
        prev = q;
        uprev = u;
    }
    if prev != p.b {
        out.push(Pending { a: prev, b: p.b, srcs: p.srcs.iter().map(|s| Src { stroke: s.stroke, ta: s.at(uprev), tb: s.tb }).collect() });
    }
}

fn weld_rep(m: &mut HashMap<P, P>, p: P) -> P {
    let mut r = p;
    while let Some(&q) = m.get(&r) {
        if q == r {
            break;
        }
        r = q;
    }
    if r != p {
        m.insert(p, r);
    }
    r
}

fn rep_cell(rep: (i64, i64)) -> BBox {
    let p = P::new(rep.0.div_euclid(2), rep.1.div_euclid(2));
    BBox::of(p, p)
}

/// Build an arrangement from scratch (one big edit on an empty arrangement).
pub fn build(segs: Vec<Seg>) -> Arrangement {
    let mut arr = Arrangement::new();
    arr.edit(&[], segs.into_iter().map(Pending::from).collect());
    arr
}

impl Default for Arrangement {
    fn default() -> Self {
        Self::new()
    }
}

impl Arrangement {
    pub fn new() -> Arrangement {
        Arrangement {
            verts: vec![],
            out: vec![],
            edges: vec![],
            next: vec![],
            cyc_of: vec![],
            cycles: vec![],
            faces: vec![Face { alive: true, outer: None, holes: vec![] }],
            stroke_edges: HashMap::new(),
            stats: Stats::default(),
            vmap: HashMap::new(),
            ekey: HashMap::new(),
            free_verts: vec![],
            free_edges: vec![],
            free_cycles: vec![],
            free_faces: vec![],
            edge_index: CellIndex::new(EDGE_CELL),
            face_index: CellIndex::new(FACE_CELL),
            hole_index: CellIndex::new(FACE_CELL),
        }
    }

    // ───────────────────────── basic accessors ─────────────────────────

    #[inline]
    pub fn origin(&self, h: usize) -> usize {
        if h & 1 == 0 {
            self.edges[h >> 1].a
        } else {
            self.edges[h >> 1].b
        }
    }
    #[inline]
    pub fn dest(&self, h: usize) -> usize {
        self.origin(h ^ 1)
    }
    #[inline]
    pub fn face_of(&self, h: usize) -> usize {
        self.cycles[self.cyc_of[h]].face
    }

    pub fn alive_edges(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.edges.len()).filter(move |&e| self.edges[e].alive)
    }
    pub fn vertex_count(&self) -> usize {
        self.out.iter().filter(|o| !o.is_empty()).count()
    }
    pub fn edge_count(&self) -> usize {
        self.edges.iter().filter(|e| e.alive).count()
    }
    pub fn face_count(&self) -> usize {
        self.faces.iter().filter(|f| f.alive).count()
    }
    /// Alive bounded faces.
    pub fn bounded_faces(&self) -> impl Iterator<Item = usize> + '_ {
        (1..self.faces.len()).filter(move |&f| self.faces[f].alive)
    }

    pub fn cycle_halfedges(&self, c: usize) -> impl Iterator<Item = usize> + '_ {
        let cyc = &self.cycles[c];
        let mut h = cyc.start;
        (0..cyc.len).map(move |_| {
            let cur = h;
            h = self.next[h];
            cur
        })
    }

    pub fn cycle_segments(&self, c: usize) -> impl Iterator<Item = (P, P)> + '_ {
        self.cycle_halfedges(c).map(move |h| (self.verts[self.origin(h)], self.verts[self.dest(h)]))
    }

    /// All boundary cycles of a face (outer first, then holes).
    pub fn face_cycles(&self, f: usize) -> Vec<usize> {
        let face = &self.faces[f];
        face.outer.iter().copied().chain(face.holes.iter().copied()).collect()
    }

    /// Net area of a bounded face in canvas units² (outer minus holes). Infinite face → ∞.
    pub fn face_area(&self, f: usize) -> f64 {
        let face = &self.faces[f];
        let Some(o) = face.outer else { return f64::INFINITY };
        let a2 = self.cycles[o].area2 + face.holes.iter().map(|&h| self.cycles[h].area2).sum::<i128>();
        a2 as f64 / 2.0 / (SCALE * SCALE)
    }

    /// Winding number of cycle c around a point given in doubled coordinates.
    fn winding2(&self, c: usize, x2: i64, y2: i64) -> i32 {
        let dbl = |p: P| P::new(p.x * 2, p.y * 2);
        winding(self.cycle_segments(c).map(|(a, b)| (dbl(a), dbl(b))), P::new(x2, y2))
    }

    /// Face containing a point in doubled coordinates: the smallest positive cycle around it.
    fn locate2(&self, x2: i64, y2: i64) -> usize {
        let cell_pt = P::new(x2.div_euclid(2), y2.div_euclid(2));
        let mut cands: Vec<(i128, usize)> = self
            .face_index
            .at(cell_pt)
            .iter()
            .map(|&c| c as usize)
            .filter(|&c| {
                let b = &self.cycles[c].bbox;
                2 * b.min.x <= x2 && x2 <= 2 * b.max.x && 2 * b.min.y <= y2 && y2 <= 2 * b.max.y
            })
            .map(|c| (self.cycles[c].area2, c))
            .collect();
        cands.sort_unstable();
        for (_, c) in cands {
            if self.winding2(c, x2, y2) != 0 {
                return self.cycles[c].face;
            }
        }
        0
    }

    pub fn locate(&self, p: P) -> usize {
        self.locate2(p.x * 2, p.y * 2)
    }

    pub fn locate_f(&self, p: (f64, f64)) -> usize {
        self.locate(P::from_f(p.0, p.1))
    }

    /// Face boundary as polygons in canvas units (outer first, then holes). Use even-odd fill.
    pub fn face_polys(&self, f: usize) -> Vec<Vec<(f64, f64)>> {
        self.face_cycles(f)
            .into_iter()
            .map(|c| self.cycle_halfedges(c).map(|h| self.verts[self.origin(h)].to_f()).collect())
            .collect()
    }

    /// A point well inside face f (widest horizontal span over several scanlines).
    pub fn interior_point(&self, f: usize) -> Option<(f64, f64)> {
        let polys = self.face_polys(f);
        let (mut y0, mut y1) = (f64::INFINITY, f64::NEG_INFINITY);
        for p in polys.first()? {
            y0 = y0.min(p.1);
            y1 = y1.max(p.1);
        }
        let mut spans: Vec<(f64, f64, f64)> = Vec::new();
        for k in 1..16 {
            let y = y0 + (y1 - y0) * (k as f64 / 16.0) + (y1 - y0) * 1.234e-7;
            let mut xs: Vec<f64> = Vec::new();
            for poly in &polys {
                for i in 0..poly.len() {
                    let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
                    if (a.1 <= y) != (b.1 <= y) {
                        xs.push(a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0));
                    }
                }
            }
            xs.sort_by(|a, b| a.total_cmp(b));
            for pair in xs.chunks_exact(2) {
                spans.push((pair[1] - pair[0], (pair[0] + pair[1]) / 2.0, y));
            }
        }
        spans.sort_by(|a, b| b.0.total_cmp(&a.0));
        spans.into_iter().map(|(_, x, y)| (x, y)).find(|&p| self.locate_f(p) == f)
    }

    /// A vertex is open when exactly one non-gap edge meets it (a loose stroke end).
    pub fn is_open(&self, v: usize) -> bool {
        let mut n = 0;
        for &h in &self.out[v] {
            if !self.edges[h >> 1].is_gap() {
                n += 1;
                if n > 1 {
                    return false;
                }
            }
        }
        n == 1
    }

    pub fn open_vertices(&self) -> Vec<usize> {
        (0..self.verts.len()).filter(|&v| self.is_open(v)).collect()
    }

    /// Alive edges whose (1-unit expanded) box may overlap `b`.
    pub fn query_edges(&self, b: &BBox, out: &mut Vec<u32>) {
        self.edge_index.query(b, out);
        out.retain(|&e| self.edges[e as usize].alive);
    }

    pub fn has_gap_edge(&self, p: P, q: P) -> bool {
        let (Some(&a), Some(&b)) = (self.vmap.get(&p), self.vmap.get(&q)) else { return false };
        let key = if a < b { (a, b) } else { (b, a) };
        self.ekey.get(&key).is_some_and(|&e| self.edges[e].srcs.iter().any(|s| s.stroke == GAP))
    }

    /// Gap edges with an endpoint inside `b`, as removal requests for [`Arrangement::edit`].
    pub fn gap_edges_touching(&self, b: &BBox) -> Vec<(usize, u32)> {
        let mut c = Vec::new();
        self.query_edges(b, &mut c);
        c.into_iter()
            .map(|e| e as usize)
            .filter(|&e| {
                let ed = &self.edges[e];
                ed.srcs.iter().any(|s| s.stroke == GAP) && (b.contains(self.verts[ed.a]) || b.contains(self.verts[ed.b]))
            })
            .map(|e| (e, GAP))
            .collect()
    }

    /// Number of non-positive alive cycles (must equal number of components).
    pub fn outer_cycle_count(&self) -> usize {
        self.cycles.iter().filter(|c| c.alive && c.area2 <= 0).count()
    }

    /// Connected components among alive edges (recomputed; for checks and stats).
    pub fn count_components(&self) -> usize {
        let mut uf: Vec<usize> = (0..self.verts.len()).collect();
        fn find(uf: &mut [usize], mut x: usize) -> usize {
            while uf[x] != x {
                uf[x] = uf[uf[x]];
                x = uf[x];
            }
            x
        }
        for e in self.alive_edges() {
            let (ra, rb) = (find(&mut uf, self.edges[e].a), find(&mut uf, self.edges[e].b));
            if ra != rb {
                uf[ra] = rb;
            }
        }
        let mut roots = HashSet::new();
        for v in 0..self.verts.len() {
            if !self.out[v].is_empty() {
                roots.insert(find(&mut uf, v));
            }
        }
        roots.len()
    }

    /// Face that should contain outer-boundary cycle c, recomputed from scratch (for checks).
    pub fn expected_container(&self, c: usize) -> usize {
        let r = self.cycles[c].rep;
        self.locate2(r.0, r.1)
    }

    // ───────────────────────── the edit operation ─────────────────────────

    /// Remove `(edge, stroke)` sources and insert new segments, updating the
    /// arrangement locally. Edges left without sources are deleted.
    pub fn edit(&mut self, remove: &[(usize, u32)], add: Vec<Pending>) {
        let mut stats = Stats::default();
        let mut pulled: HashSet<usize> = HashSet::new();

        // 1. Source removal.
        for &(e, s) in remove {
            if !self.edges[e].alive {
                continue;
            }
            self.edges[e].srcs.retain(|x| x.stroke != s);
            if s != GAP {
                if let Some(v) = self.stroke_edges.get_mut(&s) {
                    v.retain(|&x| x != e);
                    if v.is_empty() {
                        self.stroke_edges.remove(&s);
                    }
                }
            }
            if self.edges[e].srcs.is_empty() {
                pulled.insert(e);
            }
        }

        // 2. Planarize the new geometry against what stays.
        let pend = self.plan(add, &mut pulled, &mut stats);
        if pulled.is_empty() && pend.is_empty() {
            stats.converged = true;
            self.stats = stats;
            return;
        }

        // 3. Touched existing vertices.
        let mut touched: HashSet<usize> = HashSet::new();
        for &e in &pulled {
            touched.insert(self.edges[e].a);
            touched.insert(self.edges[e].b);
        }
        for p in &pend {
            for q in [p.a, p.b] {
                if let Some(&v) = self.vmap.get(&q) {
                    touched.insert(v);
                }
            }
        }

        // 4. Cycles through touched vertices die; remember their surviving half-edges.
        let mut killed: Vec<usize> = Vec::new();
        let mut kset: HashSet<usize> = HashSet::new();
        for &v in &touched {
            for &h in &self.out[v] {
                let c = self.cyc_of[h ^ 1];
                if c != NONE && kset.insert(c) {
                    killed.push(c);
                }
            }
        }
        let mut members: Vec<usize> = Vec::new();
        for &c in &killed {
            let hs: Vec<usize> = self.cycle_halfedges(c).collect();
            stats.halfedges_walked += hs.len();
            members.extend(hs.into_iter().filter(|h| !pulled.contains(&(h >> 1))));
        }
        let mut orphans: Vec<usize> = Vec::new();
        for &c in &killed {
            self.kill_cycle(c, &mut orphans);
        }
        orphans.retain(|&c| self.cycles[c].alive);
        stats.cycles_killed = killed.len();

        // 5. Remove pulled edges.
        for &e in &pulled {
            self.remove_edge(e);
        }

        // 6. Insert planarized segments.
        let mut newh: Vec<usize> = Vec::new();
        for p in pend {
            let a = self.vertex(p.a);
            let b = self.vertex(p.b);
            touched.insert(a);
            touched.insert(b);
            let (key, srcs): ((usize, usize), Vec<Src>) =
                if a < b { ((a, b), p.srcs) } else { ((b, a), p.srcs.into_iter().map(Src::flipped).collect()) };
            if let Some(&e) = self.ekey.get(&key) {
                // Overlaps an existing edge: just add sources, topology unchanged.
                for s in srcs {
                    if s.stroke != GAP {
                        let v = self.stroke_edges.entry(s.stroke).or_default();
                        if !v.contains(&e) {
                            v.push(e);
                        }
                    }
                    self.edges[e].srcs.push(s);
                }
                continue;
            }
            let e = self.alloc_edge(key.0, key.1, srcs);
            newh.push(2 * e);
            newh.push(2 * e + 1);
        }

        // 7. Re-sort outgoing half-edges and rewire `next` at touched vertices.
        for &v in &touched {
            if self.out[v].is_empty() {
                self.free_vertex(v);
                continue;
            }
            self.sort_out(v);
            let list = &self.out[v];
            let n = list.len();
            for i in 0..n {
                self.next[list[i] ^ 1] = list[(i + n - 1) % n];
            }
        }

        // 8. Retrace affected cycles.
        for &h in members.iter().chain(newh.iter()) {
            self.cyc_of[h] = NONE;
        }
        let mut new_cycles = Vec::new();
        for &h in members.iter().chain(newh.iter()) {
            if self.cyc_of[h] == NONE {
                let c = self.trace(h);
                stats.halfedges_walked += self.cycles[c].len;
                new_cycles.push(c);
            }
        }
        stats.cycles_traced = new_cycles.len();

        // 9. Faces and holes.
        self.finish(&new_cycles, orphans);
        self.stats = stats;
    }

    /// Iterated split / snap / weld of pending segments against each other and
    /// against the existing (non-pulled) edges. Existing edges that must change
    /// are pulled out of the arrangement and re-enter as pending pieces.
    fn plan(&self, mut pend: Vec<Pending>, pulled: &mut HashSet<usize>, stats: &mut Stats) -> Vec<Pending> {
        pend.retain(|p| p.a != p.b);
        let mut fresh = vec![true; pend.len()];
        let mut cand: Vec<u32> = Vec::new();
        let mut scratch: Vec<P> = Vec::new();
        for pass in 0..MAX_PASSES {
            stats.passes = pass + 1;
            let n = pend.len();
            let bbs: Vec<BBox> = pend.iter().map(|s| BBox::of(s.a, s.b).expand(1)).collect();
            let mut sp: Vec<Vec<P>> = vec![Vec::new(); n];
            let mut se: HashMap<usize, Vec<P>> = HashMap::new();
            let mut welds: Vec<(P, P)> = Vec::new();
            let mut any = false;

            // Pending × existing edges.
            if !self.edge_index.is_empty() {
                for i in 0..n {
                    if !fresh[i] {
                        continue;
                    }
                    self.edge_index.query(&bbs[i], &mut cand);
                    for &e in &cand {
                        let e = e as usize;
                        let ed = &self.edges[e];
                        if !ed.alive || pulled.contains(&e) {
                            continue;
                        }
                        let (ea, eb) = (self.verts[ed.a], self.verts[ed.b]);
                        if bbs[i].intersect(&BBox::of(ea, eb).expand(1)).is_none() {
                            continue;
                        }
                        scratch.clear();
                        if interact((pend[i].a, pend[i].b), (ea, eb), &mut sp[i], &mut scratch, &mut welds) {
                            any = true;
                            if !scratch.is_empty() {
                                se.entry(e).or_default().extend_from_slice(&scratch);
                            }
                        }
                    }
                }
            }

            // Pending × pending.
            let mean_len = pend.iter().map(|s| (len2(s.a, s.b) as f64).sqrt()).sum::<f64>() / n.max(1) as f64;
            let mut grid = Grid::new(((mean_len * 2.0) as i64).clamp(256, EDGE_CELL));
            for (i, b) in bbs.iter().enumerate() {
                grid.insert(i as u32, b);
            }
            for (cell, ids) in grid.iter() {
                for x in 0..ids.len() {
                    for y in (x + 1)..ids.len() {
                        let (i, j) = (ids[x] as usize, ids[y] as usize);
                        if !fresh[i] && !fresh[j] {
                            continue;
                        }
                        let Some(ov) = bbs[i].intersect(&bbs[j]) else { continue };
                        // Each pair is handled once: in the cell holding the overlap's min corner.
                        if grid.cell_of(ov.min) != *cell {
                            continue;
                        }
                        let (s, t) = ((pend[i].a, pend[i].b), (pend[j].a, pend[j].b));
                        let (mut a, mut b) = (std::mem::take(&mut sp[i]), std::mem::take(&mut sp[j]));
                        any |= interact(s, t, &mut a, &mut b, &mut welds);
                        sp[i] = a;
                        sp[j] = b;
                    }
                }
            }

            if !any {
                stats.converged = true;
                return pend;
            }
            if std::env::var_os("FILLCORE_TRACE").is_some() {
                eprintln!(
                    "pass {pass}: {n} pending, {} pending split, {} existing split, {} welds",
                    sp.iter().filter(|s| !s.is_empty()).count(),
                    se.len(),
                    welds.len()
                );
            }

            // Welds (union-find over points, smallest point is the representative).
            let mut wmap: HashMap<P, P> = HashMap::new();
            for &(p, q) in &welds {
                let (rp, rq) = (weld_rep(&mut wmap, p), weld_rep(&mut wmap, q));
                if rp != rq {
                    let (lo, hi) = if rp < rq { (rp, rq) } else { (rq, rp) };
                    wmap.insert(hi, lo);
                }
            }
            // Existing edges at welded-away vertices must move too.
            let keys: Vec<P> = wmap.keys().copied().collect();
            for p in keys {
                if weld_rep(&mut wmap, p) == p {
                    continue;
                }
                if let Some(&v) = self.vmap.get(&p) {
                    for &h in &self.out[v] {
                        let e = h >> 1;
                        if !pulled.contains(&e) {
                            se.entry(e).or_default();
                        }
                    }
                }
            }

            let mut next_pend: Vec<Pending> = Vec::with_capacity(n + n / 4);
            let mut next_fresh: Vec<bool> = Vec::with_capacity(n + n / 4);
            for (e, mut pts) in se {
                if !pulled.insert(e) {
                    continue;
                }
                let ed = &self.edges[e];
                let pe = Pending { a: self.verts[ed.a], b: self.verts[ed.b], srcs: ed.srcs.clone() };
                split_pending(pe, &mut pts, &mut next_pend);
                next_fresh.resize(next_pend.len(), true);
            }
            for (i, p) in pend.into_iter().enumerate() {
                if sp[i].is_empty() {
                    next_pend.push(p);
                    next_fresh.push(false);
                } else {
                    let mut pts = std::mem::take(&mut sp[i]);
                    split_pending(p, &mut pts, &mut next_pend);
                    next_fresh.resize(next_pend.len(), true);
                }
            }
            if !wmap.is_empty() {
                for (k, p) in next_pend.iter_mut().enumerate() {
                    let (a, b) = (weld_rep(&mut wmap, p.a), weld_rep(&mut wmap, p.b));
                    if a != p.a || b != p.b {
                        p.a = a;
                        p.b = b;
                        next_fresh[k] = true;
                    }
                }
            }
            let (mut kp, mut kf) = (Vec::with_capacity(next_pend.len()), Vec::with_capacity(next_pend.len()));
            for (p, f) in next_pend.into_iter().zip(next_fresh) {
                if p.a != p.b {
                    kp.push(p);
                    kf.push(f);
                }
            }
            pend = kp;
            fresh = kf;
        }
        pend
    }

    // ───────────────────────── internals ─────────────────────────

    fn vertex(&mut self, p: P) -> usize {
        if let Some(&v) = self.vmap.get(&p) {
            return v;
        }
        let v = if let Some(v) = self.free_verts.pop() {
            self.verts[v] = p;
            self.out[v].clear();
            v
        } else {
            self.verts.push(p);
            self.out.push(Vec::new());
            self.verts.len() - 1
        };
        self.vmap.insert(p, v);
        v
    }

    fn free_vertex(&mut self, v: usize) {
        if self.vmap.get(&self.verts[v]) == Some(&v) {
            self.vmap.remove(&self.verts[v]);
            self.free_verts.push(v);
        }
    }

    fn alloc_edge(&mut self, a: usize, b: usize, srcs: Vec<Src>) -> usize {
        let e = if let Some(e) = self.free_edges.pop() {
            self.edges[e] = Edge { a, b, srcs, alive: true };
            e
        } else {
            self.edges.push(Edge { a, b, srcs, alive: true });
            self.edges.len() - 1
        };
        if self.next.len() < 2 * self.edges.len() {
            self.next.resize(2 * self.edges.len(), NONE);
            self.cyc_of.resize(2 * self.edges.len(), NONE);
        }
        self.next[2 * e] = NONE;
        self.next[2 * e + 1] = NONE;
        self.cyc_of[2 * e] = NONE;
        self.cyc_of[2 * e + 1] = NONE;
        self.out[a].push(2 * e);
        self.out[b].push(2 * e + 1);
        self.ekey.insert((a, b), e);
        for i in 0..self.edges[e].srcs.len() {
            let s = self.edges[e].srcs[i].stroke;
            if s != GAP {
                let v = self.stroke_edges.entry(s).or_default();
                if !v.contains(&e) {
                    v.push(e);
                }
            }
        }
        let bb = BBox::of(self.verts[a], self.verts[b]).expand(1);
        self.edge_index.insert(e as u32, &bb);
        e
    }

    fn remove_edge(&mut self, e: usize) {
        let (a, b) = (self.edges[e].a, self.edges[e].b);
        let bb = BBox::of(self.verts[a], self.verts[b]).expand(1);
        self.edge_index.remove(e as u32, &bb);
        self.out[a].retain(|&h| h != 2 * e);
        self.out[b].retain(|&h| h != 2 * e + 1);
        self.ekey.remove(&(a, b));
        let strokes: Vec<u32> = self.edges[e].srcs.iter().map(|s| s.stroke).filter(|&s| s != GAP).collect();
        for s in strokes {
            if let Some(v) = self.stroke_edges.get_mut(&s) {
                v.retain(|&x| x != e);
                if v.is_empty() {
                    self.stroke_edges.remove(&s);
                }
            }
        }
        self.edges[e].alive = false;
        self.edges[e].srcs.clear();
        self.cyc_of[2 * e] = NONE;
        self.cyc_of[2 * e + 1] = NONE;
        self.free_edges.push(e);
    }

    fn sort_out(&mut self, v: usize) {
        let mut list = std::mem::take(&mut self.out[v]);
        let o = self.verts[v];
        let dir = |h: usize| {
            let d = self.verts[self.dest(h)];
            (d.x - o.x, d.y - o.y)
        };
        let half = |(x, y): (i64, i64)| if y > 0 || (y == 0 && x > 0) { 0 } else { 1 };
        list.sort_by(|&u, &w| {
            let (du, dw) = (dir(u), dir(w));
            half(du).cmp(&half(dw)).then_with(|| {
                let c = du.0 as i128 * dw.1 as i128 - du.1 as i128 * dw.0 as i128;
                0.cmp(&c)
            })
        });
        self.out[v] = list;
    }

    fn trace(&mut self, h0: usize) -> usize {
        let c = if let Some(c) = self.free_cycles.pop() {
            c
        } else {
            self.cycles.push(Cycle { alive: false, start: 0, len: 0, area2: 0, bbox: BBox::EMPTY, face: 0, rep: (0, 0) });
            self.cycles.len() - 1
        };
        let (mut area2, mut len, mut bbox) = (0i128, 0usize, BBox::EMPTY);
        let mut h = h0;
        loop {
            debug_assert_eq!(self.cyc_of[h], NONE, "retrace walked into an unaffected cycle");
            self.cyc_of[h] = c;
            let (p, q) = (self.verts[self.origin(h)], self.verts[self.dest(h)]);
            area2 += cross0(p, q);
            bbox.add(p);
            len += 1;
            h = self.next[h];
            if h == h0 {
                break;
            }
        }
        self.cycles[c] = Cycle { alive: true, start: h0, len, area2, bbox, face: 0, rep: (0, 0) };
        c
    }

    fn kill_cycle(&mut self, c: usize, orphans: &mut Vec<usize>) {
        let (area2, bbox, face, rep) = {
            let cy = &self.cycles[c];
            (cy.area2, cy.bbox, cy.face, cy.rep)
        };
        if area2 > 0 {
            self.face_index.remove(c as u32, &bbox);
            orphans.append(&mut self.faces[face].holes);
            self.faces[face] = Face::default();
            self.free_faces.push(face);
        } else {
            self.hole_index.remove(c as u32, &rep_cell(rep));
            self.faces[face].holes.retain(|&x| x != c);
        }
        self.cycles[c].alive = false;
        self.free_cycles.push(c);
    }

    fn alloc_face(&mut self, outer: usize) -> usize {
        let f = Face { alive: true, outer: Some(outer), holes: vec![] };
        if let Some(i) = self.free_faces.pop() {
            self.faces[i] = f;
            i
        } else {
            self.faces.push(f);
            self.faces.len() - 1
        }
    }

    fn rep_of(&self, c: usize) -> (i64, i64) {
        let mut best = P::new(i64::MAX, i64::MAX);
        for h in self.cycle_halfedges(c) {
            let p = self.verts[self.origin(h)];
            if (p.x, p.y) < (best.x, best.y) {
                best = p;
            }
        }
        (2 * best.x - 1, 2 * best.y)
    }

    fn set_hole(&mut self, c: usize, f: usize) {
        self.cycles[c].face = f;
        self.faces[f].holes.push(c);
    }

    /// Create faces for new positive cycles, place new / orphaned outer boundaries,
    /// and move untouched holes into new faces that now enclose them.
    fn finish(&mut self, new_cycles: &[usize], orphans: Vec<usize>) {
        let mut pos: Vec<usize> = Vec::new();
        let mut to_place: Vec<usize> = orphans;
        for &c in new_cycles {
            if self.cycles[c].area2 > 0 {
                let f = self.alloc_face(c);
                self.cycles[c].face = f;
                let bb = self.cycles[c].bbox;
                self.face_index.insert(c as u32, &bb);
                pos.push(c);
            } else {
                let rep = self.rep_of(c);
                self.cycles[c].rep = rep;
                self.hole_index.insert(c as u32, &rep_cell(rep));
                to_place.push(c);
            }
        }
        let placed: HashSet<usize> = to_place.iter().copied().collect();
        for c in to_place {
            let r = self.cycles[c].rep;
            let f = self.locate2(r.0, r.1);
            self.set_hole(c, f);
        }
        // Untouched holes that a new (smaller) face now encloses.
        pos.sort_by_key(|&c| std::cmp::Reverse(self.cycles[c].area2));
        let mut cand: Vec<u32> = Vec::new();
        for c in pos {
            let bb = self.cycles[c].bbox.expand(1);
            self.hole_index.query(&bb, &mut cand);
            for &h in &cand {
                let h = h as usize;
                if placed.contains(&h) || !self.cycles[h].alive {
                    continue;
                }
                let cur = self.cycles[h].face;
                let cur_area = match self.faces[cur].outer {
                    Some(o) => self.cycles[o].area2,
                    None => i128::MAX,
                };
                if cur_area <= self.cycles[c].area2 {
                    continue;
                }
                let r = self.cycles[h].rep;
                if self.winding2(c, r.0, r.1) != 0 {
                    self.faces[cur].holes.retain(|&x| x != h);
                    let f = self.cycles[c].face;
                    self.set_hole(h, f);
                }
            }
        }
    }
}
