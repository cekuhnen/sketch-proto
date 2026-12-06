# Live region fill engine: design v0.1

*Draft of 2026-11-28: the design the fillcore spike in `src/` was built from. Some parts are built, some are still plans; the [README](../README.md) records what the spike actually does and how fast it is.*

---

## 0. Goal

The user draws loose vector strokes that overlap, cross and leave small gaps. They tap inside an area and it fills. When they move, reshape, restyle or delete strokes, **the fills stay sensible**. This must handle tens of thousands of strokes on an iPad-class device.

### Two design rules
- **A fill is stored as a seed point plus a few side hints** (§2), never as a list of the contours or segments around it. The face boundary is a throwaway cache, rebuilt from the strokes and never saved.
- **One persistent arrangement per fill group**, updated when strokes change, not when the user taps. A tap is a point-location query into a structure that already exists.

### Foundations
- Bentley & Ottmann (1979), segment intersection sweep.
- Hobby (1999) / Guibas & Marimont (1995), **snap rounding** for robust arrangements.
- Shewchuk (1997), **robust adaptive orientation predicates**.
- de Berg et al., doubly connected edge list (DCEL) and point location (textbook).
- Asente, Schuster & Pettit, *Dynamic Planar Map Illustration*, SIGGRAPH 2007.

---

## 1. Pipeline overview

```
 strokes (source of truth)          fill records (source of truth)
 ───────────────────────            ──────────────────────────────
 id, centerline, width,             id, color/paint, seed point,
 brush, layer, fillGroup            side hints, gap tolerance
        │                                     │
        ▼                                     │
 ┌──────────────────┐                         │
 │ 1. Flatten        │ adaptive polyline,      │
 │    (per stroke)   │ arc-length param t      │
 └────────┬─────────┘                         │
          ▼                                   │
 ┌──────────────────┐                         │
 │ 2. Snap + index   │ fixed-point grid,       │
 │                   │ tile hash (spatial)     │
 └────────┬─────────┘                         │
          ▼                                   │
 ┌──────────────────┐                         │
 │ 3. Arrangement    │ incremental DCEL,       │
 │    (cache)        │ snap-rounded            │
 └────────┬─────────┘                         │
          ▼                                   │
 ┌──────────────────┐                         │
 │ 4. Gap edges      │ invisible closers       │
 │    (cache)        │ endpoint→near geometry  │
 └────────┬─────────┘                         │
          ▼                                   ▼
 ┌──────────────────────────────────────────────┐
 │ 5. Resolve: each fill record → one face      │
 │    (point location + side-hint vote)          │
 └────────┬─────────────────────────────────────┘
          ▼
 ┌──────────────────┐
 │ 6. Tessellate +   │ face polygon → triangles,
 │    render         │ drawn under the ink
 └──────────────────┘
```

**Only the strokes and the fill records are saved.** Stages 1–4 and 6 are **derived caches**: deterministic, rebuildable, and never written to the file.

---

## 2. Data model

### 2.1 Stroke
```rust
struct Stroke {
    id: StrokeId,              // stable, never reused
    samples: Vec<Sample>,      // x, y, pressure, tilt, time (raw input, kept)
    centerline: Spline,        // smoothed curve fit (Catmull-Rom / cubic) from samples
    width: WidthProfile,       // width(t) from pressure + brush
    brush: BrushRef, color: Rgba,
    layer: LayerId,
    fill_group: FillGroupId,   // which strokes act as boundaries together
    closes_fills: bool,        // e.g. a shading stroke can opt out of being a boundary
}
```
- The **boundary is the centerline**. The fill extends to the centerline and the ink is drawn on top, so there is never a hairline gap between fill and line. An option later: boundary = inner edge of the ink (offset by width(t)/2).
- A **fill group** is a set of layers whose strokes bound each other's fills. By default it is one line-art layer, and the user can link more.

### 2.2 Fill record: three modes

