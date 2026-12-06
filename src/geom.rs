//! Fixed-point geometry with exact integer predicates.
//!
//! Canvas units are converted to an integer grid of 1/SCALE units. Coordinates must
//! stay below ±2^40 grid units (≈ ±1.7e10 canvas units) so that every product in
//! the predicates fits in i128.

pub const SCALE: f64 = 64.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct P {
    pub x: i64,
    pub y: i64,
}

impl P {
    pub const fn new(x: i64, y: i64) -> P {
        P { x, y }
    }
    pub fn from_f(x: f64, y: f64) -> P {
        P { x: (x * SCALE).round() as i64, y: (y * SCALE).round() as i64 }
    }
    pub fn to_f(self) -> (f64, f64) {
        (self.x as f64 / SCALE, self.y as f64 / SCALE)
    }
}

/// Twice the signed area of triangle abc (> 0 when c is left of a→b).
#[inline]
pub fn orient(a: P, b: P, c: P) -> i128 {
    (b.x - a.x) as i128 * (c.y - a.y) as i128 - (b.y - a.y) as i128 * (c.x - a.x) as i128
}

/// (b − a) · (c − a)
#[inline]
pub fn dot(a: P, b: P, c: P) -> i128 {
    (b.x - a.x) as i128 * (c.x - a.x) as i128 + (b.y - a.y) as i128 * (c.y - a.y) as i128
}

#[inline]
pub fn len2(a: P, b: P) -> i128 {
    dot(a, b, b)
}

#[inline]
pub fn cross0(p: P, q: P) -> i128 {
    p.x as i128 * q.y as i128 - p.y as i128 * q.x as i128
}

fn div_round(n: i128, d: i128) -> i128 {
    let (n, d) = if d < 0 { (-n, -d) } else { (n, d) };
    if n >= 0 {
        (n + d / 2) / d
    } else {
        -((-n + d / 2) / d)
    }
}

/// Proper crossing: the open interiors of ab and cd cross in exactly one point.
/// Returns that point rounded to the grid.
pub fn proper_crossing(a: P, b: P, c: P, d: P) -> Option<P> {
    let o1 = orient(a, b, c).signum();
    let o2 = orient(a, b, d).signum();
    let o3 = orient(c, d, a).signum();
    let o4 = orient(c, d, b).signum();
    if o1 * o2 >= 0 || o3 * o4 >= 0 {
        return None;
    }
    let rx = (b.x - a.x) as i128;
    let ry = (b.y - a.y) as i128;
    let sx = (d.x - c.x) as i128;
    let sy = (d.y - c.y) as i128;
    let den = rx * sy - ry * sx;
    let num = (c.x - a.x) as i128 * sy - (c.y - a.y) as i128 * sx;
    Some(P::new(
        a.x + div_round(num * rx, den) as i64,
        a.y + div_round(num * ry, den) as i64,
    ))
}

/// True when p projects strictly inside segment ab and lies within sqrt(thr2)
/// grid units of it (exactly collinear points always qualify). Endpoints excluded.
pub fn near_interior(a: P, b: P, p: P, thr2: f64) -> bool {
    if p == a || p == b {
        return false;
    }
    let l2 = len2(a, b);
    if l2 == 0 {
        return false;
    }
    let t = dot(a, b, p);
    if t <= 0 || t >= l2 {
        return false;
    }
    let o = orient(a, b, p);
    if o == 0 {
        return true;
    }
    let of = o as f64;
    of * of <= thr2 * l2 as f64
}

/// Non-zero winding number of a closed polygon given as directed edges.
pub fn winding<I: Iterator<Item = (P, P)>>(edges: I, p: P) -> i32 {
    let mut w = 0;
    for (a, b) in edges {
        if a.y <= p.y {
            if b.y > p.y && orient(a, b, p) > 0 {
                w += 1;
            }
        } else if b.y <= p.y && orient(a, b, p) < 0 {
            w -= 1;
        }
    }
    w
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BBox {
    pub min: P,
    pub max: P,
}

impl BBox {
    pub const EMPTY: BBox = BBox { min: P::new(i64::MAX, i64::MAX), max: P::new(i64::MIN, i64::MIN) };

    pub fn of(a: P, b: P) -> BBox {
        BBox { min: P::new(a.x.min(b.x), a.y.min(b.y)), max: P::new(a.x.max(b.x), a.y.max(b.y)) }
    }
    pub fn add(&mut self, p: P) {
        self.min.x = self.min.x.min(p.x);
        self.min.y = self.min.y.min(p.y);
        self.max.x = self.max.x.max(p.x);
        self.max.y = self.max.y.max(p.y);
    }
    pub fn expand(self, e: i64) -> BBox {
        BBox { min: P::new(self.min.x - e, self.min.y - e), max: P::new(self.max.x + e, self.max.y + e) }
    }
    pub fn contains(&self, p: P) -> bool {
        p.x >= self.min.x && p.x <= self.max.x && p.y >= self.min.y && p.y <= self.max.y
    }
    pub fn intersect(&self, o: &BBox) -> Option<BBox> {
        let min = P::new(self.min.x.max(o.min.x), self.min.y.max(o.min.y));
        let max = P::new(self.max.x.min(o.max.x), self.max.y.min(o.max.y));
        (min.x <= max.x && min.y <= max.y).then_some(BBox { min, max })
    }
}

/// Closest point parameter u∈[0,1] on segment ab to p, and squared distance (f64).
pub fn closest_on_seg(a: (f64, f64), b: (f64, f64), p: (f64, f64)) -> (f64, f64) {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let l2 = dx * dx + dy * dy;
    let u = if l2 == 0.0 { 0.0 } else { (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / l2).clamp(0.0, 1.0) };
    let (cx, cy) = (a.0 + u * dx - p.0, a.1 + u * dy - p.1);
    (u, cx * cx + cy * cy)
}
