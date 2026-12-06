//! fillcore — spike of the live region fill engine described in `docs/FILL_ENGINE.md`.
//!
//! Pipeline: strokes → flatten → snap to fixed-point grid → planarize (iterated
//! split + near-vertex snapping, a simplified snap rounding) → half-edge structure
//! → faces with holes → gap edges → fill resolution (Mode S: seed + side hints).
//!
//! Sources (docs/FILL_ENGINE.md §10): textbook DCEL / point location, exact integer
//! orientation predicates, snap-rounding idea (Hobby 1999 / Guibas–Marimont 1995),
//! gap lines re-derived on every rebuild. One arrangement per document, updated on
//! stroke edits (a tap only looks up a face); a fill is stored as a seed plus side
//! hints, never as its contours or segments.
//!
//! Spike limitations: full rebuild on every edit (no incremental update yet),
//! linear-scan point location, single gap tolerance per document.

pub mod arrangement;
pub mod doc;
pub mod gaps;
pub mod geom;
pub mod grid;
pub mod rng;
pub mod svg;

pub use arrangement::{build, Arrangement, Seg, Src, GAP};
pub use doc::{Document, Fill, FillState, SideHint, Stroke};
pub use geom::{P, SCALE};
