//! Uniform spatial hash over bounding boxes.

use crate::geom::{BBox, P};
use std::collections::HashMap;

pub struct Grid {
    pub cell: i64,
    map: HashMap<(i64, i64), Vec<u32>>,
}

impl Grid {
    pub fn new(cell: i64) -> Grid {
        Grid { cell: cell.max(1), map: HashMap::new() }
    }

    pub fn cell_of(&self, p: P) -> (i64, i64) {
        (p.x.div_euclid(self.cell), p.y.div_euclid(self.cell))
    }

    pub fn insert(&mut self, id: u32, b: &BBox) {
        let (x0, y0) = self.cell_of(b.min);
        let (x1, y1) = self.cell_of(b.max);
        for cx in x0..=x1 {
            for cy in y0..=y1 {
                self.map.entry((cx, cy)).or_default().push(id);
            }
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = (&(i64, i64), &Vec<u32>)> {
        self.map.iter()
    }

    /// Ids whose boxes may overlap `b`, deduplicated with a caller-owned stamp table.
    pub fn query(&self, b: &BBox, out: &mut Vec<u32>, stamp: &mut [u32], mark: u32) {
        out.clear();
        let (x0, y0) = self.cell_of(b.min);
        let (x1, y1) = self.cell_of(b.max);
        for cx in x0..=x1 {
            for cy in y0..=y1 {
                if let Some(ids) = self.map.get(&(cx, cy)) {
                    for &id in ids {
                        if stamp[id as usize] != mark {
                            stamp[id as usize] = mark;
                            out.push(id);
                        }
                    }
                }
            }
        }
    }
}

/// Spatial hash that supports removal (persistent indexes inside the arrangement).
#[derive(Clone)]
pub struct CellIndex {
    pub cell: i64,
    map: HashMap<(i64, i64), Vec<u32>>,
}

impl CellIndex {
    pub fn new(cell: i64) -> CellIndex {
        CellIndex { cell: cell.max(1), map: HashMap::new() }
    }

    fn cell_of(&self, p: P) -> (i64, i64) {
        (p.x.div_euclid(self.cell), p.y.div_euclid(self.cell))
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }

    pub fn insert(&mut self, id: u32, b: &BBox) {
        let (x0, y0) = self.cell_of(b.min);
        let (x1, y1) = self.cell_of(b.max);
        for cx in x0..=x1 {
            for cy in y0..=y1 {
                self.map.entry((cx, cy)).or_default().push(id);
            }
        }
    }

    pub fn remove(&mut self, id: u32, b: &BBox) {
        let (x0, y0) = self.cell_of(b.min);
        let (x1, y1) = self.cell_of(b.max);
        for cx in x0..=x1 {
            for cy in y0..=y1 {
                if let Some(v) = self.map.get_mut(&(cx, cy)) {
                    if let Some(i) = v.iter().position(|&x| x == id) {
                        v.swap_remove(i);
                    }
                    if v.is_empty() {
                        self.map.remove(&(cx, cy));
                    }
                }
            }
        }
    }

    /// Ids whose boxes may overlap `b` (sorted, deduplicated).
    pub fn query(&self, b: &BBox, out: &mut Vec<u32>) {
        out.clear();
        let (x0, y0) = self.cell_of(b.min);
        let (x1, y1) = self.cell_of(b.max);
        for cx in x0..=x1 {
            for cy in y0..=y1 {
                if let Some(ids) = self.map.get(&(cx, cy)) {
                    out.extend_from_slice(ids);
                }
            }
        }
        if (x1 - x0) | (y1 - y0) != 0 {
            out.sort_unstable();
            out.dedup();
        }
    }

    /// Ids registered in the cell containing p.
    pub fn at(&self, p: P) -> &[u32] {
        self.map.get(&self.cell_of(p)).map(|v| v.as_slice()).unwrap_or(&[])
    }
}