**Mode S, "Seed" (default):**
```rust
struct Fill {
    id: FillId,
    paint: Paint,                 // solid / gradient / texture, with its own transform
    seed: Point,                  // where the user tapped (canvas units)
    hints: SmallVec<[SideHint; 4]>,
    gap_tol: f32,                 // canvas units, captured from screen px at tap time
    z: i32,                       // order among fills in the group
}
struct SideHint { stroke: StrokeId, t: f32, side: Side /*Left|Right*/ }
```
- **Seed:** where the user tapped. On every rebuild we find the face that contains the seed.
- **Side hints:** up to 4 *sample points* (not a boundary description). Each says "the stroke nearest the seed, at parameter t, on this side". They let a fill **follow a face that moved away from its seed** (§5). They are a sparse anchor, deliberately **not** a list of the face's contours or segments.
- **Not stored:** face boundaries, contour lists, segment lists, polygons.

**Mode P, "Paint-by-sides".** Every stroke parameter interval stores a left/right paint label, and a face's paint comes from its boundary labels. Kept behind a feature flag (not built).

**Mode R, "Baked."** "Rasterize fill" freezes a face into a raster fill layer (pixels plus mask) and the fill stops following edits. Users of raster apps already expect it.

---

## 3. Arrangement (stage 1–3)

### 3.1 Flattening
- Turn each spline into a polyline with an **adaptive chord tolerance** of 0.05 canvas units at the maximum supported zoom. Keep, for each vertex, its parameter `t` along the stroke.
- Cache per stroke, keyed by a hash of its geometry. Restyling (color, brush, width) **does not** invalidate the arrangement. Only geometry edits do.

### 3.2 Robust numerics
- Canvas coordinates use **fixed point**: i32 on a 1/64-unit grid. That covers about ±33 million units, enough for an "infinite" canvas, with chunk offsets beyond that.
- **Snap rounding:** round every intersection to the grid and reroute segments through the "hot pixels" they cross (Hobby/Guibas–Marimont). This guarantees a valid planar graph despite floating-point error.
- Orientation tests use **Shewchuk adaptive predicates**, or are exact on i64 from the fixed-point coordinates.

### 3.3 Spatial index
- A **uniform tile hash** (tile = 256 units). Each tile lists the segments that cross it. It is cheap to update incrementally. Use an R-tree for queries over stroke bounding boxes.

### 3.4 Incremental half-edge structure (DCEL)
- **Vertices:** stroke endpoints, snapped intersection points, and gap-edge endpoints.
- **Edges:** maximal pieces of one stroke between two vertices. Each records `(stroke_id, t0, t1)`, so any edge can be traced back to its stroke.
- **Faces:** cycles of half-edges. Each face caches its area, bounding box, signed winding, holes (inner cycles) and its parent face.

**Update on a stroke edit (add, delete or move one stroke S):**
1. Remove S's old edges. Merge any vertices left with degree 2 that came from S's intersections.
2. Find candidate segments for S's new polyline through the tile hash. Compute intersections only against those, using a local sweep inside S's bounding box.
3. Split the affected edges, insert S's new edges, and re-link the half-edges around each touched vertex by sorting them by angle.
4. **Re-trace only the faces whose half-edges changed** (the "dirty" set). Faces elsewhere keep their IDs.
5. Re-run gap detection (§4) for open endpoints within `max_gap_tol` of S.
6. Mark the fill records whose cached face was dirty, and re-resolve those (§5).

Expected cost: about O((k + i) log n) per edit, where k is S's segment count and i its number of intersections. The update is driven by stroke edits over a persistent whole-group structure; a tap never builds a fresh planar map around the click point.

### 3.5 Threading
- Run the arrangement in a **worker** (a Web Worker with WASM in the browser, a background thread natively). The UI keeps drawing the previous tessellation until the new one arrives, typically in less than one frame for a single-stroke edit.
- Live drag (moving a stroke): throttle to one rebuild per frame and coalesce intermediate positions.

