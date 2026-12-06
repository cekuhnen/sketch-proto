# Plan: separate Paint layers and Image layers

Status: in progress on branch `image-layers` · phases 1, 4 and 4b done (2026-12-06)

## Why

A pixel layer currently holds two kinds of content: the layer's **paint** (brushed pixels) and any number of **images** (imported, pasted, lifted, merged). That mix caused most of the friction in the 2026-12-06 session. It needed a Paint row, paint-versus-image stacking inside a layer, rules for merging paint and images, painting on images, and ghost and refresh bugs at the seams.

It also fights the intended workflow:

- **Paint** is for highlights and shadows.
- **Images** are references to sketch over, or texture blocks to position and then trim with the vector mask brush.

A layer mask trims the **whole layer**. A texture block that shares a layer with highlight paint can't be trimmed without cutting the highlights. Two textures trimmed differently need two layers anyway.

## The model

| | Paint layer | Image layer |
|---|---|---|
| Holds | brushed pixels only | exactly one image (or one 3D model) |
| Made by | + Paint | Import, paste of pixels, Area → Lift / Copy → Paste, drag-and-drop |
| Move / scale / turn | the whole paint (as now) | the image: Box, Perspective, Shear, Lattice (as now) |
| Trim | layer mask | layer mask: the vector mask brush (the main point) |
| Paint tools | paint on it (inside the lines, Area, …) | edit the image's pixels (the image surface already built) |
| Opacity, blend, groups, lock | yes | yes, with Multiply for textures |
| Extra | Fill regions from | **Reference**: can't be picked by Select or painted on by accident, so you can sketch over it |

The layer list becomes the stacking order. There is no stacking inside a layer.

## Representation (lowest risk)

Keep image layers as `kind: "paint"` internally with a flag, `L.role = "image"`, no tiles, and `L.imgs.length === 1`. Do not add a new `kind`.

This is how 3D models already work: `isModelLayer(L)` is a paint layer whose images are all models. All the image code keeps working unchanged: rendering, Box, Perspective, Lattice, masks, export, saving, the painting surface, undo of `imgs` steps and `mergeIntoPaint`. A new `kind` would touch about 60 places in `app.js`.

`isImageLayer(L) = L.kind === "paint" && L.role === "image"`. Model layers become image layers whose image is a model.

## Phases

Each phase ends with real-input tests in the preview: canvas clicks and drags, plus the on-screen Shift. Each phase also gets an iPad check on 8766.

### 1. Image layers exist
- `addImageLayer(im, name, index)` makes a layer with `role: "image"`, named after the file.
- `importImage`, `pxClipPaste`, image paste from the clipboard, drag-and-drop, and Area → Lift each create one image layer above the active layer. Several files make several layers.
- Layers panel: an image layer row shows the image's thumbnail and an "img" badge (models: "3D"), and has no sub-rows.
- Select: tapping an image on the canvas picks its layer and the image. With "select on all layers", the topmost hit wins (`selTopHit` already handles paint layers).
- *Test:* import two images; each lands on its own layer; move, scale and mask each; undo and redo; save and reload.

### 2. Paint layers lose images
- Painting with a paint tool on an image layer edits the image (the surface code), and the ✎ marker sits on the layer row. A paint layer has no image target.
- Remove the in-layer machinery: Paint row, image rows, `paintUnder` and the `pz` step, `paintInSel`, `pxSetToggle` combinations within a layer, `imgRowDrag` tokens, `drawImgsLive`'s split (keep the surface live drawing), and `mergeImages` paint handling.
- *Test:* everything from today's session that still applies (painting on images, region lock, Area) on the new layers.

### 3. Combining
- **Merge down** (an image layer onto the layer below):
  - onto a paint layer: bakes the image into the paint (`mergeIntoPaint` already does this for paint layers), with a notice if the photo is finer than the paint ("reduced from 8 to 2 px per unit"; Undo brings it back);
  - onto an image layer: one merged image layer at the finer density (the current `mergeImages` across two layers).
- **Merge selected layers:** several image layers become one image layer; with a paint layer among them, everything goes into the lowest paint layer.
- Align and distribute across image layers: `imgSel` already holds `layerId:imgId` keys across layers.
- *Test:* merge down both ways, merge selected, align three image layers, undo each.

### 4. Reference images
- A layer toggle, **Reference**: the layer is skipped by Select picks and box selection, the paint tools don't paint on it, it's shown in the row with an eye-plus-pin icon, and its opacity is set to a remembered value (default 50 %).
- References are left out of every export: PNG, SVG and PDF (raster and vector). The screen, the eyedropper and the library thumbnails still show them.
- The wand and the Bucket still sample references (useful for tracing).
- *Test:* sketch over a reference with Pen, Brush and Select; the reference never gets picked.

