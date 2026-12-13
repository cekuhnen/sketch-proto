# Plan: measured perspective (rooms, cubes, floor grids, true lengths)

Status: on branch `measured-perspective`: phase 1 done (2026-12-12), phase 2 done (2026-12-12, readout and snapping), phase 3 done (2026-12-12: typed / fixed / re-typed Line lengths in perspective, perspective dimensions that keep their 3D ends and follow the camera, "Draw box as lines"; the Grid button parks the set-up while the grid is off). Not done: typed lengths for the Pen. Phase 4 started (2026-12-12): 3-point done (a tilt on the 2-point camera), several boxes done, the 3D underlay link done: phase 4 complete.

## Why

The grid menu already has 1-, 2- and 3-point perspective: free vanishing points, a horizon, rays, and Pen / Line locking onto VP directions (`drawBackdrop`, `gridDirs`, `cgrid.vp` in app.js). What it can't do is **scale**. The VPs are just points, so nothing on the canvas knows how big anything is.

Designers set up perspective the classic way:

- **Interiors**: 1-point, straight on. Example: a 10 × 10 × 10 ft room with a 1 ft floor grid, eye height 5′ 6″.
- **Products**: 2-point at **45/45** or **30/60**, built around a cube of known size.

They then measure:

- in 2-point, on the **front vertical edge** only;
- in 1-point, on the **front frame's horizontal and vertical edges**;
- everything else is carried back to the vanishing points (with measuring points or diagonals).

This plan adds that setup and has the app read out real lengths along perspective lines.

## Core idea: a camera, not free points

The VPs are derived from a small camera model. The scale then follows from it.

All values are in paper px, y down. The picture plane (PP) sits at depth 0, and anything touching it is drawn at true drawing scale.

| Symbol | Meaning |
|---|---|
| `cx` | centre of vision (x), on the horizon |
| `yh` | horizon (y) |
| `g0` | ground line: where the floor meets the PP (y). `g0 − yh` = eye height ÷ drawing scale |
| `f` | viewing distance: station point to PP (paper px); in real units it is `f × scale` |
| `α` | angle between face A and the PP: 0 (1-point), 45, 30, or custom |

Projecting a point `(u lateral, z depth, H height)`:

```
s = f / (f + z)
x = cx + (u − cx) · s
y = yh + (g0 − H − yh) · s
```

Vanishing and measuring points come straight from this. I checked them numerically against the projection on 2026-12-12.

| Setup | VP A | VP B | Measuring point for A | Notes |
|---|---|---|---|---|
| 1-point | `cx` | — | distance points `cx ± f` | 45° floor diagonals run to the distance points |
| 45/45 | `cx + f` | `cx − f` | `cx + f − f·√2` (≈ `cx − 0.414 f`) | symmetric |
| 30/60 | `cx + f·cot 30°` (1.732 f) | `cx − f·tan 30°` (0.577 f) | `VP − f / sin α` | the long face is at 30° |

The **cone of vision** is a 60° circle of radius `f·tan 30°` around `(cx, yh)`. It is shown faintly; distortion starts outside it.

**Going back from the screen** (the reason for the camera). Take a point on the floor at screen `(x, y)`:

```
s = (y − yh) / (g0 − yh)
z = f/s − f
u = cx + (x − cx)/s
```

A vertical line whose foot is at screen y `yf` and top at `yt` has height `(yf − yt) / s`, with `s` taken at its foot. That gives real lengths for any line on the floor and any vertical standing on it.

## What the user sees

### 1. Perspective setup (Canvas panel → Grid → "measured perspective")

- **View**: 1-point (interior) · 2-point 45/45 · 2-point 30/60 · custom angle.
- **Box**: width × depth × height in real units, e.g. 10 × 10 × 10 ft or 300 × 200 × 150 mm. Shown as:
  - in 1-point: a **room**, with the front frame on the picture plane at true scale and the back wall receding;
  - in 2-point: a **cube or box** whose front vertical edge sits on the PP.