---

## 4. Gap closing

- An **open endpoint** is a stroke end at a vertex of degree 1.
- For each open endpoint, search within `gap_tol` for, in order of preference:
  1. another open endpoint (endpoint↔endpoint),
  2. the nearest point on another edge (endpoint↔segment),
  3. the stroke's own other end (to close a nearly closed loop).
- Insert an **invisible gap edge** flagged `kind = Gap`. It takes part in face tracing but is never drawn.
- **After edits**, re-check the gap edges near a changed stroke: keep each one that still closes a gap, delete the rest.
- Each fill has its own `gap_tol`, captured when the user taps. In the UI it is a screen-pixel slider (default 6 px) converted to canvas units at the current zoom. Faces are resolved with gap edges up to that fill's tolerance. To keep it cheap, quantize tolerances into 4 levels, each with its own set of gap edges.
- **Visual feedback:** when the fill tool is active, show red/orange dots on open endpoints, plus a ghost preview of the face under the cursor before the user taps.
- **Leak guard:** if the resolved face is the unbounded outer face, or has more than 50× the screen area, show "region isn't closed" with the open ends highlighted, and don't fill.

---

## 5. Resolving fills to faces (stage 5)

For each fill record F, run this after any rebuild that dirtied F's cached face:

1. **Point location:** find face A that contains `F.seed`, using a tile lookup and then a ray-crossing test on candidate faces.
2. **Hint vote:** for each side hint (stroke, t, side), look up the edge that now carries stroke parameter t and take the face on that side. Call these faces H₁…Hₙ.
3. **Decide:**
   - If A agrees with the majority of the hints → use A. This is the common case: small edits.
   - If the hints agree on face B ≠ A (the face moved away from the seed, for example when the user dragged the whole outline) → use B and **move the seed** into B's interior (pole of inaccessibility) and refresh the hints. The fill follows the shape.
   - If the hints disagree → A wins, with the hint majority as tie-break.
   - Face **split** by a new stroke: F stays with the part that contains the seed. A user setting chooses whether the other part also inherits the paint (default: yes for splits). If so, it gets a cloned fill record.
   - Faces **merged** (a stroke deleted): if several fills resolve to the same face, the highest-z fill wins. The others are kept but **dormant**, so undo or redrawing the stroke brings them back.
   - **No bounded face** (the region opened up after an edit): the fill goes dormant and shows a small "broken fill" marker at its seed. It comes back if the region closes again.
4. Refresh the hints after every successful resolve. Pick up to 4 boundary points nearest the seed. These are a sample, never the full boundary.

### Undo/redo
- The arrangement is deterministic from (strokes, fills), so undo is just the inverse stroke or fill edit followed by an incremental rebuild. No cache snapshots are needed.

---

## 6. Rendering (stage 6)