### 4b. Place inside (textures into path regions)
Clipping to path regions already works today, and it stays live (it follows spline edits):
- Mask edit, then a Fill tap inside a closed area of any visible vector layer, adds a `{ type: "region" }` mask op (`maskFillTap`).
- Layer menu → **Clip to selected fills** (`maskToSelection`).

Image layers keep both unchanged. Because moving an image changes `im.m` and not `L.xf`, the mask stays where it is while the texture slides inside it. That's the behaviour a frame needs, and it differs from moving a whole paint layer, which carries its mask along.

New, in one step instead of three (as with placing an image into a frame in Illustrator or InDesign):
- **Drop into a region.** Dragging an image (import, paste or an existing image layer) over a closed region of a visible vector layer highlights the region under the pointer. Release: the image layer gets a live region mask (`reveal` on base `hide`), and the image is scaled to **cover** the region's box, centred. One undo step.
- **Slide inside.** While the image layer is selected, dragging moves, scales and turns the texture inside the region. The region's outline shows as a dashed guide, and the clip doesn't move.
- **More regions.** Shift-tap (or the on-screen Shift) a neighbouring region to add it to the clip, using the same rule as the paint tools' "inside lines". Alt-tap removes one.
- **Layers panel:** the layer's mask chip reads "inside: ‹layer name›". Tapping it opens the mask as usual.
- **Which regions count:** those of the image layer's own **Fill regions from** layer if set, otherwise the topmost visible vector layer under the pointer (the rule `maskDrawnRegionLayer` already uses).
- *Test:* with real drags: drop a texture into one region and check the clip and cover fit; slide and scale it while the clip stays; edit the spline and see the clip follow; Shift-add a region; undo each step. On iPad, check the drop highlight is quick on a busy vector layer (region lookup measured at ≈0.1 ms on 2026-12-06).

**As built (2026-12-06):** an **Inside** button in the selected image's bar (in the bar's ••• when it is narrow) turns placing on; a tap on a closed area places the image there (cover fit, live clip, one undo step) and ends it; Shift-tap adds and Alt-tap removes areas while it stays on; Esc ends it. A drag-to-drop was left out: a plain drag already moves the image, and a drop that snaps into whatever area is under the pointer would catch ordinary moves. The area under the pointer lights up on hover (mouse, Pencil hover); the clip's outline shows dashed while the image is selected.

### 5. Opening older drawings (migration)
Run on load and when pasting a document. Saved files are not touched until the next save.
- A paint layer **with** images is split into its paint layer plus one image layer per image, in its front-to-back order (`paintUnder`): images under the paint go below the paint layer, images in front go above it.
- If the original layer had opacity < 100 %, a blend mode or a mask, the split layers are wrapped in a **group** carrying those, so the drawing looks the same. Groups already have opacity, blend and mask.
- Its "Fill regions from", lock and visibility stay on the paint layer. The image layers copy lock and visibility.
- Model layers just get `role: "image"`.
- Bump the file format version. Older app versions open new files with image layers as plain paint layers holding one image, so nothing is lost.
- *Test:* open the user's existing drawings (copies), compare before and after screenshots pixel by pixel, check undo starts clean, save and reload.

### 6. Cleanup and docs
- Remove dead code paths found in phases 2–5. Update the welcome card and tool tips ("Paint: highlights and shadows · Image: references and textures").

## Risks

- **Migration of layers with a mask or opacity.** The group wrapping must reproduce the look exactly. Verify with pixel comparisons on real drawings before shipping.
- **`imgSel` / `pxSel` assumptions.** Some code assumes the image is on the active layer. Phase 1 makes "the picked image's layer becomes active" the rule.
- **Copy and paste between documents** carry layer roles; old clipboard content stays readable.
- **iPad memory.** One layer per image adds a layer canvas per image while compositing. Check a drawing with 10 large images on the iPad.
- **Another session** was editing `app.js` at the same time on 2026-12-06. Work in a branch or worktree, or coordinate, before starting.

## Size

About 5–7 working sessions: phases 1 and 2 together are the largest; 3, 4 and 4b are moderate (4b builds on existing region masks); 5 needs careful testing on real files; 6 is small. Opus is the right model for phases 1, 2 and 5.

## Open questions (for the user)

1. A paint tool on an image layer: edit the image (as planned), or start a new paint layer above it automatically?
2. Lift / copy pixels from a paint layer: a new image layer (planned), or keep it on the same paint layer?
3. ~~Reference: should it also be excluded from export?~~ Decided 2026-12-06: yes, left out of all exports.
4. One image per layer strictly, or allow a few images in an image layer as a set (for example a sheet of textures)?