- **Eye height** (real units) and **viewing distance**. Distance defaults to about 2 × the box's largest size, which keeps the box inside the cone.
- **Floor grid**: on or off, with a step (1 ft, 100 mm, …), drawn in perspective. Optional wall grids in 1-point.
- **Drawing scale**: the existing `units.scale` (1:24 for ½″ = 1′, 1:1 for products …).
- **Handles** on the canvas:
  - drag the front corner or frame to move the whole setup;
  - drag the horizon to change eye height (the read-out updates);
  - drag a VP to change the viewing distance and angle. The camera is solved from the two VPs: `f = √(dA · dB)` with `cx` between them. Unlike today's 3D-model grid, dragging a VP doesn't break the link.
- **Measuring marks**:
  - true-scale ticks on the front vertical (2-point) or on the front frame's bottom and side (1-point);
  - measuring points and distance points as small labelled dots (MP-A, MP-B, DP), so the manual construction stays possible.

The box and grid are guides like today's grid: not strokes, not exported. A **"Draw box as lines"** button puts the box onto the Construction layer as real strokes, the same way the demo's red construction box is drawn now.

### 2. Real lengths while drawing

- **Live readout**: when Line or Pen locks onto a VP direction or a vertical, the length tag shows the **real** length, e.g. `3′ 4″ · floor`, not the foreshortened screen length.
- **Typed length**: typing `3'` (or `900`) during the drag, or using the Line bar's fixed length, places the end at the foreshortened position for that real length. `lineFixLen` gets a perspective branch.
- **Snapping**:
  - box corners and edges, floor-grid crossings and the measuring ticks become snap points;
  - a point snapped on the box carries its 3D position, so lines starting there (e.g. on the top face) measure in the right plane.
- **Perspective dimension** (Dimension tool): it stores the 3D end points. It draws along the perspective line and reads the real length, so it stays correct when the setup changes.

### Which plane a line is measured in

A line running toward a VP could lie at any depth, so a single 2-D line is ambiguous. The rule is:

1. If the start point snapped to the box, to a grid crossing or to an earlier measured point, its 3D position is known. Use it.
2. Otherwise the **work plane** decides: floor (default), or a height set in the bar (e.g. "table top 30″"). In 1-point you can also pick the left, right or back wall.
3. Verticals are measured from their lower end, taken to be on the work plane.

The tag names the plane (`· floor`, `· top`, `· wall L`), so a wrong assumption is visible.

## Representation

```js
cgrid.type = "p1" | "p2";                 // unchanged
cgrid.cam = {                             // new; null = today's free-VP grid
  a: 0 | 45 | 30 | <deg>,                 // angle of face A to the PP
  f, cx, yh, g0, x0,                      // camera (paper px); x0: front corner / frame left
  box: [W, D, H],                         // real units of units.unit
  floor: { on: true, step }, walls: false,
  plane: { k: "floor" | "h" | "wallL" | "wallR" | "back", h: 0 },
};
cgrid.vp = camVPs(cgrid.cam);             // derived every change: the rest of the app (gridDirs, snapping, pen lock) keeps working
```

Saved with the drawing, next to `cgrid`. Older files have no `cam` and stay free-VP grids.

## Phases