- Face → polygon with holes (outer cycle plus inner cycles of hole faces that aren't the same fill) → **triangulation** (earcut or a similar tessellator) → one vertex buffer per fill.
- Drawing order within a fill group: **fills (by z) → strokes on top.** The fill reaches the centerline, so the ink covers the seam. Optionally inset the fill by 0.5 px to avoid AA bleed past thin strokes.
- **Paint types:** solid, linear/radial gradient, and texture, each with its own transform anchored to the fill, using the seed as origin. Gradients follow the shape when it moves.
- **Masks and clipping:** a fill face can act as a **clip mask** for a raster paint layer ("paint inside this region"). The mask is the face's triangles drawn into an alpha target, so the same geometry is reused. This is a key mixed-media feature.
- GPU path: tessellated triangles through wgpu, the same on WebGPU, Metal and Vulkan.

---

## 7. Mixed boundaries: fill against raster paint

Filling across paint *and* vector layers is a separate path:

1. Rasterize the fill group's vector strokes (at width) together with the alpha of the selected raster boundary layers, at the current view resolution or a capped resolution.
2. Run a **raster flood fill with gap closing**: a distance transform on the line mask, with gaps under `gap_tol` treated as closed. Published approach: Fourey et al., *A Fast and Efficient Semi-guided Algorithm for Flat Coloring Line-arts* (the method GIMP uses).
3. The result is a **raster fill (Mode R)**, optionally traced back to a polygon (marching squares plus simplification) for crisp output.
4. These fills don't follow later edits automatically. The UI offers a manual **"Refill"** button that reruns the fill at the stored seed.

---

## 8. Performance budget

| Scenario | Target |
|---|---|
| Add or move 1 stroke, 30k-stroke document | ≤ 4 ms arrangement update + ≤ 2 ms re-tessellation (worker) |
| Tap-to-fill (face already in the arrangement) | ≤ 1 ms point location + tessellation of one face |
| Open a 30k-stroke document (full rebuild) | ≤ 1.5 s, shown progressively by tile |
| Memory | ≤ 150 B per segment in the arrangement |

Scaling notes: a full Bentley–Ottmann rebuild of a whole group is O((n + i) log n). Do it once on load, using several cores by splitting into tiles and stitching the boundaries. After that, everything is incremental.

---

## 9. Testing strategy

- **Invariants after every operation:** Euler's formula for planar graphs (V − E + F = 1 + C), every half-edge has a twin and a next, face areas add up to the bounding area, and no edge crosses another in the snapped integer geometry.
- **Raster oracle:** for random scenes, compare vector face membership with a high-resolution raster flood fill at 10k random probe points. Disagreements are allowed only within 1 px of a line.
- **Fuzzing:** random stroke add/move/delete/undo sequences, including adversarial input: collinear overlaps, strokes that touch at their endpoints, self-intersecting scribbles, zero-length strokes, and coordinates at the grid limit.
- **Edit-stability suite:** hand-authored scenes (for example a comic panel with 200 flats) plus scripted edits, with a check that each fill lands on the expected face.
- **Benchmarks** in CI on fixed 1k, 10k and 30k-stroke documents.

---

## 10. Where each component comes from

| Component | Basis |
|---|---|
| Segment intersection sweep | Bentley & Ottmann 1979 |
| Snap rounding | Hobby 1999; Guibas & Marimont 1995 |
| Robust predicates | Shewchuk 1997 |
| DCEL / point location | Standard textbook (de Berg et al.) |
| Incremental, edit-driven, whole-group arrangement | Own design |
| Gap edges re-derived after edits | Own implementation (§4) |
| Seed + sparse side-hint resolution (Mode S) | Own design |
| Raster gap-closing flood fill | Fourey et al. (GIMP line-art fill) |
| Triangulation | earcut-style ear clipping |

---

## 11. Spike plan (2–3 weeks)

1. **Days 1–3:** Rust crate `fillcore`: fixed-point types, flattening, a tile hash, and a **full** (non-incremental) snap-rounded arrangement. Unit tests and the Euler invariant.
2. **Days 4–6:** point location, face polygons, earcut tessellation. Build to WASM with a minimal Canvas2D/WebGPU viewer: draw with the mouse or pen, tap to fill.
3. **Days 7–9:** gap edges with the tolerance slider, open-end dots, and the leak guard.
4. **Days 10–13:** **incremental updates** (dirty faces) and the Mode S resolver (seed + hints, split/merge/dormant rules). Live drag of a stroke with fills that follow it.
5. **Days 14–15:** benchmarks at 1k/10k/30k strokes on desktop and on an iPad in Safari. Write up the findings and a go/no-go for the full engine.

**Exit criteria:** on a 10k-stroke drawing, editing one stroke keeps 100% of the fills on the expected faces in the edit-stability suite, with an update of 8 ms or less on an M-series iPad in Safari.
