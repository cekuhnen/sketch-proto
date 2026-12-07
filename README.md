# Sketch Proto

[![Sketch Proto: the Quick tour drawing open in the app](docs/sketch-proto-quick-tour.png)](https://cekuhnen.github.io/sketch-proto/)

**[Try it in your browser →](https://cekuhnen.github.io/sketch-proto/)** · [User guide](https://cekuhnen.github.io/sketch-proto/guide.html)

**One workspace. Every way to sketch.**

Sketch Proto is a **research project by Claas Kuhnen**, Associate Professor of Interior and Industrial Design at Wayne State University. It explores a more integrated approach to design sketching by bringing 2D vector drawing, pixel editing, 3D model references, drawing guides, and 2D CAD tools together in one non-destructive, layer-based environment.

Move seamlessly between freehand exploration and technical precision without switching applications or interrupting your creative workflow.

## What it is

Sketch Proto is a browser-based sketching application that works on Mac, PC, and iPad with Apple Pencil. It can be installed as a standalone app and used offline. Your work stays on your device: no account is required, and your drawings are never uploaded to an external server.

Create freehand strokes with pressure sensitivity and true-to-size pen settings, or switch to precision CAD-style tools such as trim, fillet, offset, Boolean operations, and dimensioning. Add color and texture, paint directly at the pixel level, place images, or sketch over 3D models.

All these capabilities come together in a single, layered drawing environment, giving you the freedom to move between different ways of thinking, drawing, and developing ideas without constantly switching between applications.

## What is new in it

- **Fills that follow the lines.** Tap inside any area closed by lines and it fills. Move or reshape the lines and the fill follows, as a live region, not as pixels. Small gaps in a loop are closed for you. The engine behind this, *fillcore*, is pure Rust compiled to WebAssembly.
- **Sketching and drafting together.** Loose pen strokes can be retraced as fair, curvature-continuous curves, with a curvature comb. The Draft tools then work on them with snapping to ends, crossings, tangents and perpendiculars, the way a CAD program would.
- **Curves with a real length.** Type a length for a curve, or pull its end like a rope: the length stays, the curve bends. Bow it to an exact length between fixed ends.
- **Real-world dimensions.** Millimetres by default. Pen, pencil and marker widths are true sizes on paper, and a drawing scale (1:N) can be set from one known measurement.
- **Guides that strokes follow.** Rulers, arcs, ellipses, perspective grids and symmetry shape what you draw while you draw it.
- **Drawing over 3D.** Import a model, turn it with the camera, sketch over it, and lines snap to its edges and its perspective grid.
- **Masks and layers.** Non-destructive masks, groups, blend modes, and fills that take their colours from a separate layer under the line art.

The app has many more tools, and they are all described in the [user guide](web/www/guide.html).

## Licence and copyright

© 2026 Claas Kuhnen.

Sketch Proto and fillcore are open source under the [MIT licence](LICENSE): you may use, copy, modify and share them, including commercially, as long as the copyright notice and licence text stay with the software. It includes [three.js](https://threejs.org) and [opentype.js](https://github.com/opentypejs/opentype.js), both MIT. Their licences are in [`web/www/vendor/`](web/www/vendor/).

## For developers

Build and test notes, the engine design and the full development log are in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) and [`docs/FILL_ENGINE.md`](docs/FILL_ENGINE.md).

```bash
cargo test --release     # fill engine tests
web/build.sh && python3 -m http.server 8765 -d web/www    # run the app at http://localhost:8765
```