1. **Camera and setup panel**: `cgrid.cam`, `camVPs`, `camProject` / `camFloorAt`. Box or room wireframe, floor grid, cone, horizon, ticks, MPs. Handles (corner, horizon, VPs solve the camera). Presets: Interior 10 ft room, Product 45/45, Product 30/60.
2. **Readout**: real length on Line / Pen locked to VP or vertical directions, work plane in the Line bar, snap points on box, grid and ticks.
3. **Typed lengths and perspective dimensions**: typed or fixed length in perspective, a `persp` dimension kind, "Draw box as lines".
4. **Later**: 3-point (tilted camera: the vertical VP and measured heights), several boxes (e.g. furniture in the room), and syncing with the 3D underlay so an imported model sits in the measured room.
   - **3-point (done)**: `cam.t`, the tilt in degrees (+ looking down, − up), 2-point views only. The eye stays put and turns about its horizontal axis: the horizon stays at `yh`, the centre of vision moves to `cy = yh + f·tan t`, VP1 / VP2 move out by `1 / cos t` (so solving from them gives `f = cos t·√(dA·dB)`), and verticals meet in `VP3 = (cx, cy + f / tan t)`. Dragging VP3 sets the tilt (`sin 2t = 2f / (VP3 − horizon)`). Changing the tilt keeps the front corner in place. Measuring: a line towards VP3 is a vertical; heights, rays and ticks use the general camera, so they stay exact. MP / DP are hidden when tilted (the ground line isn't true scale). The grid menu's 3-point turns a measured set-up's tilt on (20°), 2-point turns it off.
   - **Several boxes (done)**: `cam.boxes = [{ p: [X, Y, Z], s: [w, d, h] }]` in the main box's space and lined up with it (the same VPs). "+ box" adds one (in a room a 3′ × 2′ × 2′6″ / 90 × 60 × 75 cm table in the middle; else half the main box, beside the last one); the Grid panel lists each one's size and place (✕ removes it); its square corner drags across its floor on the grid steps. Their edges measure and snap like the main box's (marks from each box's own corner, corners), hidden edges are dashed per box, and "Draw box as lines" includes them.
   - **3D underlay link (done)**: with a measured set-up, "lock to grid" (Camera bar) uses the set-up's own camera (its centre of vision and viewing distance, not only the VPs) and stands the model in the room at real size (a GLB in metres, as glTF says; shapes are built in metres): on the floor under where its picture was, else in the middle of the room / box. `model.scene.at` keeps its centre in box space (metres) and `scene.ck` the camera it was placed with: when the camera changes (eye height, distance, angle, tilt, a VP dragged) the model keeps its place in the room; when it is moved (gizmo, drag, Scale, nudge, undo) its place is read again. The gizmo and arrow keys step by the floor-grid step; the Camera bar reads its place (across, back, up) and its real size.
   - **Cone of vision on any perspective grid (done)**: one "cone of vision" checkbox in the Grid section, for free 1-, 2- and 3-point grids and measured set-ups (`cgrid.cone`, or `cam.cone`). The outside is faintly shaded. A free grid finds its centre of vision from the VPs, whose directions are at right angles: 3-point: the VP triangle's orthocentre, `f² = −(VP1 − H)·(VP2 − H)` (no cone if the triangle is obtuse); 2-point: the CV at a fraction `cgrid.cvt` along VP1 → VP2 (drag CV; 0.5 = 45/45), `f = |VP1 VP2|·√(t(1 − t))`; 1-point: CV = VP1, the distance `cgrid.cf` set by dragging the dot on the circle.
   - **Finding it (2026-12-13)**: the set-ups are also in the Grid menu's type list under "to scale" (room 1-point, box 1-point, 2-point 45/45 and 30/60, 3-point from above), not only behind the "measured" box. Menu → "Perspective demo: room" / "Perspective demo: product" build a drawing of their own that uses all of it (`perspDemo` in app.js).
   - Snapping: the measured floor / wall grid crossings now give way to a direction lock (unless they lie on the lock line), so a vertical drawn up from the floor isn't caught by the grid behind it.

Phase 1 is useful on its own: an accurately sized room or cube to sketch over.

## Alternative considered

Build the cube as a 3D box model and reuse the 3D underlay (`model3d.js` already projects a camera and drives `cgrid.vp` via `m3GridSync`). It gives the picture for free, but not the readout, the measuring points or the simple 45/45 and 30/60 presets. It also ties the grid to WebGL. The analytic camera is about 200 lines and keeps the grid a plain 2-D guide. Phase 4 can link the two.

## Testing

- Numbers: compare the projection and inverse against a hand construction (MP method) for 45/45 and 30/60, and against the room presets.
- Real input: draw on the canvas and on the iPad (8766) with Pen and Line. Check the tag reads 10′ along a room edge and 1′ per floor-grid cell. Then type lengths.
- Old drawings with free-VP grids open unchanged.
