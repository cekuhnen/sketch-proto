// ───────────── 3D models (GLB) to sketch over ─────────────
// A GLB model is placed on a paint layer like an image (im.model on one of the layer's images): its picture is a
// render from the model's own camera, so it moves, scales, turns, saves, exports and composites like any placed image,
// and layers above it are for sketching over it. The Camera tool changes the view: drag orbits, Shift-drag pans, Alt-drag
// dollies (the on-screen Shift / Alt keys work too); its bar switches perspective / orthographic, the lens (mm, 35 mm
// film), standard views, the look (clay, colour, edges, ghost), a turntable turn of the model and a camera lock; under ⋯
// the light direction and a section plane. Grid makes the perspective grid follow the camera (its vanishing points are
// the model's axes), and Line / Shape snap to the model's visible corners and edges. Every change is one undo step: the
// image is replaced (a new picture), so undo brings the old view back exactly.
// three.js (vendor/, MIT) is loaded only when a model is imported or its camera is first used.
const M3 = { lib: null, loading: null, renderer: null, cache: new Map(), rt: null, dm: null, gridKey: null };
const M3_W = 2048, M3_H = 1536; // render size of a model's picture (4:3)
const DEG = Math.PI / 180;
function m3Lib() {
  if (M3.lib) return Promise.resolve(M3.lib);
  return M3.loading || (M3.loading = (async () => {
    const THREE = await import(window.__fcModule ? window.__fcModule("three") : "./vendor/three.module.min.js"), { GLTFLoader } = await import(window.__fcModule ? window.__fcModule("gltf") : "./vendor/GLTFLoader.js"); /* (the single-file build hands over its own copies) */
    M3.lib = { THREE, GLTFLoader }; return M3.lib;
  })().catch((e) => { M3.loading = null; throw e; }));
}
function b64FromBuf(buf) { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }
function bufFromB64(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; }
const m3Uid = () => "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// The parsed model (once per model, shared by its copies and undo states): centred on the origin, its size, materials.
async function m3Entry(model) {
  const hit = M3.cache.get(model.mid); if (hit) return hit;
  const { THREE, GLTFLoader } = await m3Lib();
  let inner; if (model.gen) inner = m3Shape(THREE, model.gen); /* a shape from the library: built from its sizes, no file */
  else { const gltf = await new Promise((res, rej) => new GLTFLoader().parse(bufFromB64(model.glb), "", res, (e) => rej(e instanceof Error ? e : new Error(String(e && e.message || e))))); inner = gltf.scene || (gltf.scenes && gltf.scenes[0]); }
  if (!inner) throw new Error("no scene in the file");
  const box = new THREE.Box3().setFromObject(inner); if (box.isEmpty()) throw new Error("the model has no geometry");
  const study = !!(model.gen && model.gen.kind === "study"), pin = study && Array.isArray(model.gen.c) ? new THREE.Vector3(...model.gen.c) : null; /* an arranged study keeps its centre: objects move, the view stays */
  const c = pin || box.getCenter(new THREE.Vector3()), radius = pin ? Math.max(...[0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => c.distanceTo(new THREE.Vector3(i ? box.max.x : box.min.x, j ? box.max.y : box.min.y, k ? box.max.z : box.min.z)))))) || 1 : box.getBoundingSphere(new THREE.Sphere()).radius || 1;
  inner.position.sub(c); const root = new THREE.Group(); root.add(inner);
  const meshes = []; root.traverse((o) => { if (o.isMesh) { if (o.geometry && !o.geometry.getAttribute("normal") && o.geometry.getAttribute("position")) o.geometry.computeVertexNormals(); meshes.push({ o, mat: o.material }); } }); /* a model saved without normals: work them out (else it is lit black) */
  const clay = new THREE.MeshStandardMaterial({ color: 0xd9d5cd, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }); // both sides: exports often have faces turned the wrong way
  const depth = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const line = new THREE.LineBasicMaterial({ color: 0x26262a });
  const edges = []; for (const { o } of meshes) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 28), line); e.visible = false; o.add(e); edges.push(e); } // sharp edges (over 28°), drawn with the mesh
  // section cap: each mesh is drawn again into the stencil only (back faces +1, front faces −1, whatever is in front), so
  // where the cut plane is inside the solid the count is not 0 and the cap plane is drawn there. Wrongly turned faces
  // count −1 instead of +1, which still fills. Needs a closed mesh: an open one leaks (fill: none).
  const sOp = (back) => { const op = back ? THREE.IncrementWrapStencilOp : THREE.DecrementWrapStencilOp; return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side: back ? THREE.BackSide : THREE.FrontSide, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op }); };
  const sBack = sOp(true), sFront = sOp(false), writers = [];
  for (const { o } of meshes) for (const sm of [sBack, sFront]) { const w = new THREE.Mesh(o.geometry, sm); w.renderOrder = 1; w.visible = false; o.add(w); writers.push(w); }
  const capStencil = { stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp };
  const capMat = new THREE.MeshBasicMaterial({ color: 0x76716a, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...capStencil });
  const capDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide, ...capStencil }); // the cap in the snap depth picture: it hides what is behind it
  const cap = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), capMat); cap.renderOrder = 2; cap.visible = false; root.add(cap);
  const cutLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x26262a })); cutLine.renderOrder = 3; cutLine.visible = false; root.add(cutLine); // the section outline
  const silLine = new THREE.LineSegments(new THREE.BufferGeometry(), line); silLine.visible = false; root.add(silLine); // silhouettes of smooth surfaces (Edges, Ghost), clipped like the edges
  const E = { root, radius, c: [c.x, c.y, c.z], floor: study ? -c.y : box.min.y - c.y, meshes, edges, clay, depth, line, writers, sBack, sFront, cap, capMat, capDepth, capStencil, cutLine, cutKey: null, cutSegs: null, local: null, hatch: null, silLine, silSegs: null, adj: null };
  M3.cache.set(model.mid, E); return E;
}
// the meshes' triangles in the model's own frame (it turns with the turntable, so does the section): read once
function m3Local(E) {
  if (E.local) return E.local;
  const { THREE } = M3.lib, inv = E.root.matrixWorld.clone().invert(), v = new THREE.Vector3();
  return (E.local = E.meshes.map(({ o }) => {
    const p = o.geometry.getAttribute("position"), ix = o.geometry.index, M = inv.clone().multiply(o.matrixWorld), pos = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z; }
    return { pos, idx: ix ? ix.array : null };
  }));
}
// the section outline: where the plane crosses each triangle (model frame), kept for the same plane
function m3Contour(E, c) {
  const key = `${c.axis},${c.at || 0}`; if (E.cutKey === key) return E.cutSegs;
  const a = "xyz".indexOf(c.axis.replace("-", "")), at = (c.at || 0) * E.radius, out = [], q = [0, 0, 0];
  for (const { pos, idx } of m3Local(E)) {
    const n = idx ? idx.length : pos.length / 3;
    for (let t = 0; t + 2 < n && out.length < 900000; t += 3) {
      const I = [idx ? idx[t] : t, idx ? idx[t + 1] : t + 1, idx ? idx[t + 2] : t + 2], d = I.map((i) => pos[i * 3 + a] - at);
      if ((d[0] < 0) === (d[1] < 0) && (d[1] < 0) === (d[2] < 0)) continue;
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
        if ((d[i] < 0) === (d[j] < 0)) continue;
        const k = d[i] / (d[i] - d[j]), A = I[i] * 3, B = I[j] * 3;
        for (let x = 0; x < 3; x++) q[x] = pos[A + x] + (pos[B + x] - pos[A + x]) * k;
        out.push(q[0], q[1], q[2]);
      }
    }
  }
  E.cutKey = key; E.cutSegs = new Float32Array(out); return E.cutSegs;
}
// Silhouettes: sharp edges come from EdgesGeometry; a smooth surface (a cylinder, a sphere, a car body) has none, so its
// outline is where the surface turns away from the camera: an edge between two nearly parallel triangles (under 28°) of
// which one faces the camera and the other doesn't. The smooth edges are found once (vertices merged by position, so
// split normals / UV seams don't break it; a neighbour turned the wrong way is turned back), the test runs per view.
function m3Adj(E) {
  if (E.adj) return E.adj;
  const cosT = Math.cos(28 * DEG), P = [], N1 = [], N2 = [], q = E.radius * 1e-5;
  for (const { pos, idx } of m3Local(E)) {
    const nv = pos.length / 3, vid = new Int32Array(nv), vmap = new Map(); let k = 0;
    for (let i = 0; i < nv; i++) { const key = `${Math.round(pos[i * 3] / q)},${Math.round(pos[i * 3 + 1] / q)},${Math.round(pos[i * 3 + 2] / q)}`; let id = vmap.get(key); if (id === undefined) vmap.set(key, (id = k++)); vid[i] = id; }
    const nt = ((idx ? idx.length : nv) / 3) | 0, fn = new Float32Array(nt * 3), em = new Map();
    for (let t = 0; t < nt; t++) {
      const v = [0, 1, 2].map((j) => (idx ? idx[t * 3 + j] : t * 3 + j)), [a, b, c] = v.map((i) => i * 3);
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz); if (l > 0) { nx /= l; ny /= l; nz /= l; }
      fn[t * 3] = nx; fn[t * 3 + 1] = ny; fn[t * 3 + 2] = nz;
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
        const ia = vid[v[i]], ib = vid[v[j]]; if (ia === ib) continue;
        const key = ia < ib ? ia * nv + ib : ib * nv + ia, e = em.get(key);
        if (e === undefined) em.set(key, [t, v[i], v[j]]); else e.push(t); // two triangles: a shared edge; more: not a clean surface (skipped)
      }
    }
    for (const e of em.values()) {
      if (e.length !== 4) continue;
      const t1 = e[0] * 3, t2 = e[3] * 3, d = fn[t1] * fn[t2] + fn[t1 + 1] * fn[t2 + 1] + fn[t1 + 2] * fn[t2 + 2];
      if (Math.abs(d) < cosT) continue; const sg = d < 0 ? -1 : 1;
      for (const i of [e[1], e[2]]) P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      N1.push(fn[t1], fn[t1 + 1], fn[t1 + 2]); N2.push(sg * fn[t2], sg * fn[t2 + 1], sg * fn[t2 + 2]);
    }
  }
  return (E.adj = { P: new Float32Array(P), N1: new Float32Array(N1), N2: new Float32Array(N2) });
}
function m3Sil(E, C, ortho) { // the silhouette for this camera (model frame) → E.silLine and E.silSegs
  const { THREE } = M3.lib, A = m3Adj(E), inv = E.root.matrixWorld.clone().invert();
  const cp = C.position.clone().applyMatrix4(inv), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(C.quaternion).transformDirection(inv), out = [];
  const { P, N1, N2 } = A, n = N1.length / 3;
  for (let i = 0; i < n && out.length < 1200000; i++) {
    const p = i * 6; let vx = dir.x, vy = dir.y, vz = dir.z;
    if (!ortho) { vx = (P[p] + P[p + 3]) / 2 - cp.x; vy = (P[p + 1] + P[p + 4]) / 2 - cp.y; vz = (P[p + 2] + P[p + 5]) / 2 - cp.z; }
    const s1 = N1[i * 3] * vx + N1[i * 3 + 1] * vy + N1[i * 3 + 2] * vz, s2 = N2[i * 3] * vx + N2[i * 3 + 1] * vy + N2[i * 3 + 2] * vz;
    if ((s1 < 0) !== (s2 < 0)) for (let j = 0; j < 6; j++) out.push(P[p + j]);
  }
  E.silSegs = new Float32Array(out); E.silLine.geometry.dispose();
  const gm = new THREE.BufferGeometry(); gm.setAttribute("position", new THREE.BufferAttribute(E.silSegs, 3)); E.silLine.geometry = gm;
}
function m3Hatch(E) { // section hatching: 45° lines on a light ground, in the model's units (they scale with it)
  if (E.hatch) return E.hatch;
  const { THREE } = M3.lib, c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d");
  g.fillStyle = "#ece8e1"; g.fillRect(0, 0, 64, 64); g.strokeStyle = "#5d5a55"; g.lineWidth = 7; g.beginPath();
  for (const o of [-64, 0, 64]) { g.moveTo(o, 64); g.lineTo(o + 64, 0); } g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return (E.hatch = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, ...E.capStencil }));
}
const m3Fov = (cam) => 2 * Math.atan(24 / (2 * Math.max(4, cam.lens || 50))); // vertical angle of a lens on 35 mm film (24 mm high)
function m3Frame(E, cam, aspect) { // the whole model in view, the target its centre
  const f = m3Fov(cam), fh = 2 * Math.atan(Math.tan(f / 2) * aspect), half = Math.min(f, fh) / 2;
  if (cam.proj !== "p2") return { ...cam, target: [0, 0, 0], dist: E.radius / Math.sin(half) * 1.08 };
  /* 2-point: the camera looks level and the picture is shifted onto the model, which then sits off the lens axis and
     looks taller: the nearest distance at which its bounding sphere still fits (up and down, and across) */
  const e = Math.abs(m3Basis(cam).el), tv = Math.tan(f / 2) / 1.08, th = Math.tan(f / 2) * aspect / 1.08, R = E.radius;
  const fits = (D) => { const a = Math.asin(Math.min(0.999, R / D)); return e + a < Math.PI / 2 - 0.01 && (Math.tan(e + a) - Math.tan(e - a)) / 2 <= tv && R / (Math.sqrt(Math.max(1e-9, D * D - R * R)) * Math.cos(e)) <= th; };
  let lo = R * 1.001, hi = R * 400; for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  return { ...cam, target: [0, 0, 0], dist: hi };
}
const P2_EL = 75 * DEG; // 2-point camera: how far it may look down or up onto the model (the lens shift grows fast beyond)
function m3Basis(cam) { // camera position and its right / up / forward vectors (world, y up)
  const lim = cam.proj === "p2" ? P2_EL : 89.9 * DEG, el = Math.max(-lim, Math.min(lim, cam.el)), az = cam.az, t = cam.target;
  const d = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)], p = [t[0] + d[0] * cam.dist, t[1] + d[1] * cam.dist, t[2] + d[2] * cam.dist];
  const f = [-d[0], -d[1], -d[2]], r = [Math.cos(az), 0, -Math.sin(az)]; // forward; right = forward × world up, normalised
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]; // up = right × forward
  return { p, f, r, u, el };
}
// Section: one plane through the model (it turns with the turntable). cut.axis "x" keeps the part below the position
// (cuts away +X), "-x" the part above; cut.at is the position as a fraction of the model's radius.
function m3Planes(m, E) {
  const c = m.cut; if (!c || !c.axis) return [];
  const { THREE } = M3.lib, a = c.axis.replace("-", ""), s = c.axis[0] === "-" ? 1 : -1, at = (c.at || 0) * E.radius;
  const n = new THREE.Vector3(a === "x" ? s : 0, a === "y" ? s : 0, a === "z" ? s : 0);
  return [new THREE.Plane(n, -s * at).applyMatrix4(E.root.matrixWorld)];
}
// ── a scene camera from the perspective grid ── "lock to grid": the grid is the camera, models are objects placed in
// its one scene. From the vanishing points (canvas coordinates): the principal point P (where the camera looks) and the
// focal length F (canvas units); 3-point: P is the orthocentre of the three; 2-point: on the horizon below cgrid.pp
// (set when locking); 1-point: P is VP1 and F is cgrid.f. Camera coordinates: x right, y up, z towards you.
function m3Ortho3(A, B, C) { // the orthocentre: where the altitudes from C and from A meet
  const e1 = [B[0] - A[0], B[1] - A[1]], e2 = [C[0] - B[0], C[1] - B[1]], det = e1[0] * e2[1] - e1[1] * e2[0]; if (Math.abs(det) < 1e-9) return null;
  const r1 = C[0] * e1[0] + C[1] * e1[1], r2 = A[0] * e2[0] + A[1] * e2[1];
  return [(r1 * e2[1] - r2 * e1[1]) / det, (e1[0] * r2 - e2[0] * r1) / det];
}
function m3SceneCam() {
  const t = cgrid.type, V = cgrid.vp, need = "Lock to grid needs a perspective grid: Grid menu → 1-, 2- or 3-point (drag its vanishing points to your sketch), or the camera bar's Grid button.";
  if (!V || !vpCount(t) || V.length < vpCount(t)) return { err: need };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], d2 = (a, b) => a[0] * b[0] + a[1] * b[1];
  let P, F;
  if (t === "p3") { P = m3Ortho3(V[0], V[1], V[2]); if (!P) return { err: "These three vanishing points don't make a camera." }; F = Math.sqrt(Math.max(0, -d2(sub(V[0], P), sub(V[1], P)))); }
  else if (t === "p2") { const h = sub(V[1], V[0]), hl = Math.hypot(h[0], h[1]); if (hl < 1e-9) return { err: need }; const u = [h[0] / hl, h[1] / hl], q = cgrid.pp || [(V[0][0] + V[1][0]) / 2, (V[0][1] + V[1][1]) / 2], k = d2(sub(q, V[0]), u); P = [V[0][0] + u[0] * k, V[0][1] + u[1] * k]; F = Math.sqrt(Math.max(0, -d2(sub(V[0], P), sub(V[1], P)))); }
  else { P = V[0].slice(); F = cgrid.f || 0; }
  if (cgrid.cam && t === cgrid.type) { P = [cgrid.cam.cx, pcamCy(cgrid.cam)]; F = cgrid.cam.f; } // a measured set-up: its own centre of vision and viewing distance
  if (!(F > 1e-9)) return { err: "These vanishing points don't make a camera: VP1 and VP2 must lie on either side of where it looks (the middle of the model's picture). Move one of them further out." };
  const dir = (p) => { const v = [p[0] - P[0], -(p[1] - P[1]), -F], l = Math.hypot(...v); return v.map((x) => x / l); };
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], nz = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  let a1, up;
  if (t === "p1") { a1 = [1, 0, 0]; up = [0, 1, 0]; } // facing the vanishing point: the model's x runs across, z into the picture
  else { a1 = dir(V[0]); up = t === "p3" ? dir(V[2]) : cr(a1, dir(V[1])); if (up[1] < 0) up = up.map((x) => -x); }
  up = nz(up.map((x, i) => x - d3(up, a1) * a1[i])); const a2 = cr(a1, up); // the model's x → VP1, y up, z → VP2 (a proper rotation)
  return { P, F, a1, up, a2, dir, d3 };
}
// ── a measured set-up (Grid → "to scale"): a model locked to the grid stands in its room at real size. A GLB is read in metres
// (as glTF says), shapes are built in metres. scene.at: where the model's centre is in the set-up's box space, in metres;
// scene.ck: the camera it was placed with. When the camera changes (eye height, distance, angle, a vanishing point dragged)
// the model stays where it was in the room; when the model is moved (dragged, Scale, nudged, undo) its place is read again.
const m3CPM = () => pcamMM(1000); // canvas units per metre (with the drawing scale)
function m3CamKey(C) { return JSON.stringify([C.x0, C.cx, C.g0, C.yh, C.f, C.a, C.t || 0, units.scale]); }
function m3AtOf(im) { // the model's centre in box space (metres), from where its picture is
  const C = cgrid.cam, SV = C && m3SceneView(im); if (!SV) return null; const k = m3CPM(), X = SV.X;
  return pcamFromCam(C, X[0] * k, X[1] * k, -X[2] * k).map((v) => v / k);
}
function m3PlaceAt(im, at, m = im.model) { // the picture moved so the model's centre is at `at` (metres, box space) → its new scene, or null (behind the eye)
  const C = cgrid.cam, k = m3CPM(), P = at.map((v) => v * k), [x, y, z] = pcamCam(C, ...P); if (!(z > 1e-6)) return null;
  const s = Math.hypot(im.m[0], im.m[1]) || 1, sc = m.scene, ax = sc.ax ?? im.w / 2, ay = sc.ay ?? im.h / 2, q = pcamPt(C, ...P);
  im.m = [s, 0, 0, s, q[0] - s * ax, q[1] - s * ay]; return { ...sc, k: Math.hypot(x, y, z) / k * s, at: at.slice(), ck: m3CamKey(C) };
}
function m3Measured(im) { // before each render: the camera changed → back to its place in the room; else its place read from the picture
  const C = cgrid.cam, sc = im.model.scene; if (!C || !sc) return; const ck = m3CamKey(C);
  if (sc.at && sc.ck !== ck) { const n = m3PlaceAt(im, sc.at); if (n) { im.model = { ...im.model, scene: n }; return; } }
  const at = m3AtOf(im); if (!at) return;
  if (sc.ck !== ck || !sc.at || at.some((v, i) => Math.abs(v - sc.at[i]) > 1e-9)) im.model = { ...im.model, scene: { ...im.model.scene, at, ck } };
}
function m3FloorAt(im, E, m = im.model) { // where a model just locked stands: on the floor under where its picture is, or in the middle of the room / box
  const C = cgrid.cam, k = m3CPM(), hc = -E.floor, M = im.m, c = [M[0] * im.w / 2 + M[2] * im.h / 2 + M[4], M[1] * im.w / 2 + M[3] * im.h / 2 + M[5]];
  const [W, D] = C.box, P = pcamOnPlane(C, c[0], c[1], 2, hc * k), far = 3 * Math.max(...C.box);
  return P && P[0] > -far && P[0] < W + far && P[1] > -far && P[1] < D + far ? [P[0] / k, P[1] / k, hc] : [W / 2 / k, D / 2 / k, hc];
}
function m3Step(E) { const C = cgrid.cam, st = C && pcamStep(C); return st > 0 ? st / m3CPM() : E.radius * M3_STEP; } // the gizmo's and arrow keys' step: the floor grid's in a measured set-up
function m3SceneView(im) { // where a locked model's camera is (model frame) and the window its picture cuts from the scene camera's view
  const sc = im.model.scene; if (!sc) return null; let S = m3SceneCam(); if (S.err) return null;
  if (sc.flip) S = { ...S, a1: S.a1.map((v) => -v), a2: S.a2.map((v) => -v) }; // a vanishing point is a direction up to front / back: this model faces the other way (turned 180°)
  const M = im.m, s = Math.hypot(M[0], M[1]) || 1, x0 = M[4], y0 = M[5], x1 = x0 + s * im.w, y1 = y0 + s * im.h, ax = sc.ax ?? im.w / 2, ay = sc.ay ?? im.h / 2, c = [x0 + s * ax, y0 + s * ay]; // c: where the model's centre is (its anchor in the picture)
  const D = sc.k / s, X = S.dir(c).map((v) => v * D), w = (v) => [S.a1[0] * v[0] + S.a1[1] * v[1] + S.a1[2] * v[2], S.up[0] * v[0] + S.up[1] * v[1] + S.up[2] * v[2], S.a2[0] * v[0] + S.a2[1] * v[1] + S.a2[2] * v[2]]; // camera → model frame
  return { S, s, D, c, X, pos: w(X.map((v) => -v)), right: w([1, 0, 0]), upC: w([0, 1, 0]), back: w([0, 0, 1]), depth: -X[2], fr: [(x0 - S.P[0]) / S.F, (x1 - S.P[0]) / S.F, -(y0 - S.P[1]) / S.F, -(y1 - S.P[1]) / S.F], tanHalf: (y1 - y0) / 2 / S.F };
}
// A locked model's picture turned (Select's round handle, Rotate, ↻ 90°): the model turns in the scene instead — about its
// vertical, as the turn slider does, clockwise on screen = clockwise seen from above — and the picture stays upright with
// the model where it was taken to. m0 / spin0: where the gesture began (each step is worked out from there).
function m3SceneNorm(im, m0 = null, spin0 = null) {
  const m = im.model; if (!m || !m.scene) return false; const M = im.m, a = Math.atan2(M[1], M[0]) - (m0 ? Math.atan2(m0[1], m0[0]) : 0);
  if (Math.abs(Math.atan2(M[1], M[0])) < 1e-9) return false;
  const s = Math.hypot(M[0], M[1]) || 1, ax = m.scene.ax ?? im.w / 2, ay = m.scene.ay ?? im.h / 2, c = [M[0] * ax + M[2] * ay + M[4], M[1] * ax + M[3] * ay + M[5]];
  let sp = (spin0 ?? m.spin ?? 0) - a * 180 / Math.PI; sp = ((sp + 180) % 360 + 360) % 360 - 180;
  im.m = [s, 0, 0, s, c[0] - s * ax, c[1] - s * ay]; im.model = { ...m, spin: Math.round(sp * 100) / 100 }; return true;
}
function m3SceneFit(im) { // a locked model's picture fitted round where it now shows (far off-centre the perspective stretches it), the model staying put
  const sc = im.model.scene, E = M3.cache.get(im.model.mid); if (!sc || !E) return false; const SV = m3SceneView(im); if (!SV) return false;
  const { S, X, s, c } = SV, R = E.radius; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  if (!E.bb) { const { THREE } = M3.lib, r0 = E.root.rotation.y; E.root.rotation.set(0, 0, 0); E.root.updateMatrixWorld(true); E.bb = new THREE.Box3(); for (const { o } of E.meshes) E.bb.union(new THREE.Box3().setFromObject(o)); E.root.rotation.y = r0; E.root.updateMatrixWorld(true); } // its box (model frame, unturned), once
  const b = E.bb, pad = R * 0.03, sp = (im.model.spin || 0) * DEG, cs = Math.cos(sp), sn = Math.sin(sp);
  for (const wx of [b.min.x - pad, b.max.x + pad]) for (const wy of [b.min.y - pad, b.max.y + pad]) for (const wz of [b.min.z - pad, b.max.z + pad]) {
    const tx = cs * wx + sn * wz, tz = -sn * wx + cs * wz, Y = [0, 1, 2].map((i) => S.a1[i] * tx + S.up[i] * wy + S.a2[i] * tz + X[i]), zz = -Y[2]; // turned with the turntable, into camera coordinates
    if (zz < R * 0.05) return false; const x = S.P[0] + S.F * Y[0] / zz, y = S.P[1] - S.F * Y[1] / zz; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  let w = Math.ceil((x1 - x0) / s), h = Math.ceil((y1 - y0) / s); const big = 4096 / Math.max(w, h); if (big < 1) { w = Math.floor(w * big); h = Math.floor(h * big); x0 = c[0] - (c[0] - x0) * big; y0 = c[1] - (c[1] - y0) * big; } // (very close: the part round it)
  w = Math.max(64, w); h = Math.max(64, h);
  const ax = (c[0] - x0) / s, ay = (c[1] - y0) / s, M = im.m;
  if (Math.abs(w - im.w) < 2 && Math.abs(h - im.h) < 2 && Math.abs(x0 - M[4]) < s * 2 && Math.abs(y0 - M[5]) < s * 2) return false;
  im.w = w; im.h = h; im.m = [s, 0, 0, s, x0, y0]; im.model = { ...im.model, scene: { ...sc, ax, ay } }; im._cb = null; return true;
}
function m3Setup(im, scale) { // the scene and camera for one model as it is now (the library and the model must be loaded)
  const { THREE } = M3.lib, E = M3.cache.get(im.model.mid), m = im.model, cam = m.cam;
  const w = Math.max(16, Math.round(im.w * scale)), h = Math.max(16, Math.round(im.h * scale)), aspect = im.w / im.h;
  const R = M3.renderer || (M3.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, stencil: true }));
  R.localClippingEnabled = true; R.setPixelRatio(1); R.setSize(w, h, false); R.setClearColor(0x000000, 0);
  const shade = m.style === "shade", fx = shade ? 6 : 1.6; /* the shaded look: the ground and its shadows reach further than the model */
  const SV = m.scene ? m3SceneView(im) : null; // locked to the grid: the scene camera's window
  const B = SV ? { p: SV.pos, r: SV.right, u: SV.upC, el: 0 } : m3Basis(cam), rad = E.radius, dc = SV ? Math.max(1e-6, SV.depth) : cam.proj === "p2" ? Math.max(1e-6, B.p[0] * Math.sin(cam.az) + B.p[2] * Math.cos(cam.az)) : Math.hypot(...B.p); // near and far hug the model: depth stays precise (snapping); 2-point: its depth along the level view
  let C, near, far;
  if (SV) { near = Math.max(1e-4, dc / 200, dc - rad * fx); far = dc + rad * fx; C = new THREE.PerspectiveCamera(50, aspect, near, far); }
  else if (cam.proj === "ortho") { const hh = cam.dist * Math.tan(m3Fov(cam) / 2); near = dc - rad * fx; far = dc + rad * fx; C = new THREE.OrthographicCamera(-hh * aspect, hh * aspect, hh, -hh, near, far); }
  else { near = Math.max(1e-4, dc / 200, dc - rad * fx); far = dc + rad * fx; C = new THREE.PerspectiveCamera(m3Fov(cam) / DEG, aspect, near, far); }
  C.position.set(...B.p); C.up.set(0, 1, 0);
  if (SV) {
    C.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...SV.right), new THREE.Vector3(...SV.upC), new THREE.Vector3(...SV.back))); C.updateMatrixWorld(true);
    const [l, r, t, b] = SV.fr; C.projectionMatrix.makePerspective(l * near, r * near, t * near, b * near, near, far); C.projectionMatrixInverse.copy(C.projectionMatrix).invert();
  } else if (cam.proj === "p2") { /* 2-point: the camera looks level (verticals stay vertical) and the picture shifts up or down onto the model, like an architectural camera's rising front */
    C.lookAt(cam.target[0], B.p[1], cam.target[2]); C.updateMatrixWorld(true); C.updateProjectionMatrix();
    C.projectionMatrix.elements[9] -= Math.tan(B.el) / Math.tan(m3Fov(cam) / 2); C.projectionMatrixInverse.copy(C.projectionMatrix).invert();
  } else { C.lookAt(...cam.target); if (cam.roll) C.rotateZ(cam.roll); }
  C.updateMatrixWorld(true);
  const scene = new THREE.Scene();
  if (!shade) scene.add(new THREE.HemisphereLight(0xffffff, 0x77746e, 1.25)); /* (the shaded look brings its own sun and sky) */
  const key = new THREE.DirectionalLight(0xffffff, 2.2), la = (m.light ?? 135) * DEG, lx = Math.cos(la), ly = Math.sin(la); // the light: around the view (135° = upper left), from the camera's side
  const kd = SV ? SV.D : cam.dist, kt = SV ? [0, 0, 0] : cam.target;
  key.position.set(...[0, 1, 2].map((i) => B.p[i] + (B.r[i] * lx + B.u[i] * ly) * kd * 1.3)); key.target.position.set(...kt); if (!shade) scene.add(key, key.target);
  E.root.rotation.set(0, (m.spin || 0) * DEG, 0); scene.add(E.root); E.root.updateMatrixWorld(true);
  const planes = m3Planes(m, E), c = m.cut, cut = !!(c && c.axis), capOn = cut && (m.cap || "solid") !== "off";
  for (const w of E.writers) w.visible = capOn;
  E.cap.visible = capOn; E.cutLine.visible = cut;
  if (cut) {
    const a = c.axis.replace("-", ""), at = (c.at || 0) * E.radius, s = 2.6 * E.radius; // the cap plane covers the whole model (it is centred on it)
    E.cap.position.set(a === "x" ? at : 0, a === "y" ? at : 0, a === "z" ? at : 0); E.cap.rotation.set(a === "y" ? -Math.PI / 2 : 0, a === "x" ? Math.PI / 2 : 0, 0); E.cap.scale.set(s, s, 1);
    E.cap.material = m.cap === "hatch" ? m3Hatch(E) : E.capMat;
    if (m.cap === "hatch") E.hatch.map.repeat.set(s / (E.radius * 0.05), s / (E.radius * 0.05));
    const segs = m3Contour(E, c);
    if (E.cutLine.userData.key !== E.cutKey) { E.cutLine.geometry.dispose(); const gm = new THREE.BufferGeometry(); gm.setAttribute("position", new THREE.BufferAttribute(segs, 3)); E.cutLine.geometry = gm; E.cutLine.userData.key = E.cutKey; }
    E.root.updateMatrixWorld(true);
  }
  E.clay.clippingPlanes = E.depth.clippingPlanes = E.line.clippingPlanes = E.sBack.clippingPlanes = E.sFront.clippingPlanes = planes;
  for (const { mat } of E.meshes) for (const x of [].concat(mat)) if (x) x.clippingPlanes = planes;
  try { m3Sil(E, C, !SV && cam.proj === "ortho"); } catch (e) { console.warn("3D silhouettes:", e); E.silSegs = null; }
  return { THREE, R, scene, C, E, w, h, im, planes, near, far, ortho: !SV && cam.proj === "ortho", tanHalf: SV ? SV.tanHalf : Math.tan(m3Fov(cam) / 2) };
}
// ── the shaded look: a shading study. A sun (direction around the view, height, size) casts soft shadows onto a ground
// that is invisible except for its shadows (the paper shows through), with sky light for the contact shadow, on a matte,
// satin or glossy surface. Soft shadows are made by drawing the scene many times with the sun moved a little across its
// disc (and the sky light coming from another part of the sky each time) and averaging: shadows come out sharp where the
// object touches the ground and softer further away, as real ones do.
const M3_SUN = { az: -50, el: 40, soft: 4, kind: "sun", dist: 3 }; /* kind "lamp": a point light, dist × the set's size from the middle of its ground */ // −90° = from the left, 0° = from behind you, 90° = from the right, 180° = from behind the objects
const M3_SUNS = { left: { az: -35, el: 40 }, top: { az: 0, el: 88 }, right: { az: 35, el: 40 }, back: { az: 160, el: 30 } }; /* (not far off your line of sight: the light's vanishing points stay within reach of the picture) */
const M3_MATS = { matte: { r: 0.95, cc: 0, env: 0.12 }, satin: { r: 0.45, cc: 0, env: 0.5 }, gloss: { r: 0.24, cc: 1, env: 0.8 } }; /* (not sharper: the sun's samples would show as separate dots in the highlight) */
const m3SunOf = (m) => ({ ...M3_SUN, ...(m.sun || {}) });
const m3Clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function m3Light(S, m) { // the light as it stands in the scene: its direction from the middle of the ground (a sun: the direction to it), a lamp's position
  const { THREE, C, E } = S, V = THREE.Vector3, sun = m3SunOf(m), lamp = sun.kind === "lamp";
  /* around the view (the camera's level right and back), then up by its height */
  const rh = new V().setFromMatrixColumn(C.matrixWorld, 0).setY(0); if (rh.lengthSq() < 1e-8) rh.set(1, 0, 0); rh.normalize();
  const bh = new V(-rh.z, 0, rh.x), az = sun.az * DEG, el = m3Clamp(sun.el, 1, 90) * DEG;
  const dir = rh.clone().multiplyScalar(Math.sin(az) * Math.cos(el)).addScaledVector(bh, Math.cos(az) * Math.cos(el)).add(new V(0, Math.sin(el), 0)).normalize();
  const c0 = new V(0, E.floor, 0), D = E.radius * m3Clamp(+sun.dist || 3, 0.3, 20);
  return { sun, lamp, dir, rh, bh, c0, D, pos: lamp ? c0.clone().addScaledVector(dir, D) : null };
}
function m3Env(THREE, R) { // a soft studio round the objects, only for reflections (satin, glossy): a sky dome and two softboxes
  if (M3.env) return M3.env;
  const sc = new THREE.Scene(), dome = new THREE.SphereGeometry(10, 32, 16), col = [], p = dome.getAttribute("position");
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10, v = y > 0 ? 0.12 + 0.1 * y : 0.06 + 0.06 * (1 + y); /* dark: the reflections show, the shading isn't washed out */ col.push(v, v * 0.99, v * 0.96); }
  dome.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); sc.add(new THREE.Mesh(dome, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, s, k] of [[-6, 5, 4, 5, 6], [6, 3, 3, 3, 3]]) { const b = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(k), side: THREE.DoubleSide })); b.position.set(x, y, z); b.lookAt(0, 0, 0); sc.add(b); }
  const pm = new THREE.PMREMGenerator(R); M3.env = pm.fromScene(sc, 0.03).texture; pm.dispose(); return M3.env;
}
function m3Acc(THREE, w, h) { // the render targets for averaging (half floats: many passes add up without banding) and the two quads
  const A = M3.acc; if (A && A.w === w && A.h === h) return A;
  if (A) for (const k of ["pass", "sum", "n", "s", "d", "id"]) if (A[k]) A[k].dispose();
  const o = { type: THREE.HalfFloatType, stencilBuffer: true }, Q = M3.accQ || (M3.accQ = (() => {
    const vs = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", geo = new THREE.PlaneGeometry(2, 2);
    const add = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, k: { value: 1 } }, vertexShader: vs, fragmentShader: "uniform sampler2D t; uniform float k; varying vec2 vUv; void main() { gl_FragColor = texture2D(t, vUv) * k; }",
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true, depthTest: false, depthWrite: false });
    /* the sum is linear light, premultiplied: back to straight colour, into sRGB, premultiplied again for the canvas */
    const out = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: vs, blending: THREE.NoBlending, depthTest: false, depthWrite: false,
      fragmentShader: "uniform sampler2D t; varying vec2 vUv; void main() { vec4 c = texture2D(t, vUv); float a = clamp(c.a, 0.0, 1.0); vec3 r = c.a > 1e-4 ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0.0); r = mix(r * 12.92, 1.055 * pow(r, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, r)); gl_FragColor = vec4(r * a, a); }" });
    const mk = (mat) => { const s = new THREE.Scene(); s.add(new THREE.Mesh(geo, mat)); return s; };
    return { add, out, sAdd: mk(add), sOut: mk(out), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
  })());
  return (M3.acc = { w, h, Q, pass: new THREE.WebGLRenderTarget(w, h, { ...o, samples: 4 }), sum: new THREE.WebGLRenderTarget(w, h, o) });
}
function m3Shade(S, m, scale, g) {
  const { THREE, R, scene, C, E, w, h, planes } = S, sun = m3SunOf(m), mt = M3_MATS[m.mat] || M3_MATS.matte, Rr = E.radius, V = THREE.Vector3;
  const env = m3Env(THREE, R), A = m3Acc(THREE, w, h), N = scale < 1 ? 8 : 64, /* (full size ≈ 0.1 s; half size while dragging) */ sz = scale < 1 ? 1024 : 2048;
  const mat = E.shadeMat || (E.shadeMat = new THREE.MeshPhysicalMaterial({ color: 0xe2ded6, side: THREE.DoubleSide, clearcoatRoughness: 0.2 }));
  if (E.shadeKey !== (m.mat || "matte")) { E.shadeKey = m.mat || "matte"; Object.assign(mat, { roughness: mt.r, clearcoat: mt.cc, envMapIntensity: mt.env }); mat.needsUpdate = true; }
  mat.envMap = env; mat.clippingPlanes = planes;
  for (const { o } of E.meshes) { o.material = mat; o.castShadow = o.receiveShadow = true; }
  for (const e of E.edges) e.visible = false; E.silLine.visible = false;
  R.shadowMap.enabled = true; R.shadowMap.type = THREE.VSMShadowMap; /* (VSM: each light's own smooth blur; PCF goes blocky when blurred wide) */
  const LT = m3Light(S, m), dir = LT.dir;
  const t1 = new V().crossVectors(dir, Math.abs(dir.y) > 0.99 ? new V(1, 0, 0) : new V(0, 1, 0)).normalize(), t2 = new V().crossVectors(dir, t1);
  const hc = -E.floor, light = (k, rad) => { /* a shadow-casting light whose shadow box holds the model and its shadow on the ground */
    const L = new THREE.DirectionalLight(0xffffff, k); L.castShadow = true; L.shadow.mapSize.set(sz, sz); L.shadow.bias = -0.0005; L.shadow.normalBias = Rr * 0.004; L.shadow.radius = rad * sz / 2048; L.shadow.blurSamples = 12;
    const c = L.shadow.camera; c.left = c.bottom = -Rr * 1.05; c.right = c.top = Rr * 1.05; c.near = Rr * 0.5; scene.add(L, L.target); return L;
  };
  const spot = (k, rad) => { /* a lamp: a point light as a cone that holds the model (its shadows lie inside that cone); no fall-off, so it reads like the sun's shading */
    const L = new THREE.SpotLight(0xffffff, k, 0, 1, 0, 0); L.castShadow = true; L.shadow.mapSize.set(sz, sz); L.shadow.bias = -0.0005; L.shadow.normalBias = Rr * 0.004; L.shadow.radius = rad * sz / 2048; L.shadow.blurSamples = 12; scene.add(L, L.target); return L;
  };
  const aimLamp = (L, p) => { const d = p.length(), c = L.shadow.camera; L.position.copy(p); L.target.position.set(0, 0, 0); L.angle = Math.min(80 * DEG, Math.asin(Math.min(0.98, Rr * 1.05 / Math.max(d, 1e-9))) + 3 * DEG); c.near = Math.max(Rr * 0.02, d - Rr * 1.1); c.far = d + Rr * 14; c.updateProjectionMatrix(); };
  const Ls = LT.lamp ? spot(2.7, 2) : light(2.7, 2), Lk = light(0.9, 48), /* the sky's shadows blurred wide: a smooth pool, not separate blots */ hemi = new THREE.HemisphereLight(0xffffff, 0x8f8a80, 0.32); scene.add(hemi);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ color: 0x1c1a17, opacity: 0.55 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = E.floor; ground.scale.setScalar(Rr * 40); ground.receiveShadow = true; scene.add(ground);
  const aim = (L, d) => { L.position.copy(d).multiplyScalar(Rr * 2); L.target.position.set(0, 0, 0); L.shadow.camera.far = Rr * 3 + (hc + Rr) / Math.max(0.05, d.y) + Rr; L.shadow.camera.updateProjectionMatrix(); };
  const aimS = (ja, jb) => LT.lamp ? aimLamp(Ls, LT.pos.clone().addScaledVector(t1, ja * LT.D).addScaledVector(t2, jb * LT.D)) : aim(Ls, dir.clone().addScaledVector(t1, ja).addScaledVector(t2, jb).normalize()); /* the light, moved a little across its own size */
  const tan = Math.tan(Math.max(0, sun.soft || 0) * DEG), ga = Math.PI * (3 - Math.sqrt(5)), skyMax = 1 - Math.sin(50 * DEG) ** 2;
  R.setRenderTarget(A.sum); R.setClearColor(0x000000, 0); R.clear(); A.Q.add.uniforms.t.value = A.pass.texture; A.Q.add.uniforms.k.value = 1 / N;
  for (let i = 0; i < N; i++) {
    const r = tan * Math.sqrt((i + 0.5) / N), a = i * ga; /* sun: spread evenly over its disc */
    aimS(r * Math.cos(a), r * Math.sin(a));
    const u = (i + 0.5) / N * skyMax, s = Math.sqrt(u), b = i * ga + 1.3; /* sky: cosine-weighted over the high sky (above 50°): a soft pool of shadow round each foot, no long streaks */
    aim(Lk, new V(s * Math.cos(b), Math.sqrt(1 - u), s * Math.sin(b)));
    R.setRenderTarget(A.pass); R.clear(); R.render(scene, C);
    R.setRenderTarget(A.sum); R.autoClear = false; R.render(A.Q.sAdd, A.Q.cam); R.autoClear = true;
  }
  let lab = null;
  if (m.values) lab = m3ZonePass(S, m, A, { Ls, Lk, hemi, ground, dir, aim0: () => aimS(0, 0), lamp: LT.lamp }); /* value steps or named zones instead of the full shading */
  else { R.setRenderTarget(null); R.clear(); A.Q.out.uniforms.t.value = A.sum.texture; R.render(A.Q.sOut, A.Q.cam); }
  g.drawImage(R.domElement, 0, 0);
  if (lab) m3Labels(g, lab, w, h, 1 / Math.max(1, Math.hypot(S.im.m[0], S.im.m[1]) / 0.8)); /* (a picture enlarged on the canvas, as a study with more objects is: its labels no larger than usual) */
  scene.remove(Ls, Ls.target, Lk, Lk.target, hemi, ground); Ls.dispose(); Lk.dispose(); ground.geometry.dispose(); ground.material.dispose();
  for (const { o } of E.meshes) o.castShadow = o.receiveShadow = false;
}
// ── study views on the shaded look: value steps, named zones (a value plan) and the shadow construction ──
// Zones come from the form, not from how bright the picture is: each pixel's surface direction against the sun (from a
// normal pass), whether the sun reaches it (a hard-shadow pass) and the ground's shadow. 3 and 5 values merge the zones.
const M3_ZONES = ["", "highlight", "light", "halftone", "core shadow", "reflected light", "cast shadow", "occlusion shadow"];
const M3_TONES = { //  –   high  light half  core  refl  cast  occl  (sRGB grey)
  zones: [0, 0.99, 0.86, 0.68, 0.27, 0.46, 0.36, 0.17],
  5: [0, 0.9, 0.9, 0.68, 0.28, 0.48, 0.37, 0.37],
  3: [0, 0.92, 0.92, 0.64, 0.33, 0.33, 0.33, 0.33],
};
function m3ZoneQ(THREE) { // the quad that sorts pixels into zones: as tones (onto the canvas) or as zone numbers (to find label spots)
  if (M3.zoneQ) return M3.zoneQ;
  const mat = new THREE.ShaderMaterial({ uniforms: { tN: { value: null }, tS: { value: null }, tA: { value: null }, tD: { value: null }, useD: { value: 0 }, Lv: { value: new THREE.Vector3() }, px: { value: new THREE.Vector2() }, tone: { value: new Array(8).fill(0) }, idOut: { value: 0 } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", blending: THREE.NoBlending, depthTest: false, depthWrite: false,
    fragmentShader: `uniform sampler2D tN, tS, tA, tD; uniform float useD; uniform vec3 Lv; uniform vec2 px; uniform float tone[8]; uniform float idOut; varying vec2 vUv;
      int zone(vec2 uv, out float cov) {
        vec4 n4 = texture2D(tN, uv); cov = clamp(n4.a, 0.0, 1.0);
        if (n4.a > 0.5) {
          vec3 n = normalize(n4.rgb / n4.a * 2.0 - 1.0); float d = dot(n, Lv); if (useD > 0.5) { vec4 d4 = texture2D(tD, uv); float dl = d4.r / max(d4.a, 1e-4); d = dl > 0.03 ? dl : min(d, 0.03); } /* (a lamp: its direction differs from place to place, so the lit side is read from an unshadowed pass) */ vec4 s4 = texture2D(tS, uv); float s = s4.r / max(s4.a, 1e-4);
          if (d > 0.08) { if (s < 0.5 * d) return 6; if (d > 0.93) return 1; if (d > 0.45) return 2; return 3; }
          return d > -0.35 ? 4 : 5;
        }
        float a = texture2D(tA, uv).a; cov = 1.0; if (a < 0.2) return 0;
        for (int i = 1; i <= 6; i++) if (texture2D(tN, uv + vec2(0.0, px.y * float(i) * 2.0)).a > 0.5) return 7; /* the object just above: where it meets the ground */
        return 6;
      }
      void main() {
        float cov; int z = zone(vUv, cov);
        if (idOut > 0.5) { gl_FragColor = vec4(float(z) / 16.0, 0.0, 0.0, 1.0); return; }
        if (z == 0) { gl_FragColor = vec4(0.0); return; }
        float t = tone[0]; for (int i = 1; i < 8; i++) if (i == z) t = tone[i];
        gl_FragColor = vec4(vec3(t, t * 0.985, t * 0.96) * cov, cov);
      }` });
  const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  return (M3.zoneQ = { mat, s });
}
function m3ZonePass(S, m, A, sh) { // after the shaded passes: the normal and hard-shadow passes, then the zones onto the canvas; → label spots
  const { THREE, R, scene, C, E, w, h, planes } = S, { Ls, Lk, hemi, ground, dir, aim0, lamp } = sh, Z = m3ZoneQ(THREE);
  const rt = (k, o) => A[k] || (A[k] = new THREE.WebGLRenderTarget(o.w || w, o.h || h, o.t));
  const tN = rt("n", { t: { type: THREE.HalfFloatType, samples: 4 } }), tS = rt("s", { t: { type: THREE.HalfFloatType, samples: 4 } });
  const nrm = E.zNrm || (E.zNrm = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide })), lam = E.zLam || (E.zLam = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
  nrm.clippingPlanes = lam.clippingPlanes = planes;
  ground.visible = hemi.visible = Lk.visible = false; Ls.intensity = Math.PI; aim0(); /* (a Lambert surface lit by π shows n·l) */
  R.setClearColor(0x000000, 0);
  for (const { o } of E.meshes) o.material = lam; R.setRenderTarget(tS); R.clear(); R.render(scene, C);
  if (lamp) { const tD = rt("d", { t: { type: THREE.HalfFloatType, samples: 4 } }); Ls.castShadow = false; R.setRenderTarget(tD); R.clear(); R.render(scene, C); Ls.castShadow = true; Z.mat.uniforms.tD.value = tD.texture; } Z.mat.uniforms.useD.value = lamp ? 1 : 0;
  for (const { o } of E.meshes) o.material = nrm; R.setRenderTarget(tN); R.clear(); R.render(scene, C);
  ground.visible = hemi.visible = Lk.visible = true;
  const U = Z.mat.uniforms; U.tN.value = tN.texture; U.tS.value = tS.texture; U.tA.value = A.sum.texture; U.Lv.value.copy(dir).transformDirection(C.matrixWorldInverse); U.px.value.set(1 / w, 1 / h); U.tone.value = M3_TONES[m.values] || M3_TONES.zones;
  U.idOut.value = 0; R.setRenderTarget(null); R.clear(); R.render(Z.s, A.Q.cam);
  if (m.values !== "zones") return null;
  const iw = 256, ih = Math.round(256 * h / w), tI = rt("id", { w: iw, h: ih, t: {} }), buf = new Uint8Array(iw * ih * 4);
  U.px.value.set(1 / iw, 1 / ih); U.idOut.value = 1; R.setRenderTarget(tI); R.render(Z.s, A.Q.cam); R.readRenderTargetPixels(tI, 0, 0, iw, ih, buf); R.setRenderTarget(null); U.idOut.value = 0;
  const id = new Uint8Array(iw * ih); for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) id[(ih - 1 - y) * iw + x] = Math.round(buf[(y * iw + x) * 4] / 255 * 16);
  const spots = [];
  for (let z = 1; z < 8; z++) { /* the point deepest inside each zone (furthest from its edge): where its label points */
    const D = new Float32Array(iw * ih); let n = 0;
    for (let i = 0; i < D.length; i++) if (id[i] === z) { D[i] = 1e9; n++; }
    if (n < 6) continue;
    const at = (x, y) => x < 0 || y < 0 || x >= iw || y >= ih ? 0 : D[y * iw + x];
    for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const i = y * iw + x; if (D[i]) D[i] = Math.min(D[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4, at(x + 1, y - 1) + 1.4); }
    let best = -1, bi = 0;
    for (let y = ih - 1; y >= 0; y--) for (let x = iw - 1; x >= 0; x--) { const i = y * iw + x; if (D[i]) { D[i] = Math.min(D[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4, at(x - 1, y + 1) + 1.4); if (D[i] > best) { best = D[i]; bi = i; } } }
    spots.push({ z, x: ((bi % iw) + 0.5) / iw * w, y: (Math.floor(bi / iw) + 0.5) / ih * h });
  }
  let cx = 0, cn = 0; for (let i = 0; i < id.length; i++) if (id[i] >= 1 && id[i] <= 5) { cx += i % iw; cn++; }
  return { spots, cx: cn ? cx / cn / iw * w : w / 2 };
}
function m3Labels(g, L, w, h, k = 1) { // each zone's name beside the picture's objects, a leader line to its spot
  const fs = Math.max(9, Math.round(h * 0.022 * k)), lw = Math.max(1, h / 900 * k), gap = fs * 1.5;
  g.save(); g.font = `600 ${fs}px system-ui, -apple-system, sans-serif`; g.textBaseline = "middle"; g.lineJoin = "round";
  for (const side of [-1, 1]) {
    const S = L.spots.filter((s) => (s.x < L.cx ? -1 : 1) === side).sort((a, b) => a.y - b.y);
    const xs = S.length ? (side < 0 ? Math.min(...S.map((s) => s.x)) : Math.max(...S.map((s) => s.x))) + side * h * 0.1 * k : 0;
    let y0 = -1e9; for (const s of S) { s.ly = Math.max(s.y, y0 + gap); y0 = s.ly; }
    const over = S.length ? S[S.length - 1].ly - (h - fs) : 0; if (over > 0) for (const s of S) s.ly -= over;
    for (const s of S) {
      const t = M3_ZONES[s.z], tw = g.measureText(t).width, lx = Math.max(4, Math.min(w - tw - 4, side < 0 ? xs - tw : xs)), ex = side < 0 ? lx + tw + fs * 0.3 : lx - fs * 0.3;
      g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = lw * 4; g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(ex, s.ly); g.stroke();
      g.strokeStyle = "#2a2724"; g.lineWidth = lw; g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(ex, s.ly); g.stroke();
      g.fillStyle = "#2a2724"; g.beginPath(); g.arc(s.x, s.y, lw * 2.6, 0, 7); g.fill();
      g.strokeStyle = "rgba(255,255,255,0.92)"; g.lineWidth = fs * 0.3; g.strokeText(t, lx, s.ly); g.fillText(t, lx, s.ly);
    }
  }
  g.restore();
}
// The shadow lines, as a shadow is constructed by hand. Each key point of a form (a box's top corners, a round form's
// top centre, a sphere's centre, a lying cylinder's two end centres) has a light ray through it and a ground line through
// the point below it on the ground: where the two cross is its shadow.
//  · a sun (parallel rays): the rays run to the light's vanishing point, the ground lines to the shadow's vanishing point,
//    which lies on the horizon straight above or below the light's (one vertical line through both);
//  · a lamp (a point light): the rays start at the lamp, the ground lines at its foot, the point on the ground under it.
// Worked out here in the picture's own 0…1 coordinates and drawn on the canvas (m3ConsDraw), so the lines reach their
// vanishing points beyond the picture's edge and stay crisp at any zoom. A guide like the grid: not part of the picture.
const m3ConsKey = (im) => { const m = im.model; return JSON.stringify([m.mid, m.cam, m.spin || 0, m.sun || 0, m.scene ? [m.scene, im.m] : 0, im.w, im.h]); };
function m3Construct(S, im) {
  const { THREE, C, E } = S, m = im.model, V = THREE.Vector3, LT = m3Light(S, m), dir = LT.dir, fy = E.floor, Rr = E.radius;
  const PV = new THREE.Matrix4().multiplyMatrices(C.projectionMatrix, C.matrixWorldInverse);
  const hp = (x, y, z, wv) => { const v = new THREE.Vector4(x, y, z, wv).applyMatrix4(PV); return [(v.x + v.w) / 2, (v.w - v.y) / 2, v.w]; }; /* homogeneous picture point (0…1 across and down) */
  const fin = (q) => Math.abs(q[2]) > 1e-6 * (Math.abs(q[0]) + Math.abs(q[1]) + 1e-9) ? [q[0] / q[2], q[1] / q[2]] : null; /* (null: at infinity, the lines are parallel) */
  const pt = (p) => { const q = hp(p.x, p.y, p.z, 1); return q[2] > 1e-9 ? [q[0] / q[2], q[1] / q[2]] : null; }; /* (null: behind the camera) */
  const out = { key: m3ConsKey(im), lamp: LT.lamp, hor: null, L: null, F: null, vd: null, front: false, parts: [] };
  /* the horizon: through the vanishing points of two level directions (none in Ortho: it is at infinity) */
  const h1 = hp(1, 0, 0, 0), h2 = hp(0, 0, 1, 0), Lh = [h1[1] * h2[2] - h1[2] * h2[1], h1[2] * h2[0] - h1[0] * h2[2], h1[0] * h2[1] - h1[1] * h2[0]];
  if (Math.hypot(Lh[0], Lh[1]) > 1e-9 * Math.abs(Lh[2]) && Math.hypot(Lh[0], Lh[1]) > 1e-12) out.hor = Math.abs(Lh[1]) >= Math.abs(Lh[0]) ? [[0, -Lh[2] / Lh[1]], [1, -(Lh[0] + Lh[2]) / Lh[1]]] : [[-Lh[2] / Lh[0], 0], [-(Lh[1] + Lh[2]) / Lh[0], 1]];
  /* the light and the point its ground lines run to */
  const hz = Math.hypot(dir.x, dir.z) > 1e-3;
  if (LT.lamp) { out.L = pt(LT.pos); out.F = pt(new V(LT.pos.x, fy, LT.pos.z)); }
  else { const lq = hp(dir.x, dir.y, dir.z, 0); out.L = fin(lq); out.front = lq[2] > 0; /* (the sun itself is in front of you; else this is the point opposite it) */ out.F = hz ? fin(hp(-dir.x, 0, -dir.z, 0)) : null; }
  { const A = out.F || out.L, vvH = hp(0, 1, 0, 0), vv = fin(vvH); /* the vertical through them (toward the verticals' own vanishing point, when there is one) */
    if (A) { const d = vv ? [vv[0] - A[0], vv[1] - A[1]] : [vvH[0], vvH[1]], l = Math.hypot(d[0], d[1]); if (l > 1e-12) out.vd = [d[0] / l, d[1] / l]; } }
  const shadowOf = LT.lamp ? (p) => { const dy = LT.pos.y - p.y; if (dy < Rr * 1e-4) return null; /* (level with the lamp or above it: no shadow on the ground) */ return LT.pos.clone().addScaledVector(p.clone().sub(LT.pos), (LT.pos.y - fy) / dy); }
    : (p) => p.clone().addScaledVector(dir, -(p.y - fy) / dir.y);
  /* the parts: each study object, else the whole model; their key points and shadow outlines */
  const parts = []; E.root.traverse((o) => { if (o.userData && o.userData.part && o.userData.part !== "study") parts.push(o); });
  if (!parts.length) parts.push(E.root);
  for (const P of parts) {
    const vs = [], keys = []; P.updateMatrixWorld(true);
    P.traverse((o) => { if (!o.isMesh || !o.geometry || !o.geometry.getAttribute("position")) return; const pa = o.geometry.getAttribute("position"), st = Math.max(1, Math.floor(pa.count / 3000)); for (let i = 0; i < pa.count; i += st) vs.push(new V().fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld)); });
    if (!vs.length) continue;
    const inv = new THREE.Matrix4().copy(P.matrixWorld).invert(), lb = new THREE.Box3(); for (const v of vs) lb.expandByPoint(v.clone().applyMatrix4(inv)); /* its own box, turned with it */
    const Lw = (x, y, z) => new V(x, y, z).applyMatrix4(P.matrixWorld), k = P.userData.part, c = new V(); lb.getCenter(c);
    if (k === "box") for (const [x, z] of [[0, 0], [1, 0], [1, 1], [0, 1]]) keys.push(Lw(x ? lb.max.x : lb.min.x, lb.max.y, z ? lb.max.z : lb.min.z));
    else if (k === "sphere") keys.push(Lw(c.x, c.y, c.z));
    else if (k === "cylinderH") keys.push(Lw(c.x, c.y, lb.min.z), Lw(c.x, c.y, lb.max.z));
    else keys.push(Lw(c.x, lb.max.y, c.z));
    /* the shadow outline: every point along its ray onto the ground, the hull of those (the form's base included) */
    const gp = vs.map((v) => (v.y - fy < Rr * 1e-5 ? v : shadowOf(v))).filter(Boolean).map((v) => [v.x, v.z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
    for (const p of gp) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = gp.length - 1; i >= 0; i--) { const p = gp[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    const hg = lo.slice(0, -1).concat(up.slice(0, -1)), hull = hg.map(([x, z]) => pt(new V(x, fy, z)));
    const part = { hull: hull.length > 2 && hull.every(Boolean) ? hull : null, keys: [] };
    for (const T of keys) {
      const Sx = shadowOf(T); if (!Sx) continue;
      if (k === "box" && hg.length > 2 && !hg.some(([x, z]) => Math.hypot(x - Sx.x, z - Sx.z) < Rr * 2e-3)) continue; /* a corner whose shadow falls inside the outline: its lines would only clutter */
      const t = pt(T), b = pt(new V(T.x, fy, T.z)), s = pt(Sx); if (t && b && s) part.keys.push({ t, b, s });
    }
    out.parts.push(part);
  }
  return out;
}
function m3ConsOf(im) { // an image's shadow lines, worked out again when its model, camera or light changed (a drawing just opened, undo)
  const m = im.model; if (!m || !m.cons || m.style !== "shade") return null;
  if (im._cons && (im._cons.key === m3ConsKey(im) || (live && live.kind === "cam3d"))) return im._cons; /* (during a drag each preview brings its own) */
  const E = M3.cache.get(m.mid);
  if (E && M3.lib) { let S = null; try { S = m3Setup(im, 1); im._cons = m3Construct(S, im); } catch (e) { console.warn("3D shadow lines:", e); im._cons = { key: m3ConsKey(im), parts: [] }; } finally { if (S) S.scene.remove(S.E.root); } return im._cons; }
  if (!im._consBusy) { im._consBusy = true; m3Lib().then(() => m3Entry(m)).then(() => draw()).catch(() => {}).finally(() => { im._consBusy = false; }); }
  return im._cons || null;
}
function m3RenderNow(im, scale = 1) { // → a canvas with the model as the camera sees it; full size also finds its snap points
  const S = m3Setup(im, scale), { R, scene, C, E, w, h } = S, st = im.model.style || "clay";
  const out = document.createElement("canvas"); out.width = w; out.height = h; const g = out.getContext("2d");
  const pass = (look) => { for (const { o, mat } of E.meshes) o.material = look === "color" ? mat : look === "edges" ? E.depth : E.clay; for (const e of E.edges) e.visible = look === "edges"; E.silLine.visible = look === "edges"; R.render(scene, C); };
  const thick = () => { const k = Math.max(1, Math.round(scale * im.w / 2048 * 1.7)); for (const [ox, oy] of [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k]]) g.drawImage(R.domElement, ox, oy); }; // WebGL lines are 1 px: laid a px apart, they read as a pen line
  if (st === "edges") { pass("edges"); thick(); }
  else if (st === "ghost") { pass("clay"); g.globalAlpha = 0.4; g.drawImage(R.domElement, 0, 0); pass("edges"); g.globalAlpha = 0.85; thick(); g.globalAlpha = 1; } // faded clay, its edges on top
  else if (st === "texedges") { pass("color"); g.drawImage(R.domElement, 0, 0); pass("edges"); thick(); } // its textures with its edges (and silhouettes) on top, to trace
  else if (st === "shade") m3Shade(S, im.model, scale, g);
  else { pass(st); g.drawImage(R.domElement, 0, 0); }
  im._cons = null; if (st === "shade" && im.model.cons) { try { im._cons = m3Construct(S, im); } catch (e) { console.warn("3D shadow lines:", e); } } /* (drawn on the canvas: m3ConsDraw) */
  if (scale === 1) { try { im.snap = m3SnapCompute(im, S); } catch (e) { console.warn("3D snap points:", e); im.snap = { pts: [], segs: [] }; } }
  scene.remove(E.root); return out;
}

// ── snapping to the model ── its sharp edges' corners and the edges themselves, where the camera sees them: a depth
// picture (1024 px wide) says what is in front, so corners and edges behind the model are left out. In the picture's
// pixels (im.snap), placed on the canvas by the picture's position (snapTargets → m3SnapTargets).
function m3SnapCompute(im, S) {
  const { THREE, R, scene, C, E, planes, near, far, ortho } = S, w = 1024, h = Math.max(16, Math.round(1024 * im.h / im.w));
  if (!M3.rt || M3.rt.width !== w || M3.rt.height !== h) { if (M3.rt) M3.rt.dispose(); M3.rt = new THREE.WebGLRenderTarget(w, h, { stencilBuffer: true }); }
  const dm = M3.dm || (M3.dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }));
  dm.clippingPlanes = planes;
  for (const { o } of E.meshes) o.material = dm; for (const e of E.edges) e.visible = false;
  const capMat = E.cap.material, lineOn = E.cutLine.visible; E.cap.material = E.capDepth; E.cutLine.visible = false; const silOn = E.silLine.visible; E.silLine.visible = false;
  R.setRenderTarget(M3.rt); R.setClearColor(0xffffff, 1); R.clear(); R.render(scene, C);
  const px = new Uint8Array(w * h * 4); R.readRenderTargetPixels(M3.rt, 0, 0, w, h, px); R.setRenderTarget(null); R.setClearColor(0x000000, 0);
  E.cap.material = capMat; E.cutLine.visible = lineOn; E.silLine.visible = silOn;
  const UF = [1 / 16777216, 1 / 65536, 1 / 256, 1].map((f) => f * 255 / 256 / 255); // three's RGBA depth packing
  const lin = (d) => ortho ? near + d * (far - near) : 2 * near * far / (far + near - (2 * d - 1) * (far - near)); // depth → distance along the view
  const zAt = (x, y) => { let best = -Infinity; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = Math.max(0, Math.min(w - 1, x + i)), Y = Math.max(0, Math.min(h - 1, y + j)), k = ((h - 1 - Y) * w + X) * 4; const d = px[k] * UF[0] + px[k + 1] * UF[1] + px[k + 2] * UF[2] + px[k + 3] * UF[3]; if (d > best) best = d; } return lin(best); }; /* the farthest of the 9 px: a point on an outline (where a round surface turns away, its neighbours much nearer) or next to the background is seen; hidden means behind all of them */
  const tol = E.radius * 0.008, v = new THREE.Vector3(), sx = im.w / w, sy = im.h / h;
  if (E.dense === undefined) E.dense = E.meshes.reduce((n, { o }) => n + (o.geometry.index ? o.geometry.index.count : (o.geometry.getAttribute("position") || { count: 0 }).count) / 3, 0) > 150000;
  if (E.dense) return m3Outline(px, w, h, UF, lin, E.radius, ortho ? 2 * S.C.top / h : 2 * S.tanHalf / h, ortho, sx, sy); /* a dense mesh (a scan): its creases are noise — snap to the outline it shows instead */
  const proj = (p) => { v.copy(p).project(C); if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z < -1 || v.z > 1) return null; const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h; return { x, y, vis: lin(v.z * 0.5 + 0.5) <= zAt(Math.round(x), Math.round(y)) + tol }; };
  const pts = [], segs = [], lines = [], V = new Map(), K = [], q = 1e-4 * E.radius; let n = 0; // V: each edge end once (3D) with the directions of its edges; K: every edge piece by its ends (+ seen or not)
  const key = (P3) => `${Math.round(P3.x / q)},${Math.round(P3.y / q)},${Math.round(P3.z / q)}`;
  const addSeg = (a, b) => { // one piece of an edge, silhouette or section line (world coordinates)
    if (a.distanceTo(b) < q || K.length >= 3 * 48000) return;
    const A = proj(a), Bp = proj(b), M = proj(a.clone().add(b).multiplyScalar(0.5)); if (!A || !Bp) return;
    const ka = key(a), kb = key(b); if (ka === kb) return;
    for (const [k, P3, P2, Q3] of [[ka, a, A, b], [kb, b, Bp, a]]) { let r = V.get(k); if (!r) { if (V.size >= 40000) continue; r = { x: P2.x * sx, y: P2.y * sy, vis: P2.vis, d: [] }; V.set(k, r); } if (r.d.length < 3) r.d.push(Q3.clone().sub(P3).normalize()); }
    const vis = !!(M && M.vis && (A.vis || Bp.vis)) && segs.length < 48000;
    if (vis) segs.push(A.x * sx, A.y * sy, Bp.x * sx, Bp.y * sy);
    K.push(ka, kb, vis ? 1 : 0);
  };
  for (const e of E.edges) {
    const pos = e.geometry.getAttribute("position"); if (!pos) continue;
    for (let i = 0; i + 1 < pos.count && n < 40000; i += 2, n += 2) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(e.matrixWorld), b = new THREE.Vector3().fromBufferAttribute(pos, i + 1).applyMatrix4(e.matrixWorld);
      let cut = false; // an edge through the section ends on it: that end is a corner of the section
      for (const P of planes) { const da = P.distanceToPoint(a), db = P.distanceToPoint(b); if (da < 0 && db < 0) { cut = true; break; } if (da < 0) a.lerp(b, da / (da - db)); else if (db < 0) b.lerp(a, db / (db - da)); }
      if (!cut) addSeg(a, b);
    }
  }
  const ok = (p) => planes.every((P) => P.distanceToPoint(p) >= -1e-6 * E.radius);
  for (const cs of [E.cutLine.visible && E.cutSegs, E.silSegs]) if (cs) for (let i = 0; i + 5 < cs.length; i += 6) {
    const a = new THREE.Vector3(cs[i], cs[i + 1], cs[i + 2]).applyMatrix4(E.root.matrixWorld), b = new THREE.Vector3(cs[i + 3], cs[i + 4], cs[i + 5]).applyMatrix4(E.root.matrixWorld);
    if (ok(a) && ok(b)) addSeg(a, b);
  }
  // Corners: only where the model has one — an end where 1 or 3+ lines meet (also where a silhouette, the outline of a
  // round part, meets a rim), or where two turn by more than 30°. The points along a curved edge (its tessellation) aren't.
  const adj = new Map(); for (let i = 0; i < K.length; i += 3) for (const k of [K[i], K[i + 1]]) { const l = adj.get(k); if (l) l.push(i); else adj.set(k, [i]); }
  const deg = (k) => (adj.get(k) || []).length;
  const corner = (k) => { const r = V.get(k); return !!r && (deg(k) !== 2 || r.d.length < 2 || r.d[0].dot(r.d[1]) > -0.866); };
  const through = (k) => { const r = V.get(k); return !!r && deg(k) === 2 && r.d.length === 2 && r.d[0].dot(r.d[1]) < -0.9997; }; // straight on (within 1.4°): the same line
  for (const [k, r] of V) if (r.vis && corner(k) && pts.length < 12000) pts.push(r.x, r.y);
  // Straight lines: runs of pieces going straight on, from a corner to a corner, seen whole. Only these give the Line
  // tool's extensions and parallels, and a middle to snap to — a curved edge's pieces sent lines off at random angles.
  const seen = new Uint8Array(K.length / 3);
  for (let i = 0; i < K.length; i += 3) {
    if (seen[i / 3]) continue; seen[i / 3] = 1; let vis = K[i + 2]; const ends = [];
    for (const k0 of [K[i], K[i + 1]]) {
      let k = k0, from = i;
      while (through(k)) { const l = adj.get(k), j = l[0] === from ? l[1] : l[0]; if (seen[j / 3]) break; seen[j / 3] = 1; vis &= K[j + 2]; k = K[j] === k ? K[j + 1] : K[j]; from = j; }
      ends.push(k);
    }
    if (vis && ends[0] !== ends[1] && corner(ends[0]) && corner(ends[1]) && lines.length < 24000) { const r0 = V.get(ends[0]), r1 = V.get(ends[1]); lines.push(r0.x, r0.y, r1.x, r1.y); }
  }
  return { pts, segs, lines };
}
// The outline a dense model (a 3D scan) shows, from the depth picture: where it meets the background and where its depth
// jumps (a chair leg in front of the floor). Traced along pixel edges, smoothed into straight pieces (1.2 px); corners
// where it turns sharply or lines meet; straight lines (the Line tool's extensions) where a long piece has corners at both ends.
function m3Outline(px, w, h, UF, lin, rad, foot, ortho, sx, sy) {
  const N = w * h, Z = new Float32Array(N), F = new Uint8Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = ((h - 1 - y) * w + x) * 4, d = px[k] * UF[0] + px[k + 1] * UF[1] + px[k + 2] * UF[2] + px[k + 3] * UF[3]; if (d < 0.99995) { F[y * w + x] = 1; Z[y * w + x] = lin(d); } }
  const minJ = rad * 0.02, jump = (a, b) => Math.abs(Z[a] - Z[b]) > Math.max(minJ, 25 * foot * (ortho ? 1 : Math.min(Z[a], Z[b]))); // more than a surface at a 2° graze would step
  const W1 = w + 1, NV = W1 * (h + 1), adj = new Map(), add = (a, b) => { let l = adj.get(a); if (!l) adj.set(a, (l = [])); l.push(b); l = adj.get(b); if (!l) adj.set(b, (l = [])); l.push(a); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x;
    if (x + 1 < w && (F[i] !== F[i + 1] || (F[i] && jump(i, i + 1)))) add(y * W1 + x + 1, (y + 1) * W1 + x + 1);
    if (y + 1 < h && (F[i] !== F[i + w] || (F[i] && jump(i, i + w)))) add((y + 1) * W1 + x, (y + 1) * W1 + x + 1);
  }
  const seen = new Set(), ek = (a, b) => (a < b ? a * NV + b : b * NV + a), chains = [];
  const walk = (a, b) => { const P = [a, b]; seen.add(ek(a, b)); let prev = a, cur = b; for (;;) { const nb = adj.get(cur); if (nb.length !== 2) break; const nx = nb[0] === prev ? nb[1] : nb[0]; if (seen.has(ek(cur, nx))) break; seen.add(ek(cur, nx)); P.push(nx); prev = cur; cur = nx; } return P; };
  for (const [v, nb] of adj) if (nb.length !== 2) for (const u of nb) if (!seen.has(ek(v, u))) chains.push(walk(v, u));
  for (const [v, nb] of adj) for (const u of nb) if (!seen.has(ek(v, u))) chains.push(walk(v, u)); // closed outlines
  const pts = [], segs = [], lines = [], cs = new Set(), corner = (x, y) => { const k = Math.round(x / 3) + "," + Math.round(y / 3); if (cs.has(k) || pts.length >= 12000) return; cs.add(k); pts.push(x * sx, y * sy); };
  for (const C of chains) {
    if (C.length < 30) continue; // specks and holes (a scan's noise)
    const Q = C.map((v) => [v % W1, (v / W1) | 0]), n = Q.length, keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    const st = [[0, n - 1]];
    while (st.length) { const [a, b] = st.pop(); if (b - a < 2) continue; const [ax, ay] = Q[a], [bx, by] = Q[b], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy; let md = -1, mi = -1;
      for (let i = a + 1; i < b; i++) { const [x, y] = Q[i]; let d; if (!L2) d = Math.hypot(x - ax, y - ay); else { const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)); d = Math.hypot(x - ax - t * dx, y - ay - t * dy); } if (d > md) { md = d; mi = i; } }
      if (md > 1.2) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
    const P = Q.filter((_, i) => keep[i]), closed = C[0] === C[C.length - 1], m = P.length;
    const len = (i) => Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
    const turn = (k) => { if (k <= 0 || k >= m - 1) { if (!closed) return 180; k = 0; const a = P[m - 2], b = P[0], c = P[1]; return ang(a, b, c); } return ang(P[k - 1], P[k], P[k + 1]); };
    const ang = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1]], v2 = [c[0] - b[0], c[1] - b[1]], l = Math.hypot(...u) * Math.hypot(...v2); return l ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v2[0] + u[1] * v2[1]) / l))) * 180 / Math.PI : 0; };
    if (!closed) { if (adj.get(C[0]).length > 2) corner(P[0][0], P[0][1]); if (adj.get(C[C.length - 1]).length > 2) corner(P[m - 1][0], P[m - 1][1]); } // where outlines meet
    for (let k = 0; k < m - 1 && segs.length < 48000; k++) {
      segs.push(P[k][0] * sx, P[k][1] * sy, P[k + 1][0] * sx, P[k + 1][1] * sy);
      if (k > 0 && turn(k) > 55 && len(k - 1) >= 5 && len(k) >= 5) corner(P[k][0], P[k][1]);
      if (len(k) >= 12 && turn(k) > 20 && turn(k + 1) > 20 && lines.length < 24000) lines.push(P[k][0] * sx, P[k][1] * sy, P[k + 1][0] * sx, P[k + 1][1] * sy);
    }
  }
  return { pts, segs, lines, outline: true };
}
// A layer with paint (or plain pictures) and 3D models: the models move to a 3D layer of their own just below it, under
// its name; the paint layer is renamed "… paint". One undo step. The camera grid follows the model to its new layer.
function m3SplitLayer(L) {
  const A = imgsOf(L), M = A.filter((x) => x.model); if (!M.length || isModelLayer(L)) return;
  const idx = layers.indexOf(L), from = imgCopy(L), name = L.name, act = active;
  const nid = addLayer(name, false, idx, "paint"), P = layerOf(nid);
  Object.assign(P, { opacity: L.opacity, blend: L.blend, g: L.g, visible: L.visible, locked: L.locked });
  P.imgs = M.map((x) => ({ ...x, m: x.m.slice() })); L.imgs = A.filter((x) => !x.model);
  const add = { t: "layerAdd", id: nid, index: idx, snap: P }, im = { t: "imgs", layer: L.id, label: "3D model to its own layer", from, to: imgCopy(L) };
  const ren = { t: "layerProp", id: L.id, from: { name }, to: { name: `${name} paint` } }; L.name = `${name} paint`;
  push({ t: "multi", layer: nid, cmds: [add, im, ren] });
  if (cgrid.link && cgrid.link.layer === L.id && M.some((x) => x.id === cgrid.link.img)) { cgrid.link = { layer: nid, img: cgrid.link.img }; M3.gridKey = null; }
  if (pxSel && pxSel.layer === L.id && M.some((x) => x.id === pxSel.id)) pxSel = { ...pxSel, layer: nid };
  docVer++; setActive(act === L.id ? L.id : act); layersPanel(); changed(); draw();
  toast(`The 3D model is now on its own layer “${name}”; the paint stays on “${name} paint” above it. Undo puts them together again.`);
}
// Locked models are drawn again when the grid or their picture changes (moved, scaled, undo): half size while a vanishing
// point or the picture is being dragged, full size after.
function m3SceneSync() {
  const gk = JSON.stringify([cgrid.type, cgrid.vp, cgrid.pp, cgrid.f]), half = !!(live && (live.kind === "canvasH" || live.kind === "imgxf" || live.kind === "pxedit"));
  for (const L of layers) {
    if (L.kind !== "paint" || !shown(L)) continue;
    for (const im of imgsOf(L)) {
      const m = im.model; if (!m || !m.scene || im.q || im.lat) continue;
      if (live && live.kind === "cam3d" && live.im === im) continue; // (the Camera drag renders it itself)
      if (!M3.lib || !M3.cache.get(m.mid)) { if (!im._scLoad) { im._scLoad = true; m3Lib().then(() => m3Entry(m)).then(() => { im._scLoad = false; draw(); }).catch(() => { im._scLoad = false; }); } continue; }
      if (!(live && (live.kind === "imgxf" || live.kind === "pxedit"))) m3SceneNorm(im); // (a turned picture from before: the model turns instead)
      if (!(live && (live.kind === "imgxf" || live.kind === "pxedit"))) m3Measured(im); // (a measured set-up: it keeps its place in the room)
      if (!m3SceneView(im)) continue; // (no usable perspective grid now: it keeps its last picture)
      if (!(live && (live.kind === "imgxf" || live.kind === "pxedit"))) m3SceneFit(im); // (not while the picture itself is being dragged: after)
      const sc = im.model.scene, key = gk + JSON.stringify([im.m, im.w, im.h, m.spin || 0, sc.k, sc.ax, sc.ay, sc.flip, m.style, m.light, m.cut, m.cap, m.sun, m.mat, m.values, m.cons]) + (half ? "h" : "");
      if (im._scKey === key) continue;
      try { im.src = m3RenderNow(im, half ? 0.5 : 1); if (!half) im.data = null; im._scKey = key; docVer++; } catch (e) { console.warn("3D scene:", e); }
    }
  }
}
// Lock to grid. If the grid follows a model's camera, it is frozen as the scene camera first (that model keeps its look);
// otherwise (a grid you set up, "match my grid") the model takes the grid's camera. The model's distance is kept as
// k = distance × picture scale: a bigger picture is a closer model (Scale), a moved picture moves it across the view.
function m3GridFreeze() { // the grid that follows a model's camera becomes a fixed one (its camera's centre and focal length kept)
  const k = cgrid.link; if (!k) return; const L = layerOf(k.layer), im = L && imgsOf(L).find((x) => x.id === k.img); cgrid.link = null; if (!im || !im.model) return;
  const cam = im.model.cam; if (cam.proj === "ortho") return;
  const B = m3Basis(cam), fpx = im.h / 2 / Math.tan(m3Fov(cam) / 2), M = im.m, s = Math.hypot(M[0], M[1]), sh = cam.proj === "p2" ? Math.tan(B.el) * fpx : 0, x = im.w / 2, y = im.h / 2 - sh;
  cgrid.pp = [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]]; cgrid.f = fpx * s;
}
function m3Lock(T) {
  const im = T.im, cam = im.model.cam, M = im.m, s = Math.hypot(M[0], M[1]) || 1, own = !!(cgrid.link && cgrid.link.layer === T.L.id && cgrid.link.img === im.id);
  if (own && cam.proj === "ortho") { toast("Ortho has no vanishing points to lock to: switch the camera to Persp or 2-Point first."); camUI(); return; }
  if (cgrid.link) m3GridFreeze();
  if (!own) { const c = [M[0] * im.w / 2 + M[2] * im.h / 2 + M[4], M[1] * im.w / 2 + M[3] * im.h / 2 + M[5]]; if (!cgrid.pp) cgrid.pp = c; if (!cgrid.f) cgrid.f = s * im.h / 2 / Math.tan(m3Fov(cam) / 2); }
  const S = m3SceneCam(); if (S.err) { toast(S.err); camUI(); return; }
  const B = m3Basis(cam), k = Math.hypot(...B.p) * s; let flip = false;
  if (own) { // keep the model as it looked: is its x axis the grid's direction to VP1, or the opposite one?
    const f = cam.proj === "p2" ? [-Math.sin(cam.az), 0, -Math.cos(cam.az)] : B.f, u = cam.proj === "p2" ? [0, 1, 0] : B.u, sp = (im.model.spin || 0) * DEG, X = [Math.cos(sp), 0, -Math.sin(sp)];
    const xc = [S.d3(X, B.r), S.d3(X, u), -S.d3(X, f)], q = S.a1.map((v, i) => Math.cos(sp) * v - Math.sin(sp) * S.a2[i]); flip = S.d3(xc, q) < 0;
  }
  try { canvasUI(); } catch {}
  const meas = !!cgrid.cam;
  m3Change(own ? "lock to grid" : "match the grid", (m) => { m.scene = flip ? { k, flip: true } : { k }; if (meas) { const E = M3.cache.get(m.mid), n = E && m3PlaceAt(im, m3FloorAt(im, E, m), m); if (n) m.scene = n; } return m; }, T).then(() => toast(meas ? "In the measured set-up at real size (a GLB file is read in metres), standing on the floor: drag the X and Y handles to slide it in grid steps, Z to lift it (arrow keys and PgUp / PgDn nudge it); Shift-drag: along the floor. When you change the set-up's camera it stays where it is in the room." : own ? "Locked to the grid: drag the X, Y and Z handles to slide it along the grid (arrow keys and PgUp / PgDn nudge it), or drag it to move it across the view (Shift: along the ground, Alt: closer / further). Drag a vanishing point to change the view of every locked model." : "The model now matches your grid: its edges run to the vanishing points. Drag it to place it in the scene (Shift: along the ground, Alt: closer / further)."));
}
function m3Unlock(T) { // back to its own camera, seen from where the scene camera saw it
  const SV = m3SceneView(T.im);
  m3Change("unlock from grid", (m) => { delete m.scene; if (SV) { const p = SV.pos, d = Math.hypot(...p) || 1; m.cam = { ...m.cam, proj: "persp", az: Math.atan2(p[0], p[2]), el: Math.asin(Math.max(-1, Math.min(1, p[1] / d))), dist: d, target: [0, 0, 0], roll: 0, lens: Math.max(8, Math.min(400, 12 / SV.tanHalf)) }; } return m; }, T);
}
function m3SnapEnsure(im) { // a drawing just opened: find the snap points once the model is read
  if (im._snapBusy || im.snap) return; im._snapBusy = true;
  m3Lib().then(() => m3Entry(im.model)).then(() => { const S = m3Setup(im, 1); try { im.snap = m3SnapCompute(im, S); } finally { S.scene.remove(S.E.root); } draw(); }).catch(() => {}).finally(() => { im._snapBusy = false; });
}
function m3SnapTargets(P, S, ST) { // the models on the visible layers: their corners (and edge middles) to snap to, their edges to snap onto and run along
  if (prefs.snapModel === false) return; // the Snap menu's "3D models" switch
  for (const L of layers) {
    if (L.kind !== "paint" || !shown(L)) continue;
    for (const im of imgsOf(L)) {
      if (!im.model || im.q || im.lat) continue;
      if (!im.snap) { m3SnapEnsure(im); continue; }
      const m = im.m, key = m.join(), c = im._snapW;
      let W = c && c.key === key && c.snap === im.snap ? c : null;
      if (!W) {
        const X = (x, y) => m[0] * x + m[2] * y + m[4], Y = (x, y) => m[1] * x + m[3] * y + m[5], sp = im.snap, pp = [], ss = [], ln = [], mid = [];
        const tr = (src, out) => { for (let i = 0; i + 3 < src.length; i += 4) out.push(X(src[i], src[i + 1]), Y(src[i], src[i + 1]), X(src[i + 2], src[i + 3]), Y(src[i + 2], src[i + 3])); };
        for (let i = 0; i < sp.pts.length; i += 2) pp.push({ x: X(sp.pts[i], sp.pts[i + 1]), y: Y(sp.pts[i], sp.pts[i + 1]), k: "corner", m3: true });
        tr(sp.segs, ss); tr(sp.lines || [], ln);
        for (let j = 0; j < ln.length; j += 4) mid.push({ x: (ln[j] + ln[j + 2]) / 2, y: (ln[j + 1] + ln[j + 3]) / 2, k: "midpoint", m3: true, len: Math.hypot(ln[j + 2] - ln[j], ln[j + 3] - ln[j + 1]) });
        W = im._snapW = { key, snap: im.snap, pp, ss, ln, mid };
      }
      for (const p of W.pp) P.push(p);
      for (const p of W.mid) if (p.len * view.s > 24) P.push(p);
      for (const x of W.ss) S.push(x); // every edge, outline and section line: to snap onto and run along
      for (const x of W.ln) ST.push(x); // only straight lines (corner to corner): extensions and parallels for the Line tool
    }
  }
}

// ── the perspective grid from the camera ── the vanishing points of the model's three axes (they turn with the
// turntable), placed on the canvas by the picture's position: 3-point when the camera looks up or down, 2-point when
// it is level (verticals stay vertical), 1-point when it looks straight at a side. Orthographic views have none.
function m3Vps(im) {
  const m = im.model, cam = m.cam; if (im.q || im.lat) return null;
  let B = m3Basis(cam), sh = 0; const fpx = im.h / 2 / Math.tan(m3Fov(cam) / 2), s = (m.spin || 0) * DEG, lim = 40 * im.h, M = im.m;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], W = (p) => [M[0] * p[0] + M[2] * p[1] + M[4], M[1] * p[0] + M[3] * p[1] + M[5]];
  const nrm = (v) => { const l = Math.hypot(v[0], v[1]); return l > 1e-12 ? [v[0] / l, v[1] / l] : null; }, lin = (v) => nrm([M[0] * v[0] + M[2] * v[1], M[1] * v[0] + M[3] * v[1]]);
  const axes = [[Math.cos(s), 0, -Math.sin(s)], [Math.sin(s), 0, Math.cos(s)], [0, 1, 0]], up = lin([0, 1]); // the model's axes (turned with the turntable); the picture's vertical on the canvas
  if (cam.proj === "ortho") { /* no vanishing points: parallel lines along the model's axes, through its centre */
    const hh = cam.dist * Math.tan(m3Fov(cam) / 2), k = im.h / 2 / hh, o = cam.target.map((v) => -v);
    const ax = axes.map((d) => { const x = dot(d, B.r), y = -dot(d, B.u); return Math.hypot(x, y) < 0.12 ? null : lin([x, y]); }).filter(Boolean);
    return ax.length ? { type: "axo", ax, o: W([im.w / 2 + dot(o, B.r) * k, im.h / 2 - dot(o, B.u) * k]), up } : null;
  }
  if (cam.proj === "p2") { B = { ...B, f: [-Math.sin(cam.az), 0, -Math.cos(cam.az)], u: [0, 1, 0] }; sh = Math.tan(B.el) * fpx; } // level camera, picture shifted onto the model
  const vp = axes.map((d) => {
    const z = dot(d, B.f); if (Math.abs(z) < 1e-9) return null;
    const x = im.w / 2 + fpx * dot(d, B.r) / z, y = im.h / 2 - fpx * dot(d, B.u) / z - sh;
    return Math.hypot(x - im.w / 2, y - im.h / 2) > lim ? null : W([x, y]);
  });
  const [vx, vz, vy] = vp;
  if (vx && vz) return vy ? { type: "p3", vp: [vx, vz, vy] } : { type: "p2", vp: [vx, vz], up };
  return vx || vz ? { type: "p1", vp: [vx || vz], up } : null;
}
function m3GridSync() { // called before each frame: the grid follows its model's camera and picture
  let k = cgrid.link; if (!k) return;
  if (pxSel && pxSel.kind === "img" && (pxSel.layer !== k.layer || pxSel.id !== k.img)) { /* "3D model" grid: it follows the model you tap (Camera) or select */
    const L2 = layerOf(pxSel.layer), im2 = L2 && shown(L2) && imgsOf(L2).find((x) => x.id === pxSel.id);
    if (im2 && im2.model && !im2.model.scene) { k = cgrid.link = { layer: L2.id, img: im2.id }; M3.gridKey = null; try { camUI(); } catch {} }
  }
  const L = layerOf(k.layer), im = L && imgsOf(L).find((x) => x.id === k.img);
  if (!im || !im.model || im.model.scene) { cgrid.link = null; return; } // (a model locked to the grid follows it, it can't drive it)
  const key = JSON.stringify([im.model.cam, im.model.spin || 0, im.m, im.w, im.h]); if (key === M3.gridKey) return; M3.gridKey = key;
  const V = m3Vps(im); if (!V) return;
  const was = cgrid.type; cgrid.type = V.type; cgrid.vp = V.vp || null; cgrid.ax = V.ax || null; cgrid.o = V.o || null; cgrid.up = V.up || null; cgrid.align = true;
  if (was !== V.type) try { canvasUI(); } catch {}
}

// ── import ── onto the active layer when it already holds a model (several models on one layer), else onto a new layer
const isGlb = (f) => /\.glb$/i.test(f.name || "") || f.type === "model/gltf-binary";
async function importModel(file, n = 0) {
  const name = (file.name || "Model").replace(/\.[^.]+$/, "");
  toast(`Loading ${name}…`);
  let buf; try { buf = await file.arrayBuffer(); } catch { toast(`${file.name} couldn't be read.`); return; }
  try { await m3Lib(); } catch (e) { toast(`The 3D viewer couldn't start (${e.message}).`); return; }
  const model = m3NewModel({ glb: b64FromBuf(buf) });
  let E; try { E = await m3Entry(model); } catch (e) { toast(`${file.name} couldn't be read as a GLB model: ${/draco|meshopt|extension/i.test(e.message) ? "it uses compression this viewer can't read yet (Draco / meshopt)" : e.message}.`); return; }
  m3AddModel(model, E, name, n);
}
const m3NewModel = (o) => ({ mid: m3Uid(), ...o, style: "clay", spin: 0, light: 135, lock: false, cam: { proj: "persp", lens: 50, az: 35 * DEG, el: 22 * DEG, roll: 0, target: [0, 0, 0], dist: 1 } });
function m3AddModel(model, E, name, n = 0, near = null) { // a model just read (a GLB file or a library shape) onto the canvas, framed, with the Camera tool (near: { at, ppm }: its centre there, drawn at ppm canvas units per metre)
  model.cam = m3Frame(E, model.cam, M3_W / M3_H); if (model.wide) model.cam.dist *= model.wide; /* (the shaded look: room in the picture for the shadows) */
  const mats = E.meshes.flatMap(({ mat }) => [].concat(mat)).filter(Boolean), cols = new Set(mats.map((x) => x.color ? x.color.getHex() : 0));
  if (mats.some((x) => x.map || x.vertexColors) || cols.size > 1) model.style = "color"; // a model with textures or its own colours opens showing them
  let L = cur(); const join = isModelLayer(L); // onto the selected 3D layer (models only), never into a layer with paint
  if (!join) { const i = layers.findIndex((l) => l.id === active); addLayer(name, true, i + 1, "paint"); L = cur(); } // its own layer: sketch on layers above it
  const k = join ? imgsOf(L).filter((x) => x.model).length : 0, r = cv.getBoundingClientRect();
  const [cx, cy] = toWorld(r.left + r.width / 2 + 28 * n + 60 * k, r.top + r.height / 2 + 28 * n + 40 * k);
  let s0 = Math.min(r.width * 0.7 / view.s / M3_W, r.height * 0.7 / view.s / M3_H) * (join ? 0.8 : 1), at = [cx, cy];
  /* a shape next to another shape: the same camera and picture scale, beside it and standing on the same ground, so the two
     show their real sizes against each other (a GLB's units can't be trusted, so only shapes) */
  const ref = join && model.gen && model.gen.kind !== "study" ? imgsOf(L).filter((x) => x.model && x.model.gen && x.model.gen.kind !== "study" && !x.model.scene).slice(-1)[0] : null, Er = ref && M3.cache.get(ref.model.mid);
  if (ref && Er) {
    model.cam = { ...ref.model.cam }; s0 = Math.hypot(ref.m[0], ref.m[1]); const ppm = M3_H / 2 / Math.tan(m3Fov(model.cam) / 2) / model.cam.dist * s0; /* canvas units per metre at the models' centres */
    const c = mPt(ref.m, [ref.w / 2, ref.h / 2]), hgt = (g) => m3ShapeWH(g)[1] / 1000, hw = (g) => m3ShapeWH(g)[0] / 2000; /* half its width, turned any way */
    at = [c[0] + (hw(ref.model.gen) + hw(model.gen) + 0.03) * ppm, c[1] + (hgt(ref.model.gen) - hgt(model.gen)) / 2 * ppm];
  }
  if (near && !ref) { s0 = near.ppm * model.cam.dist * Math.tan(m3Fov(model.cam) / 2) / (M3_H / 2); at = near.at; } /* (the picture's scale: canvas units per metre at the model's centre, which is the picture's centre) */
  const im = { id: imgUid++, name, w: M3_W, h: M3_H, alpha: true, model, m: [s0, 0, 0, s0, at[0] - s0 * M3_W / 2, at[1] - s0 * M3_H / 2] };
  im.src = m3RenderNow(im);
  const from = imgCopy(L); imgsOf(L).push(im); push({ t: "imgs", layer: L.id, label: "add 3D model", from, to: imgCopy(L) });
  docVer++; pxSel = { layer: L.id, kind: "img", id: im.id }; syncToolbar(); setTool("camera"); layersPanel(); draw(); changed();
  toast(join ? `${name} added to “${L.name}” next to the other model${k > 1 ? "s" : ""}. The Camera works on the model you drag on.` : `${name} is on its own layer. Camera: drag to orbit, Shift-drag to pan, Alt-drag to dolly; the bar has views, lens, look and Grid. Sketch on a layer above it.`);
}
$("importModel").onclick = () => $("modelIn").click();
$("modelIn").onchange = async (e) => { let n = 0; for (const f of [...e.target.files]) await importModel(f, n++); e.target.value = ""; };
addEventListener("drop", async (e) => { const fs = [...(e.dataTransfer ? e.dataTransfer.files : [])].filter(isGlb); if (!fs.length) return; e.preventDefault(); e.stopImmediatePropagation(); let n = 0; for (const f of fs) await importModel(f, n++); }, true);

// ── shape library: basic forms to sketch over, built from their sizes (mm, real scale), no file ──
// A shape is a model like an imported GLB (camera, looks, grid, snapping, section, lock to grid), except that it keeps
// its kind and sizes (model.gen) instead of the file, so drawings stay small and its sizes can be changed later (Camera
// bar). Built in metres, as GLB files are, so shapes and imported models keep their real sizes against each other.
// Turned forms are built from separate lathe runs where the profile has a corner: the corner stays crisp (and is drawn as
// an edge) instead of being shaded round.
const M3_SHAPES = {
  box: { name: "Box", f: [["w", "W", 100], ["d", "D", 100], ["h", "H", 100]] },
  cylinder: { name: "Cylinder", f: [["d", "Ø", 80], ["h", "H", 120]] },
  cylinderH: { name: "Lying cylinder", f: [["d", "Ø", 80], ["h", "L", 120]] },
  sphere: { name: "Sphere", f: [["d", "Ø", 100]] },
  cone: { name: "Cone", f: [["d", "Ø", 100], ["h", "H", 120]] },
  bottle: { name: "Bottle", f: [["h", "H", 220], ["d", "Ø", 65], ["body", "body", 140], ["neck", "neck Ø", 28], ["neckL", "neck", 25]], tip: { body: "height of the straight body, before the shoulder", neckL: "length of the straight neck" } },
  flask: { name: "Water bottle", f: [["h", "H", 250], ["d", "Ø", 72], ["cap", "cap Ø", 50], ["capH", "cap H", 40], ["dome", "dome", 0, { n: true, min: 0, max: 1 }]], tip: { cap: "cap diameter", capH: "cap height", dome: "0: a cylindrical cap, 1: a domed cap" } },
  cup: { name: "Cup", f: [["h", "H", 95], ["d", "top Ø", 80], ["base", "base Ø", 60], ["wall", "wall", 3], ["handle", "handle", 0, { n: true, min: 0, max: 1 }]], tip: { handle: "1: a mug handle, 0: none" } },
  bowl: { name: "Bowl", f: [["d", "Ø", 160], ["h", "H", 70], ["base", "foot Ø", 70], ["wall", "wall", 4]] },
  dryer: { name: "Hair dryer", f: [["l", "L", 210], ["d", "Ø", 75], ["nozzle", "nozzle Ø", 45], ["handle", "handle", 160]], tip: { l: "barrel length", d: "barrel diameter", handle: "grip length" } },
  drill: { name: "Power drill", f: [["l", "L", 190], ["h", "H", 240], ["chuck", "chuck Ø", 40], ["bat", "battery H", 70]], tip: { l: "length, back to chuck", h: "height, battery to top" } },
  mower: { name: "Robot mower", f: [["l", "L", 640], ["w", "W", 480], ["h", "H", 270], ["wheel", "wheel Ø", 230]], tip: { wheel: "rear drive wheel diameter" } },
  chair: { name: "Chair", f: [["h", "seat H", 450], ["w", "W", 450], ["d", "D", 420], ["back", "back H", 850], ["leg", "leg", 30]], tip: { h: "height of the seat top", back: "height of the backrest top", leg: "square leg size" } },
  room: { name: "Room", f: [["w", "W", 4000], ["d", "D", 3500], ["h", "H", 2600], ["wall", "wall", 120], ["doorW", "door W", 900, { min: 0 }], ["doorH", "door H", 2100, { min: 0 }], ["winW", "window W", 1500, { min: 0 }], ["winH", "window H", 1200, { min: 0 }], ["sill", "sill", 900, { min: 0 }], ["walls", "walls", 2, { n: true, min: 1, max: 3 }]],
    tip: { w: "inside width", d: "inside depth", h: "inside height", doorW: "door width, in the left wall (0: no door)", doorH: "door height", winW: "window width, in the back wall (0: no window)", winH: "window height", sill: "height of the window sill above the floor", walls: "1: the back wall only, 2: back and left (a corner, open toward the camera), 3: back, left and right" } },
  revolve: { name: "Revolved shape", f: [["h", "H", 100], ["d", "Ø", 100]], tip: { h: "height: the profile is stretched to it", d: "largest diameter: the profile is widened to it" } }, /* a profile drawn on the canvas, turned about its axis (gen.prof, see m3ProfileFrom) */
  extrude: { name: "Extruded shape", f: [["w", "W", 100], ["h", "H", 100], ["dz", "depth", 40], ["r", "edge", 0, { min: 0 }]], tip: { w: "width: the outline is stretched to it", h: "height: the outline is stretched to it", dz: "how far the outline is pushed back (its thickness)", r: "radius of the rounded edges round the front and back faces (0: sharp)" } }, /* an outline drawn on the canvas, pushed back into a solid (gen.loops, see m3OutlineFrom) */
  study: { name: "Shading study", f: [["gap", "gap", 50]], tip: { gap: "space between the objects" } }, /* objects in a row on one ground, in the shaded look: a cube to start with, more added from the Camera bar (gen.items) */
};
const M3_STUDY = { box: "Cube", sphere: "Sphere", cylinder: "Cylinder", cylinderH: "Lying cylinder", cone: "Cone", bottle: "Bottle" }, M3_STUDY_MAX = 8;
/* a study's objects: a form from the list ("box"), or { k, g: an own shape's gen (k "shape"), name, at: [x, z] mm on the ground, turn, tilt (°), lift (mm) } */
const m3SItem = (it) => typeof it === "string" ? { k: it } : it && typeof it === "object" ? it : null;
const m3StudyOk = (it) => !!it && (!!M3_STUDY[it.k] || (it.k === "shape" && !!it.g && !!M3_SHAPES[it.g.kind] && it.g.kind !== "study"));
const m3StudyItems = (gen) => (Array.isArray(gen.items) && gen.items.length ? gen.items : ["sphere", "box", "cylinder", "bottle"]).map(m3SItem).filter(m3StudyOk); /* (none stored: a study from before they could be chosen) */
const m3StudyGen = (it) => it.g || { kind: it.k, p: m3ShapeDefaults(it.k) };
const m3StudyName = (it) => it.k === "shape" ? it.name || M3_SHAPES[it.g.kind].name : M3_STUDY[it.k];
const m3StudyWH = (it) => { if (it.k === "shape") return m3ShapeWH(it.g); const k = it.k, p = m3ShapeDefaults(k); return [k === "box" ? p.w : p.d, k === "sphere" || k === "cylinderH" ? p.d : p.h]; }; /* an object's width along the row and its height (mm) */
const m3ShapeDefaults = (kind) => Object.fromEntries(M3_SHAPES[kind].f.map(([k, , v]) => [k, v]));
function m3ShapeFix(kind, p0) { // sizes that make a buildable shape (each at least 1 mm; a neck narrower than the body, …)
  const p = { ...m3ShapeDefaults(kind), ...p0 };
  for (const [k, , , o = {}] of M3_SHAPES[kind].f) { const v = Math.max(o.min ?? 1, Math.min(o.max ?? 100000, Number.isFinite(+p[k]) ? +p[k] : 1)); p[k] = o.n ? Math.round(v) : v; }
  if (kind === "bottle") { p.neck = Math.min(p.neck, p.d - 2); p.neckL = Math.min(p.neckL, p.h - 6); p.body = Math.min(p.body, p.h - p.neckL - 4); }
  if (kind === "cup") p.wall = Math.min(p.wall, Math.min(p.d, p.base) / 2 - 1, p.h - 1);
  if (kind === "flask") { p.cap = Math.min(p.cap, p.d - 4); p.capH = Math.min(p.capH, p.h * 0.4); p.h = Math.max(p.h, p.capH + (p.d - p.cap) / 2 + 30); }
  if (kind === "extrude") p.r = Math.max(0, Math.min(p.r, p.dz / 2 - 0.5, Math.min(p.w, p.h) / 6));
  if (kind === "bowl") { p.wall = Math.min(p.wall, p.h / 3, p.d / 8); p.base = Math.min(p.base, p.d - 4 * p.wall - 2); }
  if (kind === "dryer") { p.nozzle = Math.min(p.nozzle, p.d - 6); p.handle = Math.max(p.handle, 60); p.l = Math.max(p.l, p.d * 1.2); }
  if (kind === "drill") { p.chuck = Math.min(p.chuck, 70); p.bat = Math.min(p.bat, p.h * 0.4); p.h = Math.max(p.h, p.bat + 100); p.l = Math.max(p.l, 110); }
  if (kind === "mower") { p.l = Math.max(p.l, 250); p.w = Math.max(p.w, 200); p.h = Math.max(p.h, 120); p.wheel = Math.min(p.wheel, p.h * 0.95); }
  if (kind === "chair") { p.leg = Math.min(p.leg, p.w / 3, p.d / 3, p.h / 3); p.back = Math.max(p.back, p.h + 40); }
  if (kind === "room") { p.doorW = Math.min(p.doorW, p.d - 200); p.doorH = Math.min(p.doorH, p.h - 50); p.winW = Math.min(p.winW, p.w - 200); p.winH = Math.min(p.winH, p.h - 100); p.sill = Math.min(p.sill, p.h - p.winH - 50); for (const k of ["doorW", "doorH", "winW", "winH", "sill"]) p[k] = Math.max(0, p[k]); }
  return p;
}
function m3Shape(THREE, gen) {
  const p = m3ShapeFix(gen.kind, gen.p), u = 0.001, mat = new THREE.MeshStandardMaterial({ color: 0xd9d5cd, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  const g = new THREE.Group(), add = (geo) => { g.add(new THREE.Mesh(geo, mat)); };
  const lathe = (...runs) => { for (const r of runs) add(new THREE.LatheGeometry(r.map(([x, y]) => new THREE.Vector2(x * u, y * u)), 72)); };
  const addm = (geo) => add(geo.scale(u, u, u)); /* (built in mm) */
  const latheM = (pts, yc, x0, axisZ = false, at = null) => { /* a lathe run turned about the x axis (or the z axis, at a point), in mm */
    const geo = new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 72);
    if (axisZ) geo.rotateX(Math.PI / 2).translate(...at); else geo.rotateZ(-Math.PI / 2).translate(x0, yc, 0); addm(geo);
  };
  const rbox = (w, h, d, r, cr = r) => { /* a box w × h (its outline, corners rounded cr) × d deep, every edge rounded r, centred */
    r = Math.max(0.5, Math.min(r, w / 2 - 0.5, h / 2 - 0.5, d / 2 - 0.5)); const iw = w - 2 * r, ih = h - 2 * r, c = Math.max(0.3, Math.min(cr - r, iw / 2 - 0.1, ih / 2 - 0.1)), S = new THREE.Shape();
    S.moveTo(-iw / 2 + c, -ih / 2); S.lineTo(iw / 2 - c, -ih / 2); S.quadraticCurveTo(iw / 2, -ih / 2, iw / 2, -ih / 2 + c); S.lineTo(iw / 2, ih / 2 - c); S.quadraticCurveTo(iw / 2, ih / 2, iw / 2 - c, ih / 2);
    S.lineTo(-iw / 2 + c, ih / 2); S.quadraticCurveTo(-iw / 2, ih / 2, -iw / 2, ih / 2 - c); S.lineTo(-iw / 2, -ih / 2 + c); S.quadraticCurveTo(-iw / 2, -ih / 2, -iw / 2 + c, -ih / 2);
    const ex = new THREE.ExtrudeGeometry(S, { depth: Math.max(0.1, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 8, curveSegments: 12 });
    /* (an extrusion comes with flat-shaded faces: shared corners merged, its normals smoothed round the rounded edges) */
    const pa = ex.getAttribute("position"), key = new Map(), pos = [], idx = [];
    for (let i = 0; i < pa.count; i++) { const k = `${Math.round(pa.getX(i) * 1000)},${Math.round(pa.getY(i) * 1000)},${Math.round(pa.getZ(i) * 1000)}`; let j = key.get(k); if (j === undefined) { j = pos.length / 3; key.set(k, j); pos.push(pa.getX(i), pa.getY(i), pa.getZ(i)); } idx.push(j); }
    ex.dispose(); const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.center(); return geo;
  };
  const arc = (cx, cy, rad, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)]; });
  switch (gen.kind) {
    case "box": add(new THREE.BoxGeometry(p.w * u, p.h * u, p.d * u).translate(0, p.h / 2 * u, 0)); break; /* (every shape stands on y = 0: a study sets them on one ground) */
    case "sphere": add(new THREE.SphereGeometry(p.d / 2 * u, 72, 36).translate(0, p.d / 2 * u, 0)); break;
    case "cylinderH": { const o = m3Shape(THREE, { kind: "cylinder", p }); for (const c of o.children) { c.geometry.rotateX(Math.PI / 2).translate(0, p.d / 2 * u, -p.h / 2 * u); g.add(new THREE.Mesh(c.geometry, mat)); } break; } /* lying on the ground, its axis front to back */
    case "cylinder": { const r = p.d / 2; lathe([[0, 0], [r, 0]], [[r, 0], [r, p.h]], [[r, p.h], [0, p.h]]); break; }
    case "cone": { const r = p.d / 2; lathe([[0, 0], [r, 0]], [[r, 0], [0, p.h]]); break; }
    case "bottle": { // a round base, the straight body, an S-shaped shoulder (upright at both ends) into the neck, a flat top
      const r = p.d / 2, rn = p.neck / 2, f = Math.min(6, r * 0.2, p.body / 3), y0 = p.body, y1 = p.h - p.neckL, sh = [];
      for (let i = 1; i <= 24; i++) { const t = i / 24; sh.push([rn + (r - rn) * (1 + Math.cos(Math.PI * t)) / 2, y0 + (y1 - y0) * t]); }
      lathe([[0, 0], ...arc(r - f, f, f, -Math.PI / 2, 0, 8), [r, y0], ...sh, [rn, p.h]], [[rn, p.h], [0, p.h]]); break;
    }
    case "cup": { // a solid wall with a flat rim, tapered from the base to the top
      const rt = p.d / 2, rb = p.base / 2, w = p.wall, ri = rt - w, rbi = Math.max(0.5, rb - w + (rt - rb) * w / p.h);
      lathe([[0, 0], [rb, 0]], [[rb, 0], [rt, p.h]], [[rt, p.h], [ri, p.h]], [[ri, p.h], [rbi, w]], [[rbi, w], [0, w]]);
      if (p.handle) { const R = p.h * 0.28, y = p.h * 0.55, xr = rb + (rt - rb) * 0.55 - 1; addm(new THREE.TorusGeometry(R, Math.max(4, w * 1.6), 16, 32, Math.PI).rotateZ(-Math.PI / 2).scale(0.8, 1, 1).translate(xr, y, 0)); } /* a mug's C handle */
      break;
    }
    case "flask": { // a reusable bottle: a straight body on a rounded foot, a round shoulder into a short neck, a cylindrical or domed cap
      const r = p.d / 2, rc = p.cap / 2, rn = Math.max(1, rc - 2), f = Math.min(8, r * 0.25), sh = (r - rn) * 0.9, ys = p.h - p.capH, yb = Math.max(f + 2, ys - 3 - sh), n = 16;
      const body = [[0, 0], ...arc(r - f, f, f, -Math.PI / 2, 0, 8), [r, yb]];
      for (let i = 1; i <= n; i++) { const t = i / n * Math.PI / 2; body.push([rn + (r - rn) * Math.cos(t), yb + (ys - 3 - yb) * Math.sin(t)]); }
      body.push([rn, ys]); lathe(body);
      if (p.dome) { const sk = ys + p.capH * 0.45, dm = []; for (let i = 0; i <= 24; i++) { const t = i / 24 * Math.PI / 2; dm.push([rc * Math.cos(t), sk + (p.h - sk) * Math.sin(t)]); } lathe([[rn, ys], [rc, ys]], [[rc, ys], [rc, sk]], dm); }
      else { const cf = Math.min(4, rc * 0.15); lathe([[rn, ys], [rc, ys]], [[rc, ys], [rc, p.h - cf], ...arc(rc - cf, p.h - cf, cf, 0, Math.PI / 2, 6), [0, p.h]]); }
      break;
    }
    case "bowl": { // a rounded wall rising from a flat foot to an upright rim (a quarter ellipse), the same inside
      const r = p.d / 2, rb = p.base / 2, w = p.wall, n = 24, q = (r0, r1, y0, y1) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * Math.PI / 2; return [r0 + (r1 - r0) * Math.sin(a), y0 + (y1 - y0) * (1 - Math.cos(a))]; });
      const rbi = Math.max(0.5, rb - w), out = q(rb, r, 0, p.h), inn = q(rbi, r - w, w, p.h).reverse();
      lathe([[0, 0], [rb, 0]], out, [[r, p.h], [r - w, p.h]], inn, [[rbi, w], [0, w]]); break;
    }
    case "dryer": { // a barrel (rounded back, tapering into the nozzle) on a grip leaning back, a grille ring and a switch
      const r = p.d / 2, rn = p.nozzle / 2, L = p.l, t = 15 * DEG, top = [-L / 2 + L * 0.4, p.handle * Math.cos(t) + r * 0.3], dv = [-Math.sin(t), -Math.cos(t)];
      const prof = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2; prof.push([r * Math.sin(a), r * 0.35 * (1 - Math.cos(a))]); }
      prof.push([r, L * 0.6]); for (let i = 1; i <= 14; i++) { const k = i / 14; prof.push([rn + (r - rn) * (1 + Math.cos(Math.PI * k)) / 2, L * (0.6 + 0.26 * k)]); }
      prof.push([rn, L]); latheM(prof, top[1], -L / 2); latheM([[rn, L], [0, L]], top[1], -L / 2);
      const gr = 17, grip = new THREE.CapsuleGeometry(gr, p.handle - 2 * gr, 8, 24).scale(1.25, 1, 0.9).rotateZ(-t); grip.translate(top[0] + dv[0] * p.handle / 2, top[1] + dv[1] * p.handle / 2, 0); addm(grip);
      addm(rbox(14, 34, 12, 4).rotateZ(-t).translate(top[0] + dv[0] * p.handle * 0.38 + gr * 1.2 * Math.cos(t), top[1] + dv[1] * p.handle * 0.38 + gr * 1.2 * Math.sin(t), 0));
      break;
    }
    case "drill": { // a motor body with a rounded back, a stepped gearbox and a tapered chuck with its bit; a pistol grip, trigger and battery pack
      const rb = 30, L = p.l, yc = p.h - rb, t = 12 * DEG, B = p.bat, rc = p.chuck / 2, chL = Math.min(50, L * 0.22), x0 = -L / 2;
      const prof = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2; prof.push([rb * Math.sin(a), rb * 0.5 * (1 - Math.cos(a))]); }
      const a1 = L - chL; prof.push([rb, a1 * 0.62]); latheM(prof, yc, x0);
      latheM([[rb, a1 * 0.62], [rb * 0.86, a1 * 0.66]], yc, x0); latheM([[rb * 0.86, a1 * 0.66], [rb * 0.86, a1 * 0.95]], yc, x0); latheM([[rb * 0.86, a1 * 0.95], [rb * 0.7, a1]], yc, x0);
      latheM([[rc, a1], [rc * 0.82, L]], yc, x0); latheM([[rc * 0.82, L], [0, L]], yc, x0);
      addm(new THREE.CylinderGeometry(3, 3, 45, 16).rotateZ(Math.PI / 2).translate(L / 2 + 22.5, yc, 0));
      const gx = x0 + L * 0.34, gl = (yc - B) / Math.cos(t) + 8, gr = 17, grip = new THREE.CapsuleGeometry(gr, gl - 2 * gr, 8, 24).scale(1.3, 1, 0.85).rotateZ(-t);
      const dv = [-Math.sin(t), -Math.cos(t)], gc = [gx + dv[0] * gl / 2, yc + dv[1] * gl / 2]; grip.translate(gc[0], gc[1], 0); addm(grip);
      addm(rbox(14, 30, 13, 4).rotateZ(-t).translate(gx + dv[0] * (rb + 18) + gr * 1.3 + 4, yc + dv[1] * (rb + 18), 0));
      const bx = gx + dv[0] * gl; addm(rbox(84, B, 76, 8).translate(bx + 8, B / 2, 0));
      break;
    }
    case "mower": { // a low rounded shell on two big drive wheels at the back and two castors in front, a lid and a stop button on top
      const L = p.l, W = p.w, c = 30, hb = p.h - c - 30, rw = p.wheel / 2, ww = 75;
      addm(rbox(L, W, hb, Math.min(45, hb / 3), W * 0.3).rotateX(-Math.PI / 2).translate(0, c + hb / 2, 0));
      const lt = c + hb; addm(rbox(L * 0.5, W * 0.55, 26, 10, W * 0.18).rotateX(-Math.PI / 2).translate(-L * 0.05, lt + 7, 0));
      addm(new THREE.CylinderGeometry(30, 30, 14, 40).translate(-L * 0.05, lt + 20 + 7, 0));
      const wheel = (r, w, x, z) => { const ch = Math.min(8, w / 5, r / 4); latheM([[0, -w / 2], [r - ch, -w / 2]], 0, 0, true, [x, r, z]); latheM([[r - ch, -w / 2], [r, -w / 2 + ch], [r, w / 2 - ch], [r - ch, w / 2]], 0, 0, true, [x, r, z]); latheM([[r - ch, w / 2], [0, w / 2]], 0, 0, true, [x, r, z]); };
      for (const sz of [-1, 1]) { wheel(rw, ww, -L * 0.25, sz * (W / 2 - ww / 2 + 15)); wheel(45, 35, L * 0.33, sz * W * 0.28); }
      break;
    }
    case "chair": { // four square legs (the back two run up to the backrest), a seat board, a backrest board between the back legs
      const L = p.leg, st = Math.min(30, p.h / 4), x = p.w / 2 - L / 2, z = p.d / 2 - L / 2, br = Math.min(220, (p.back - p.h) * 0.6);
      const at = (w, h, d, cx, cy, cz) => { const b = new THREE.BoxGeometry(w * u, h * u, d * u); b.translate(cx * u, cy * u, cz * u); add(b); };
      for (const sx of [-1, 1]) { at(L, p.h - st, L, sx * x, (p.h - st) / 2, z); at(L, p.back, L, sx * x, p.back / 2, -z); }
      at(p.w, st, p.d, 0, p.h - st / 2, 0); at(p.w - 2 * L, br, 20, 0, p.back - br / 2 - 10, -z); break;
    }
    case "room": { // the floor and up to three walls round it (open toward the camera), each wall in one piece with its openings
      const W = p.w, D = p.d, H = p.h, t = p.wall, n = p.walls, xr = n >= 3 ? W / 2 + t : W / 2;
      const wall = (u0, u1, hole) => { // a wall's face (u along the wall, y up, from under the floor to the top) with an opening, made t thick
        const S = new THREE.Shape([[u0, -t], [u1, -t], [u1, H], [u0, H]].map(([a, b]) => new THREE.Vector2(a * u, b * u)));
        if (hole && hole[1] - hole[0] > 1 && hole[3] - hole[2] > 1) S.holes.push(new THREE.Path([[hole[0], hole[2]], [hole[0], hole[3]], [hole[1], hole[3]], [hole[1], hole[2]]].map(([a, b]) => new THREE.Vector2(a * u, b * u))));
        return new THREE.ExtrudeGeometry(S, { depth: t * u, bevelEnabled: false });
      };
      const fl = new THREE.BoxGeometry(W * u, t * u, D * u); fl.translate(0, -t / 2 * u, 0); add(fl); /* the floor, inside the walls: its edges are the corners where walls meet it */
      const wc = (-W / 2 - t + xr) / 2, hw = p.winW / 2; // the back wall: across the room and the side walls' ends, its window centred
      const bw = wall(-W / 2 - t, xr, [wc - hw, wc + hw, p.sill, p.sill + p.winH].map((v, i) => i < 2 ? Math.max(-W / 2, Math.min(W / 2, v)) : v)); bw.translate(0, 0, (-D / 2 - t) * u); add(bw);
      const side = (x0, door) => { // a side wall along z (u = −z after the turn), from the back wall to the open front; the door toward the front
        const dz = D / 4, g = wall(-D / 2, D / 2, door ? [-dz - p.doorW / 2, -dz + p.doorW / 2, 0, p.doorH] : null); g.rotateY(Math.PI / 2); g.translate(x0 * u, 0, 0); add(g);
      };
      if (n >= 2) side(-W / 2 - t, true); if (n >= 3) side(W / 2, false); break;
    }
    case "revolve": { // the drawn profile's runs (mm, r from the axis, y up), stretched to the sizes in the Camera bar
      const sx = p.d / (gen.d0 || p.d), sy = p.h / (gen.h0 || p.h);
      for (const run of gen.prof || []) if (run.length >= 2) lathe(run.map(([r, y]) => [Math.max(0, r * sx), y * sy]));
      if (!g.children.length) throw new Error("the profile is empty"); break;
    }
    case "extrude": { // the drawn outlines (mm, x from the left, y up), stretched to W × H, pushed back by the depth and centred on it
      const sx = p.w / (gen.w0 || p.w), sy = p.h / (gen.h0 || p.h), L = (gen.loops || []).filter((l) => l.length >= 3).map((l) => l.map(([x, y]) => new THREE.Vector2(x * sx - p.w / 2, y * sy)));
      const inside = (q, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i].y > q.y) !== (P[j].y > q.y) && q.x < (P[j].x - P[i].x) * (q.y - P[i].y) / (P[j].y - P[i].y) + P[i].x) c = !c; return c; };
      const lev = L.map((l, i) => L.reduce((n, o, j) => n + (j !== i && inside(l[0], o) ? 1 : 0), 0)); /* a loop inside one other loop is a hole, inside two an island again… */
      const r = p.r, dz = Math.max(0.1, p.dz - 2 * r);
      L.forEach((l, i) => { if (lev[i] % 2) return; const S = new THREE.Shape(l);
        L.forEach((h, j) => { if (lev[j] === lev[i] + 1 && inside(h[0], l)) S.holes.push(new THREE.Path(h)); });
        const geo = new THREE.ExtrudeGeometry(S, { depth: dz, steps: 1, curveSegments: 1, bevelEnabled: r > 0, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: r > 0 ? 6 : 0 });
        geo.translate(0, 0, -dz / 2); m3Crease(geo, 40); addm(geo); });
      if (!g.children.length) throw new Error("the outline is empty"); break;
    }
    case "study": { // the study's objects on one ground: where they were put (at), else in a row (centred; after the placed ones, right of them)
      const its = m3StudyItems(gen), W = its.map((it) => m3StudyWH(it)[0]); let x;
      if (its.some((it) => it.at)) { x = -Infinity; its.forEach((it, i) => { if (it.at) x = Math.max(x, it.at[0] + W[i] / 2); }); x += p.gap; }
      else x = -(W.reduce((a, w) => a + w, 0) + p.gap * (its.length - 1)) / 2;
      its.forEach((it, i) => {
        const o = m3Shape(THREE, m3StudyGen(it)); let px, pz = 0;
        if (it.at) [px, pz] = it.at; else { px = x + W[i] / 2; x += W[i] + p.gap; }
        o.rotation.set((it.tilt || 0) * DEG, (it.turn || 0) * DEG, 0, "YXZ"); o.position.set(px * u, 0, pz * u); o.updateMatrixWorld(true); /* tilted about its own across axis, then turned */
        o.position.y = -new THREE.Box3().setFromObject(o).min.y + (it.lift || 0) * u; o.userData.si = i; g.add(o); /* resting on the ground (its lowest point), lifted above it */
      });
      break;
    }
    default: throw new Error(`unknown shape “${gen.kind}”`);
  }
  if (["dryer", "drill", "mower"].includes(gen.kind)) g.position.y = -new THREE.Box3().setFromObject(g).min.y; /* (composed forms: resting on the ground) */
  g.userData.part = gen.kind; return g; /* (the shadow construction finds each form by it) */
}
function m3ShapeWH(gen) { // [width turned any way, height] in mm: to set shapes side by side on one ground
  const p = m3ShapeFix(gen.kind, gen.p), k = gen.kind;
  if (k === "box" || k === "chair" || k === "room") return [Math.hypot(p.w, p.d) + (k === "room" ? 2 * p.wall : 0), k === "chair" ? p.back : p.h + (k === "room" ? p.wall : 0)];
  if (k === "study") { const it = m3StudyItems(gen).map(m3StudyWH); return [it.reduce((s, q) => s + q[0], 0) + (it.length - 1) * p.gap, Math.max(...it.map((q) => q[1]))]; }
  if (k === "extrude") return [Math.hypot(p.w, p.dz), p.h];
  if (!["cylinder", "sphere", "cone", "bottle", "flask", "cup", "bowl", "revolve"].includes(k) && M3.lib) { const b = new M3.lib.THREE.Box3().setFromObject(m3Shape(M3.lib.THREE, gen)); return [Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) * 1000, (b.max.y - b.min.y) * 1000]; }
  return [p.d, k === "sphere" ? p.d : p.h];
}
async function insertShape(kind, n = 0) {
  if (!M3_SHAPES[kind]) return; const name = M3_SHAPES[kind].name;
  try { await m3Lib(); } catch (e) { toast(`The 3D viewer couldn't start (${e.message}).`); return; }
  const model = m3NewModel({ gen: { kind, p: m3ShapeDefaults(kind) } });
  if (kind === "study") model.gen.items = ["box"]; /* one cube to begin with: sphere, cylinders… are added from the Camera bar */
  if (kind === "study") Object.assign(model, { style: "shade", wide: 1.5, sun: { ...M3_SUN, az: -30, el: 38 }, mat: "matte" }), model.cam.proj = "p2", model.cam.el = 10 * DEG; /* (low enough that the horizon is in the picture) */ /* a still life to shade: soft sun from the upper left, level 2-point view, room round it for the shadows */
  let E; try { E = await m3Entry(model); } catch (e) { toast(`${name} couldn't be built (${e.message}).`); return; }
  const L = cur(); if (isModelLayer(L)) for (const x of imgsOf(L)) if (x.model && x.model.gen) try { await m3Entry(x.model); } catch {} /* (a drawing just opened: the shapes beside it, to match their scale) */
  m3AddModel(model, E, name, n);
}
// the sizes of the shape the Camera works on, in the Camera bar: each change is one undo step (a new model, so undo brings the old one back)
function m3ShapeUI(T) {
  const box = $("camShape"), gen = T && T.im.model && T.im.model.gen; if (!box) return;
  const key = gen ? `${T.im.id}:${gen.kind}:${JSON.stringify(gen.p)}:${gen.items || ""}` : ""; if (box.dataset.key === key) return; box.dataset.key = key; box.innerHTML = "";
  if (!gen || !M3_SHAPES[gen.kind]) return; const S = M3_SHAPES[gen.kind], p = m3ShapeFix(gen.kind, gen.p);
  const mk = ([k, l, , o = {}]) => {
    const lab = document.createElement("label"); lab.title = `${S.name}: ${(S.tip && S.tip[k]) || l}${o.n ? "" : " in mm (real size)"}. Enter or leave the field to apply; ⌘Z undoes it.`;
    const inp = document.createElement("input"); Object.assign(inp, { type: "number", inputmode: "decimal", min: "1", step: "1", value: String(+p[k].toFixed(1)) }); inp.style.width = o.n ? "38px" : "56px";
    inp.onchange = () => { const v = parseFloat(inp.value); if (!(v >= (o.min ?? 1))) { box.dataset.key = ""; m3ShapeUI(m3Target()); return; } m3ShapeSet(k, v); };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") inp.blur(); }; /* (typing a size must not trigger tool shortcuts) */
    if (o.n) Object.assign(inp, { min: String(o.min ?? 1), max: String(o.max ?? 99) }); else if (o.min === 0) inp.min = "0";
    lab.append(`${l} `, inp); box.append(lab);
  };
  S.f.filter((f) => !(f[3] && f[3].n)).forEach(mk); box.append(" mm "); S.f.filter((f) => f[3] && f[3].n).forEach(mk);
}
async function m3ShapeSet(k, v) {
  const T = m3Target(); if (!T || !T.im.model.gen) return; const m0 = T.im.model; if (m0.lock) { m3Locked(); return; }
  const gen = { ...m0.gen, kind: m0.gen.kind, p: m3ShapeFix(m0.gen.kind, { ...m0.gen.p, [k]: v }) }, nm = { ...m0, gen, mid: m3Uid() };
  try { await m3Lib(); await m3Entry(nm); } catch (e) { toast(`The shape couldn't be built (${e.message}).`); return; }
  const S = M3_SHAPES[gen.kind], F = S.f.find((f) => f[0] === k) || [k, k];
  await m3Change(`${S.name} ${F[1]} ${+gen.p[k].toFixed(1)}${F[3] && F[3].n ? "" : " mm"}`, (m) => ({ ...m, gen, mid: nm.mid }), T);
  $("camShape").dataset.key = ""; m3ShapeUI(m3Target());
}
// a shading study's objects (Camera bar: add / remove): the row is built again and framed, one undo step
async function m3StudyEdit(fn, label) {
  const T = m3Target(); if (!T || !T.im.model.gen || T.im.model.gen.kind !== "study") { toast("Objects are added to a shading study: tap Shading with no model selected, or Menu → Insert 3D shape → Shading study."); return; }
  const m0 = T.im.model; if (m0.lock) { m3Locked(); return; }
  const items = fn(m3StudyItems(m0.gen).slice()); if (!items) return;
  const gen = { kind: "study", p: m0.gen.p, items }, nm = { ...m0, gen, mid: m3Uid() }; let E;
  try { await m3Lib(); E = await m3Entry(nm); } catch (e) { toast(`The study couldn't be built (${e.message}).`); return; }
  await m3Change(label, (m) => { const o = { ...m, gen, mid: nm.mid }; if (!m.scene) { /* framed again; the picture grows or shrinks with the row, so the objects keep their size on the canvas */
      o.cam = m3Frame(E, m.cam, T.im.w / T.im.h); o.cam.dist *= m.wide || 1; const im = T.im, f = o.cam.dist / m.cam.dist, c = mPt(im.m, [im.w / 2, im.h / 2]);
      if (f > 0 && isFinite(f)) { im.m = im.m.map((v, i) => i < 4 ? v * f : v); im.m[4] = c[0] - im.m[0] * im.w / 2 - im.m[2] * im.h / 2; im.m[5] = c[1] - im.m[1] * im.w / 2 - im.m[3] * im.h / 2; } }
    return o; }, T);
  $("camShape").dataset.key = ""; m3ShapeUI(m3Target());
}

// ── Revolve: a profile drawn on the canvas turned into a 3D shape ── Draw half the outline beside an imaginary vertical
// axis (a bottle: from the middle of its top, down its side, to the middle of its base), select it and tap Revolve. The
// axis is the vertical through the side of the profile its ends are nearest to (a closed profile: the side it runs along);
// ends that stop short of the axis are closed with a flat disc. Sharp corners stay crisp edges, freehand wobble is evened
// out. Real size: the drawing's scale (1:N) gives the millimetres. Several strokes (lines and curves) make one profile.
function m3Rdp(P, tol) { // Douglas–Peucker on [[x, y], …]
  if (P.length < 3) return P.slice(); const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1; const st = [[0, P.length - 1]];
  while (st.length) { const [a, b] = st.pop(), [ax, ay] = P[a], dx = P[b][0] - ax, dy = P[b][1] - ay, L = Math.hypot(dx, dy) || 1e-9; let bi = -1, bd = tol;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i][0] - ax) * dy - (P[i][1] - ay) * dx) / L; if (d > bd) { bd = d; bi = i; } }
    if (bi > 0) { keep[bi] = 1; st.push([a, bi], [bi, b]); } }
  return P.filter((_, i) => keep[i]);
}
function m3ProfileFrom(D) { // selected strokes → { prof: runs of [r, y] (mm), h0, d0, box, left (axis on the left), rc (largest radius, canvas units) } or { err }
  const k = (units.unit === "px" ? 1 : units.scale) / PX_MM; // real mm per canvas unit
  const polys = []; for (const d of D) { const g = d.shape ? shapeGen(d.shape) : { pts: d.pts, smooth: d.smooth }, P = g.smooth ? curveDense(g.pts, 1) : g.pts; if (P.length >= 4) polys.push(P); }
  if (!polys.length) return { err: "Revolve: select the profile first (half the outline, beside its axis)." };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const P of polys) for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
  const W = x1 - x0, H = y1 - y0, S = Math.max(W, H); if (W * k < 1 || H * k < 1) return { err: "Revolve: the profile is too flat — it needs a width and a height." };
  // free ends: where no other stroke's end meets it (several strokes make one outline)
  const meet = S * 0.02, ends = [];
  polys.forEach((P, j) => { const n = P.length / 2; if (isClosed(P)) return;
    for (const i of [0, n - 1]) { const x = P[2 * i], y = P[2 * i + 1];
      if (polys.some((O, o) => (o !== j || n > 2) && !isClosed(O) && [0, O.length / 2 - 1].some((q) => !(o === j && q === i) && Math.hypot(O[2 * q] - x, O[2 * q + 1] - y) < meet))) continue;
      let m = i ? n - 2 : 1; while (m > 0 && m < n - 1 && Math.hypot(P[2 * m] - x, P[2 * m + 1] - y) < S * 0.02) m += i ? -1 : 1; /* the end's direction, over a little of the stroke */
      const dx = x - P[2 * m], dy = y - P[2 * m + 1], l = Math.hypot(dx, dy) || 1; ends.push({ j, i, x, y, tx: dx / l }); } });
  // which side the axis is on: the free ends that reach a side heading across (an outline comes in to its axis level);
  // with none (a closed outline), the side it runs along
  let sL = 0, sR = 0; const near = W * 0.15;
  for (const e of ends) { if (e.x - x0 < near) sL += Math.max(0.05, -e.tx); if (x1 - e.x < near) sR += Math.max(0.05, e.tx); }
  if (!ends.length) for (const P of polys) for (let i = 0; i < P.length / 2 - 1; i++) { const l = Math.hypot(P[2 * i + 2] - P[2 * i], P[2 * i + 3] - P[2 * i + 1]), e = W * 0.04;
    if (P[2 * i] - x0 < e && P[2 * i + 2] - x0 < e) sL += l; if (x1 - P[2 * i] < e && x1 - P[2 * i + 2] < e) sR += l; }
  const left = sL >= sR, ax = left ? x0 : x1, r = (x) => Math.max(0, (left ? x - ax : ax - x) * k), Y = (y) => (y1 - y) * k;
  const tol = Math.max(0.15, S * k * 0.003), runs = [], turn = Math.cos(45 * DEG), onAx = W * 0.1;
  // free ends: onto the axis when they nearly reach it; two loose ends near each other (a rim) joined; the rest closed with a flat disc
  const loose = ends.filter((e) => Math.abs(e.x - ax) >= onAx), done = new Set();
  for (const e of loose) { if (done.has(e)) continue; done.add(e);
    const o = loose.filter((f) => !done.has(f)).sort((a, b) => Math.hypot(a.x - e.x, a.y - e.y) - Math.hypot(b.x - e.x, b.y - e.y))[0];
    if (o && Math.hypot(o.x - e.x, o.y - e.y) < S * 0.15) { done.add(o); runs.push([[r(e.x), Y(e.y)], [r(o.x), Y(o.y)]]); }
    else runs.push([[r(e.x), Y(e.y)], [0, Y(e.y)]]); }
  polys.forEach((P, j) => {
    let Q = []; for (let i = 0; i < P.length; i += 2) Q.push([r(P[i]), Y(P[i + 1])]);
    for (const e of ends) if (e.j === j && Math.abs(e.x - ax) < onAx) Q[e.i ? Q.length - 1 : 0][0] = 0;
    Q = m3Rdp(Q, tol); let cur = [Q[0]];
    for (let i = 1; i < Q.length; i++) { const p = Q[i]; cur.push(p);
      if (p[0] < tol && Q[i - 1][0] < tol) { cur.pop(); if (cur.length >= 2) runs.push(cur); cur = [p]; continue; } /* a stretch along the axis (a closed outline's own side) adds nothing */
      if (i < Q.length - 1) { const a = Q[i - 1], b = Q[i + 1], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
        if (lu && lv && (u[0] * v[0] + u[1] * v[1]) / lu / lv < turn) { runs.push(cur); cur = [p]; } } } /* a sharp corner: a crisp edge between two runs */
    if (cur.length >= 2) runs.push(cur);
  });
  const step = Math.max(0.3, S * k / 160), out = [];
  for (const run of runs) { let P = run; if (P.length >= 3) { const d = curveDense(P.flat(), step), Q = []; for (let i = 0; i < d.length; i += 2) Q.push([Math.max(0, d[i]), d[i + 1]]); P = Q; } /* through the kept points, smoothly */
    if (P.length > 240) { const f = (P.length - 1) / 239; P = Array.from({ length: 240 }, (_, i) => P[Math.round(i * f)]); }
    out.push(P.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100])); }
  let rmax = 0, ymax = 0; for (const P of out) for (const [a, b] of P) { rmax = Math.max(rmax, a); ymax = Math.max(ymax, b); }
  if (rmax < 0.5) return { err: "Revolve: the profile lies on its axis — draw it beside the axis." };
  return { prof: out, h0: ymax, d0: 2 * rmax, box: [x0, y0, x1, y1], left, rc: rmax / k };
}
// smooth shading round curves, crisp at corners: each corner of a triangle takes the average normal of the triangles
// meeting there that turn less than `deg` from its own (non-indexed geometry, as ExtrudeGeometry makes it; in mm)
function m3Crease(geo, deg) {
  const pos = geo.getAttribute("position"), n = pos.count, F = new Float32Array(n * 3), A = new Float32Array(n * 3), groups = new Map(), c = Math.cos(deg * DEG);
  for (let t = 0; t + 2 < n; t += 3) { const ax = pos.getX(t), ay = pos.getY(t), az = pos.getZ(t), ux = pos.getX(t + 1) - ax, uy = pos.getY(t + 1) - ay, uz = pos.getZ(t + 1) - az, vx = pos.getX(t + 2) - ax, vy = pos.getY(t + 2) - ay, vz = pos.getZ(t + 2) - az;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1e-12; /* (A: weighted by area; F: unit) */
    for (let k = t; k < t + 3; k++) { A[3 * k] = x; A[3 * k + 1] = y; A[3 * k + 2] = z; F[3 * k] = x / l; F[3 * k + 1] = y / l; F[3 * k + 2] = z / l; } }
  for (let i = 0; i < n; i++) { const key = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`; let g = groups.get(key); if (!g) groups.set(key, (g = [])); g.push(i); }
  const N = new Float32Array(n * 3);
  for (const g of groups.values()) for (const i of g) { let x = 0, y = 0, z = 0;
    for (const j of g) if (F[3 * i] * F[3 * j] + F[3 * i + 1] * F[3 * j + 1] + F[3 * i + 2] * F[3 * j + 2] > c) { x += A[3 * j]; y += A[3 * j + 1]; z += A[3 * j + 2]; }
    const l = Math.hypot(x, y, z) || 1; N[3 * i] = x / l; N[3 * i + 1] = y / l; N[3 * i + 2] = z / l; }
  geo.setAttribute("normal", new M3.lib.THREE.BufferAttribute(N, 3)); return geo;
}
// ── Extrude: an outline drawn on the canvas (the front view) pushed back into a solid ── Select a closed outline (one
// stroke, or several lines and curves end to end; a gap is closed with a straight line) and tap Extrude. Outlines inside
// it are holes. Sharp corners stay crisp, freehand wobble is evened out; depth and rounded edges are in the Camera bar.
const m3Pairs = (d) => { const Q = []; for (let i = 0; i < d.length; i += 2) Q.push([d[i], d[i + 1]]); return Q; };
function m3FairLoop(Q, tol, step) { // a closed loop (no repeated end) → fewer, smooth points; corners (over 45°) kept sharp
  { let m = 0, bd = -1; Q.forEach((q, i) => { const d = Math.hypot(q[0] - Q[0][0], q[1] - Q[0][1]); if (d > bd) { bd = d; m = i; } }); /* (split at the point farthest from the start: a loop's two ends are one point) */
    const a = m3Rdp(Q.slice(0, m + 1), tol), b = m3Rdp([...Q.slice(m), Q[0]], tol); Q = [...a, ...b.slice(1, -1)]; }
  const n = Q.length; if (n < 3) return null;
  const turn = Math.cos(45 * DEG), C = [];
  for (let i = 0; i < n; i++) { const a = Q[(i - 1 + n) % n], p = Q[i], b = Q[(i + 1) % n], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(...u), lv = Math.hypot(...v); if (lu && lv && (u[0] * v[0] + u[1] * v[1]) / lu / lv < turn) C.push(i); }
  const dens = (run) => run.length >= 3 ? m3Pairs(curveDense(run.flat(), step)) : run.slice();
  if (!C.length) { const d = dens([...Q, Q[0]]); d.pop(); return d; }
  const out = []; for (let c = 0; c < C.length; c++) { const a = C[c], b = C[(c + 1) % C.length], run = []; for (let i = a; ; i = (i + 1) % n) { run.push(Q[i]); if (i === b && run.length > 1) break; } const d = dens(run); d.pop(); out.push(...d); }
  return out;
}
function m3OutlineFrom(D) { // selected strokes → { loops (mm, x from the left, y up), w0, h0, box, bridged } or { err }
  const k = (units.unit === "px" ? 1 : units.scale) / PX_MM;
  const polys = []; for (const d of D) { const g = d.shape ? shapeGen(d.shape) : { pts: d.pts, smooth: d.smooth }, P = g.smooth ? curveDense(g.pts, 1) : g.pts; if (P.length >= 4) polys.push(m3Pairs(P)); }
  if (!polys.length) return { err: "Extrude: select an outline first (a closed shape, or lines and curves end to end)." };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const P of polys) for (const [x, y] of P) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const W = x1 - x0, H = y1 - y0, S = Math.max(W, H); if (W * k < 1 || H * k < 1) return { err: "Extrude: the outline is too thin — it needs a width and a height." };
  const meet = S * 0.03, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), loops = [], open = []; let bridged = false;
  for (const P of polys) (dist(P[0], P[P.length - 1]) < meet ? loops : open).push(P);
  while (open.length) { let c = open.shift(), grown = true; /* strokes end to end: one loop */
    while (grown) { grown = false; for (let i = 0; i < open.length; i++) { const o = open[i], e = c[c.length - 1], s0 = c[0], ro = () => o.slice().reverse();
        if (dist(e, o[0]) < meet) c = c.concat(o.slice(1)); else if (dist(e, o[o.length - 1]) < meet) c = c.concat(ro().slice(1));
        else if (dist(s0, o[o.length - 1]) < meet) c = o.concat(c.slice(1)); else if (dist(s0, o[0]) < meet) c = ro().concat(c.slice(1)); else continue;
        open.splice(i, 1); grown = true; break; } }
    if (dist(c[0], c[c.length - 1]) >= meet) bridged = true; loops.push(c); }
  const tol = Math.max(0.15, S * k * 0.003), step = Math.max(0.3, S * k / 160), out = [];
  for (const P of loops) { const Q = P.map(([x, y]) => [(x - x0) * k, (y1 - y) * k]); if (dist(Q[0], Q[Q.length - 1]) < meet * k) Q.pop(); const f = Q.length >= 3 && m3FairLoop(Q, tol, step);
    if (f) out.push(f.map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100])); }
  if (!out.length) return { err: "Extrude: the outline has no area — draw a closed shape." };
  return { loops: out, w0: W * k, h0: H * k, box: [x0, y0, x1, y1], bridged };
}
async function extrudeSelection() {
  const D = selectedStrokes(); if (!D.length) { toast("Extrude: select an outline first — a closed shape (lines and curves end to end count as one)."); return; }
  const P = m3OutlineFrom(D); if (P.err) { toast(P.err); return; }
  try { await m3Lib(); } catch (e) { toast(`The 3D viewer couldn't start (${e.message}).`); return; }
  const r1 = (v) => Math.round(v * 10) / 10, dz = r1(Math.max(1, Math.min(P.w0, P.h0) * 0.4));
  const model = m3NewModel({ gen: { kind: "extrude", p: { w: r1(P.w0), h: r1(P.h0), dz, r: 0 }, loops: P.loops, w0: P.w0, h0: P.h0 } });
  let E; try { E = await m3Entry(model); } catch (e) { toast(`The outline couldn't be extruded (${e.message}).`); return; }
  const k = (units.unit === "px" ? 1 : units.scale) / PX_MM, [x0, y0, x1, y1] = P.box; /* beside the outline, at its drawn size */
  m3AddModel(model, E, "Extruded shape", 0, { at: [x1 + (x1 - x0 + dz / k) * 0.6 + 24 / view.s, (y0 + y1) / 2], ppm: 1000 / k });
  toast(`Extruded: ${r1(P.w0)} × ${r1(P.h0)} mm, ${dz} mm deep${P.loops.length > 1 ? ` (${P.loops.length} outlines: the inner ones are holes)` : ""}${P.bridged ? ". A gap in the outline was closed with a straight line" : ""}. Depth and rounded edges (edge) are in the Camera bar.`);
}
$("selExtrude").onclick = () => extrudeSelection();
async function revolveSelection() {
  const D = selectedStrokes(); if (!D.length) { toast("Revolve: select a profile first — half the outline, drawn beside its axis."); return; }
  const P = m3ProfileFrom(D); if (P.err) { toast(P.err); return; }
  try { await m3Lib(); } catch (e) { toast(`The 3D viewer couldn't start (${e.message}).`); return; }
  const r1 = (v) => Math.round(v * 10) / 10, model = m3NewModel({ gen: { kind: "revolve", p: { h: r1(P.h0), d: r1(P.d0) }, prof: P.prof, h0: P.h0, d0: P.d0 } });
  let E; try { E = await m3Entry(model); } catch (e) { toast(`The profile couldn't be revolved (${e.message}).`); return; }
  const k = (units.unit === "px" ? 1 : units.scale) / PX_MM, [x0, y0, x1, y1] = P.box, side = P.left ? 1 : -1; /* beside the profile, away from its axis, at its drawn size */
  const at = [(P.left ? x1 : x0) + side * (P.rc * 1.3 + 24 / view.s), (y0 + y1) / 2];
  m3AddModel(model, E, "Revolved shape", 0, { at, ppm: 1000 / k });
  toast(`Revolved about the ${P.left ? "left" : "right"} edge of the profile: Ø ${r1(P.d0)} × ${r1(P.h0)} mm. Drag to orbit; sizes and the shaded look are in the Camera bar. Change the profile and Revolve again for a new version.`);
}
$("selRevolve").onclick = () => revolveSelection();
// ── arranging a study's objects ── drag an object to move it across the ground (the view stays: the study keeps its
// centre, gen.c); tap one to pick it: its turn, tilt (about its own across axis; it rests on its lowest point) and lift are
// in the Camera bar. Each change is one undo step. "+ your shape" adds a revolved, extruded or library shape from the drawing.
M3.sobj = null; // the picked object: { im: image id, i: its index }
const m3StudyOf = (T) => { const m = T && T.im.model; return m && m.gen && m.gen.kind === "study" && !m.lock ? m : null; };
function m3StudyRay(T) { // the study's camera as it is: a ray (world) through a canvas point; inv: world → the study's own frame
  const im = T.im, E = M3.cache.get(im.model.mid); if (!E || !M3.lib) return null;
  let S; try { S = m3Setup(im, 0.25); } catch { return null; } S.scene.remove(E.root);
  const { THREE } = M3.lib, inner = E.root.children[0]; E.root.updateMatrixWorld(true);
  const P = S.C.projectionMatrixInverse.clone(), Wm = S.C.matrixWorld.clone(), PV = new THREE.Matrix4().multiplyMatrices(S.C.projectionMatrix, S.C.matrixWorldInverse), iv = invM(im.m);
  const ray = (x, y) => { const q = mPt(iv, [x, y]), nx = q[0] / im.w * 2 - 1, ny = 1 - q[1] / im.h * 2, a = new THREE.Vector3(nx, ny, -1).applyMatrix4(P).applyMatrix4(Wm), b = new THREE.Vector3(nx, ny, 1).applyMatrix4(P).applyMatrix4(Wm); return new THREE.Ray(a, b.sub(a).normalize()); };
  const toCanvas = (v) => { const q = v.clone().applyMatrix4(PV); return mPt(im.m, [(q.x + 1) / 2 * im.w, (1 - q.y) / 2 * im.h]); };
  return { THREE, E, inner, inv: inner.matrixWorld.clone().invert(), ray, toCanvas };
}
function m3StudyPick(R, wx, wy) {
  const rc = new R.THREE.Raycaster(); rc.ray.copy(R.ray(wx, wy));
  for (const h of rc.intersectObjects(R.E.meshes.map((x) => x.o), false)) { let o = h.object; while (o && o.userData.si == null) o = o.parent; if (o) return { i: o.userData.si, o, p: h.point }; }
  return null;
}
async function m3StudyCommit(L, im, edit, label, from = null) { // the study's items (each where it now stands) → edit → rebuilt, the camera and centre kept
  const m0 = im.model, E = M3.cache.get(m0.mid); if (!E) return;
  const objs = E.root.children[0].children.filter((o) => o.userData.si != null), r1 = (v) => Math.round(v * 10) / 10;
  const items = m3StudyItems(m0.gen).map((it, i) => { const o = objs.find((x) => x.userData.si === i), n = { ...it }; if (!n.at && o) n.at = [r1(o.position.x * 1000), r1(o.position.z * 1000)]; return n; });
  if (edit(items) === false) return;
  const nm = { ...m0, gen: { ...m0.gen, items, c: m0.gen.c || E.c }, mid: m3Uid() };
  try { await m3Entry(nm); } catch (e) { toast(`The study couldn't be built (${e.message}).`); return; }
  const f = from || imgCopy(L); im.model = nm; try { im.src = m3RenderNow(im); } catch (e) { toast(`The study couldn't be drawn (${e.message}).`); return; }
  im.data = null; im._mark = null; docVer++; push({ t: "imgs", layer: L.id, label, from: f, to: imgCopy(L) }); timing.op = label; changed(); camUI(); draw();
}
function m3StudyDown(e, wx, wy, T) { // Camera tool on a study: an object under the pointer is picked and dragged (else null: orbit as usual)
  if (!m3StudyOf(T) || e.shiftKey || e.altKey || !M3.cache.get(T.im.model.mid)) return false;
  const R = m3StudyRay(T), h = R && m3StudyPick(R, wx, wy);
  if (!h) { if (M3.sobj && M3.sobj.im === T.im.id) { M3.sobj = null; camUI(); } return false; }
  M3.sobj = { im: T.im.id, i: h.i }; pxSel = { layer: T.L.id, kind: "img", id: T.im.id };
  const lp = h.p.clone().applyMatrix4(R.inv);
  live = { kind: "cam3d", L: T.L, im: T.im, mode: "sobj", R, lp, pl: new R.THREE.Plane(new R.THREE.Vector3(0, 1, 0), -lp.y), o: h.o, pos0: h.o.position.clone(), i: h.i, m0: T.im.m.slice(), cam0: { ...T.im.model.cam, target: T.im.model.cam.target.slice() },
    from: imgCopy(T.L), src0: T.im.src, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY, ready: true };
  cv.style.cursor = "grabbing"; camUI(); draw(); return true;
}
function m3StudyMove(g) { // the object follows the pointer across a level plane through where it was grabbed
  const [wx, wy] = toWorld(g.cx, g.cy), q = g.R.ray(wx, wy).applyMatrix4(g.R.inv).intersectPlane(g.pl, new g.R.THREE.Vector3()); if (!q) return;
  g.o.position.x = g.pos0.x + q.x - g.lp.x; g.o.position.z = g.pos0.z + q.z - g.lp.z; g.o.updateMatrixWorld(true);
  if (g.raf) return; g.raf = requestAnimationFrame(() => { g.raf = 0; if (live !== g) return; g.im.src = m3RenderNow(g.im, 0.5); g.im._mark = null; docVer++; draw(); });
}
async function m3StudyUp(g) {
  const dx = g.o.position.x - g.pos0.x, dz = g.o.position.z - g.pos0.z; g.o.position.copy(g.pos0); g.o.updateMatrixWorld(true); /* (the cached build belongs to the old state: undo shows it) */
  const E0 = M3.cache.get(g.im.model.mid); if (E0) { E0.local = null; E0.adj = null; E0.silSegs = null; } /* (anything read from it while the object was away) */
  if (!g.moved || Math.hypot(dx, dz) < 1e-6) { g.im.src = g.src0; g.im._mark = null; camUI(); draw(); return; } /* a tap: picked */
  const i = g.i; await m3StudyCommit(g.L, g.im, (items) => { const it = items[i]; it.at = [Math.round((it.at[0] + dx * 1000) * 10) / 10, Math.round((it.at[1] + dz * 1000) * 10) / 10]; }, `move ${m3StudyName(m3StudyItems(g.im.model.gen)[i]).toLowerCase()}`, g.from);
}
function m3StudyMarkDraw(ctx, px) { // the picked object: a dashed box round it on the canvas, with its name
  if (tool !== "camera" || maskEdit || !M3.sobj) return; const T = m3Target(), m = m3StudyOf(T); if (!m || M3.sobj.im !== T.im.id) return;
  const im = T.im, key = `${m.mid}|${JSON.stringify(m.cam)}|${im.m}|${m.spin || 0}|${M3.sobj.i}`;
  if (!im._mark || im._mark.key !== key) { if (live && live.kind === "cam3d" && live.mode !== "sobj") return; const R = M3.lib && m3StudyRay(T); if (!R) return;
    const o = R.inner.children.find((x) => x.userData.si === M3.sobj.i); if (!o) return; const b = new R.THREE.Box3().setFromObject(o), P = [];
    for (const i of [0, 1]) for (const j of [0, 1]) for (const k of [0, 1]) P.push(R.toCanvas(new R.THREE.Vector3(i ? b.max.x : b.min.x, j ? b.max.y : b.min.y, k ? b.max.z : b.min.z)));
    im._mark = { key, b: [Math.min(...P.map((q) => q[0])), Math.min(...P.map((q) => q[1])), Math.max(...P.map((q) => q[0])), Math.max(...P.map((q) => q[1]))], name: m3StudyName(m3StudyItems(m.gen)[M3.sobj.i] || { k: "box" }) }; }
  const [x0, y0, x1, y1] = im._mark.b, pad = 6 * px; ctx.save(); ctx.setLineDash([5 * px, 4 * px]); ctx.lineWidth = 1.5 * px; ctx.strokeStyle = "#2563b8";
  ctx.strokeRect(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad); ctx.setLineDash([]); ctx.font = `600 ${11 * px}px system-ui,sans-serif`; ctx.fillStyle = "#2563b8"; ctx.textBaseline = "bottom"; ctx.fillText(im._mark.name, x0 - pad, y0 - pad - 3 * px); ctx.restore();
}
function m3ObjSet(fn, label) { // a change to the picked object (or the items), one undo step
  const T = m3Target(), m = m3StudyOf(T); if (!m || !M3.sobj || M3.sobj.im !== T.im.id) return; const i = M3.sobj.i;
  return m3Lib().then(() => m3Entry(m)).then(() => m3StudyCommit(T.L, T.im, (items) => items[i] ? fn(items[i], items, i) : false, label)).catch((e) => toast(`The study couldn't be changed (${e.message}).`));
}
$("camObjTurn").oninput = (e) => { $("camObjTurnOut").textContent = `${e.target.value}°`; };
$("camObjTurn").onchange = (e) => m3ObjSet((it) => { it.turn = +e.target.value; }, `turn object ${e.target.value}°`);
$("camObjTilt").oninput = (e) => { $("camObjTiltOut").textContent = `${e.target.value}°`; };
$("camObjTilt").onchange = (e) => m3ObjSet((it) => { it.tilt = +e.target.value; }, `tilt object ${e.target.value}°`);
$("camObjLift").onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") e.target.blur(); };
$("camObjLift").onchange = (e) => { const v = Math.max(0, parseFloat(e.target.value) || 0); m3ObjSet((it) => { it.lift = v; }, `lift object ${v} mm`); };
$("camObjDel").onclick = () => m3ObjSet((it, items, i) => { if (items.length <= 1) { toast("The last object stays: delete the layer to remove the study."); return false; } items.splice(i, 1); M3.sobj = null; }, "remove object");
$("camStudyAdd").onchange = (e) => { const v = e.target.value; e.target.value = ""; if (!v) return; const [lid, iid] = v.split(":").map(Number), L = layerOf(lid), src = L && imgsOf(L).find((x) => x.id === iid);
  if (!src || !src.model || !src.model.gen) return; const g = JSON.parse(JSON.stringify(src.model.gen));
  m3StudyEdit((it) => it.length >= M3_STUDY_MAX ? (toast(`A study holds up to ${M3_STUDY_MAX} objects.`), null) : [...it, { k: "shape", g, name: src.name }], `add ${src.name.toLowerCase()} to the study`); };
function m3StudyUI(T, m, sl) { // the Camera bar's object settings and "+ your shape" (camUI)
  const st = !!(m.gen && m.gen.kind === "study"), its = st ? m3StudyItems(m.gen) : [], so = st && M3.sobj && M3.sobj.im === T.im.id && its[M3.sobj.i] ? M3.sobj.i : -1;
  $("camObjGrp").style.display = so >= 0 ? "contents" : "none";
  if (so >= 0) { const it = its[so]; $("camObjName").textContent = `${m3StudyName(it)}:`; sl("camObjTurn", "camObjTurnOut", Math.round(it.turn || 0), (v) => `${v}°`); sl("camObjTilt", "camObjTiltOut", Math.round(it.tilt || 0), (v) => `${v}°`); if (document.activeElement !== $("camObjLift")) $("camObjLift").value = String(+(it.lift || 0).toFixed(1)); }
  const ad = $("camStudyAdd"), own = []; if (st) for (const L of layers) if (L.kind === "paint") for (const x of imgsOf(L)) if (x.model && x.model.gen && x.model.gen.kind !== "study" && M3_SHAPES[x.model.gen.kind]) own.push([`${L.id}:${x.id}`, `${x.name} (${L.name})`]);
  ad.style.display = st && own.length ? "" : "none"; const key = JSON.stringify(own); if (ad.dataset.key !== key) { ad.dataset.key = key; ad.innerHTML = ""; ad.add(new Option("+ your shape…", "")); for (const [v, t] of own) ad.add(new Option(t, v)); }
}
// ── which model the Camera works on: the one tapped, the selected image, else the top model on the active layer ──
function m3Target(wx, wy) {
  const L = cur(); if (!L || L.kind !== "paint") return null;
  const A = imgsOf(L).filter((x) => x.model);
  if (wx != null) { const hit = pickImg(L, wx, wy); if (hit && hit.model) return { L, im: hit }; }
  if (pxSel && pxSel.kind === "img" && pxSel.layer === L.id) { const s = A.find((x) => x.id === pxSel.id); if (s) return { L, im: s }; }
  return A.length ? { L, im: A[A.length - 1] } : null;
}
function m3EditLayer(L) { // back to a 3D layer's camera (the layer chip / menu)
  if (active !== L.id) { activeGroup = null; setActive(L.id); }
  const im = imgsOf(L).find((x) => x.model); if (im) pxSel = { layer: L.id, kind: "img", id: im.id };
  setTool("camera"); layersPanel(); camUI(); draw();
}
// Convert to image: the picture stays exactly as it is, the model is removed (one undo step brings it back). Only this
// command (and Merge down, which bakes the layer into pixels) ends a model; everything else keeps it editable.
function m3ToImage(L, only = null) {
  const list = imgsOf(L).filter((x) => x.model && (!only || x === only)); if (!list.length) return;
  const from = imgCopy(L);
  for (const im of list) { if (!im.data) { try { im.data = imgData(im); } catch {} } delete im.model; delete im.snap; delete im._snapW; }
  if (cgrid.link && cgrid.link.layer === L.id && list.some((x) => x.id === cgrid.link.img)) cgrid.link = null;
  const label = list.length > 1 ? `convert ${list.length} 3D models to images` : "convert 3D model to image";
  docVer++; push({ t: "imgs", layer: L.id, label, from, to: imgCopy(L) }); timing.op = label; changed(); layersPanel(); camUI(); draw();
  toast(`${list.length > 1 ? `${list.length} models are` : `${list[0].name} is`} now a plain image (as it looked). Undo brings the 3D model back.`);
}
function m3NoModel() { toast("Camera works on a 3D model: Menu → Import 3D model (GLB), or pick the layer that has one."); }
const m3Locked = () => toast("The camera is locked (Camera bar → lock).");
// a change to one model (camera, look, turn, light, section) as one undo step, with a new picture
async function m3Change(label, fn, T = m3Target()) {
  if (!T) { m3NoModel(); return; }
  const { L, im } = T; if (im.model.lock && !/lock/.test(label)) { m3Locked(); return; }
  try { await m3Lib(); await m3Entry(im.model); } catch (e) { toast(`The model couldn't be loaded (${e.message}).`); return; } // (a drawing just opened: the model is read on first use)
  const from = imgCopy(L); im.model = fn({ ...im.model, cam: { ...im.model.cam } });
  try { im.src = m3RenderNow(im); } catch (e) { toast(`The model couldn't be drawn (${e.message}).`); return; }
  im.data = null; docVer++; push({ t: "imgs", layer: L.id, label, from, to: imgCopy(L) }); timing.op = label; changed(); camUI(); draw();
}
// ── the Camera tool ──
function camDown(e, wx, wy) {
  { const T0 = m3Target(), lh = T0 && !T0.im.model.lock && m3ConsHit(T0.im, wx, wy); /* a mark of the shadow lines: the sun / lamp or where its ground lines run to */
    if (lh) { const g = live = { kind: "cam3d", L: T0.L, im: T0.im, mode: "light", lh, m0: T0.im.m.slice(), x0: e.clientX, y0: e.clientY, cam0: { ...T0.im.model.cam, target: T0.im.model.cam.target.slice() }, from: imgCopy(T0.L), src0: T0.im.src, model0: T0.im.model, ready: false, cx: e.clientX, cy: e.clientY };
      m3Lib().then(() => m3Entry(g.im.model)).then(() => { g.ready = true; if (live === g && g.moved) camMove(g, null); }).catch((err) => { toast(`The model couldn't be loaded (${err.message}).`); if (live === g) live = null; });
      cv.style.cursor = "grabbing"; draw(); return; } }
  const T = m3Target(wx, wy); if (!T) { m3NoModel(); return; }
  if (T.im.model.lock) { m3Locked(); return; }
  if (m3StudyDown(e, wx, wy, T)) return; /* a study's object: picked and moved */
  const GZ = m3Gizmo(m3Target()), hz = GZ && m3GizmoHit(GZ, wx, wy); // a handle of the axis gizmo (locked to the grid): move along that grid direction only
  if (hz) { const T2 = m3Target(); pxSel = { layer: T2.L.id, kind: "img", id: T2.im.id }; T.L = T2.L; T.im = T2.im; }
  else pxSel = { layer: T.L.id, kind: "img", id: T.im.id };
  const sc = !!T.im.model.scene, mode = hz ? "axis" : sc ? (e.shiftKey ? "ground" : e.altKey ? "sdolly" : "smove") : e.shiftKey ? "pan" : e.altKey ? "dolly" : "orbit"; // locked to the grid: it moves in the scene instead
  live = { kind: "cam3d", L: T.L, im: T.im, mode, m0: T.im.m.slice(), x0: e.clientX, y0: e.clientY, cam0: { ...T.im.model.cam, target: T.im.model.cam.target.slice() }, from: imgCopy(T.L), src0: T.im.src, ready: false, cx: e.clientX, cy: e.clientY };
  if (hz) { live.ax = hz.k; live.axv = hz.a; live.u = hz.u; live.X0 = hz.X.slice(); live.pw0 = [wx, wy]; live.sc0 = { ...T.im.model.scene }; }
  const g = live; m3Lib().then(() => m3Entry(g.im.model)).then(() => { g.ready = true; if (live === g && g.moved) camMove(g, null); }).catch((err) => { toast(`The model couldn't be loaded (${err.message}).`); if (live === g) live = null; });
  cv.style.cursor = "grabbing"; camUI(); draw(); // (a "3D model" grid switches to the model you tap)
}
function camMove(g, e) {
  if (e) { g.cx = e.clientX; g.cy = e.clientY; g.dx = e.clientX - g.x0; g.dy = e.clientY - g.y0; g.moved = g.moved || Math.hypot(g.dx, g.dy) > 2; }
  if (!g.ready || !g.moved) return;
  if (g.mode === "sobj") { m3StudyMove(g); return; }
  if (g.mode === "light") { if (!m3LightDrag(g) || g.raf) return; g.raf = requestAnimationFrame(() => { g.raf = 0; if (live !== g) return; g.im.src = m3RenderNow(g.im, 0.5); docVer++; camUI(); draw(); }); return; }
  const c = { ...g.cam0, target: g.cam0.target.slice() }, dx = g.dx || 0, dy = g.dy || 0;
  if (g.mode === "smove" || g.mode === "ground" || g.mode === "sdolly" || g.mode === "axis") { // locked to the grid: move it in the scene (its picture moves / scales; the view follows)
    const im = g.im; if (g.w0 == null) { g.w0 = im.w; g.h0 = im.h; g.sc0 = im.model.scene; } im.w = g.w0; im.h = g.h0; im.model = { ...im.model, scene: g.sc0 }; // (each step from where the drag began)
    const m0 = g.m0, s0 = Math.hypot(m0[0], m0[1]) || 1, ax = g.sc0.ax ?? im.w / 2, ay = g.sc0.ay ?? im.h / 2, c0 = [m0[4] + s0 * ax, m0[5] + s0 * ay], p = [c0[0] + dx / view.s, c0[1] + dy / view.s]; let s1 = s0, c1 = c0;
    if (g.mode === "smove") c1 = p;
    else if (g.mode === "axis") { const E = M3.cache.get(im.model.mid), [wx, wy] = toWorld(g.cx, g.cy), S = m3SceneCam(); if (!E || S.err) return; let t = m3AxisT(S, g.X0, g.axv, g.u, (wx - g.pw0[0]) * g.u[0] + (wy - g.pw0[1]) * g.u[1], E.radius); if (!(g.ctrl || e && (e.ctrlKey || e.metaKey))) { const st = m3Step(E); t = Math.round(t / st) * st; } const Y = m3Place(im, S, g.X0.map((v, i) => v + g.axv[i] * t), g.sc0, true); if (!Y) return; s1 = Y.s; c1 = Y.c; } /* (snaps in steps of a quarter of the model's size; Ctrl/⌘: free) */
    else if (g.mode === "sdolly") s1 = s0 / Math.exp(dy * 0.006);
    else { const S = m3SceneCam(); if (!S.err) { const kk = im.model.scene.k, h0 = S.d3(S.dir(c0), S.up) * kk / s0, d = S.dir(p), den = S.d3(d, S.up); if (Math.abs(den) > 1e-6 && h0 / den > 0) { s1 = kk / (h0 / den); c1 = p; } } } // along the ground: the same height, so nearer the horizon is further away
    im.m = [s1, 0, 0, s1, c1[0] - s1 * ax, c1[1] - s1 * ay]; m3SceneFit(im);
    if (g.raf) return; g.raf = requestAnimationFrame(() => { g.raf = 0; if (live !== g) return; g.im.src = m3RenderNow(g.im, 0.5); docVer++; draw(); });
    return;
  }
  if (g.mode === "orbit") { const lim = g.cam0.proj === "p2" ? P2_EL : 89.9 * DEG, e0 = Math.max(-lim, Math.min(lim, g.cam0.el)); c.az = g.cam0.az - dx * 0.008; c.el = Math.max(-lim, Math.min(lim, e0 + dy * 0.008)); }
  else if (g.mode === "dolly") c.dist = g.cam0.dist * Math.exp(dy * 0.006);
  else { // pan: the model follows the pointer (in the picture's scale on screen)
    const B = m3Basis(g.cam0), visH = 2 * g.cam0.dist * Math.tan(m3Fov(g.cam0) / 2), scr = Math.hypot(g.im.m[2], g.im.m[3]) * g.im.h * view.s, k = visH / scr;
    for (let i = 0; i < 3; i++) c.target[i] = g.cam0.target[i] - B.r[i] * dx * k + B.u[i] * dy * k;
  }
  g.im.model = { ...g.im.model, cam: c };
  if (g.raf) return; // one preview render per frame (half size)
  g.raf = requestAnimationFrame(() => { g.raf = 0; if (live !== g) return; g.im.src = m3RenderNow(g.im, 0.5); docVer++; draw(); });
}
async function camUp(g) {
  cv.style.cursor = CURSORS.camera;
  if (g.raf) cancelAnimationFrame(g.raf);
  if (g.mode === "sobj") { await m3StudyUp(g); return; }
  if (!g.moved || !g.ready) { g.im.src = g.src0; if (g.model0) g.im.model = g.model0; draw(); return; }
  g.im.src = m3RenderNow(g.im); g.im.data = null; docVer++;
  const label = { orbit: "orbit camera", pan: "pan camera", dolly: "dolly camera", smove: "move in the scene", axis: "move along the grid", ground: "move along the ground", sdolly: "move closer / further", light: "move the light" }[g.mode] || "camera";
  push({ t: "imgs", layer: g.L.id, label, from: g.from, to: imgCopy(g.L) }); timing.op = label; changed(); camUI(); draw();
}
// ── the axis gizmo (a model locked to the grid): handles along the grid's own directions — red to VP1, blue to VP2, green up ──
// Drag a handle: the model slides along that one direction (a straight line to its vanishing point), in steps of a quarter of
// its size (Ctrl/⌘: free). Arrow keys nudge it the same way: ←/→ across, ↑/↓ further / closer, PgUp/PgDn up / down (Shift: 4×).
const M3_STEP = 0.25, M3_AX = [{ k: "x", col: "#d9433b", lab: "X", name: "to VP1" }, { k: "y", col: "#2f6fd6", lab: "Z", name: "up" }, { k: "z", col: "#2f9e5a", lab: "Y", name: "to VP2" }]; /* (CAD names and colours: X red and Y green on the ground, Z blue up; k is the code's own key, y = up) */
const m3Proj = (S, X) => { const zz = -X[2]; return [S.P[0] + S.F * X[0] / zz, S.P[1] - S.F * X[1] / zz]; };
function m3Gizmo(T) { // → { c, X, S, h: [{ k, col, a, u, end }] } for a model locked to the grid, else null
  if (!T || !T.im.model || !T.im.model.scene) return null; const E = M3.cache.get(T.im.model.mid); if (!E) return null;
  const SV = m3SceneView(T.im); if (!SV) return null; const { S, X } = SV, R = E.radius, zz0 = -X[2], c = SV.c, ax = [S.a1, S.up, S.a2];
  const h = ax.map((a, i) => { const L = Math.min(R * 0.5, Math.max(1e-6, (zz0 - R * 0.15) / Math.max(Math.abs(a[2]), 1e-9))), q = m3Proj(S, X.map((v, j) => v + a[j] * L)), d = [q[0] - c[0], q[1] - c[1]], l = Math.hypot(d[0], d[1]), u = l > 1e-9 ? [d[0] / l, d[1] / l] : [i === 1 ? 0 : 1, i === 1 ? -1 : 0]; return { ...M3_AX[i], a, u, end: [c[0] + u[0] * 68 / view.s, c[1] + u[1] * 68 / view.s] }; });
  return { c, X, S, h };
}
function m3GizmoHit(G, wx, wy) {
  const px = 1 / view.s; let best = null;
  for (const o of G.h) { const dx = o.end[0] - G.c[0], dy = o.end[1] - G.c[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((wx - G.c[0]) * dx + (wy - G.c[1]) * dy) / l2)), de = Math.hypot(wx - o.end[0], wy - o.end[1]), dl = Math.hypot(wx - G.c[0] - t * dx, wy - G.c[1] - t * dy);
    const d = de <= 16 * px ? de : t > 0.25 && dl <= 8 * px ? dl + 5 * px : Infinity; if (d < Infinity && (!best || d < best.d)) best = { d, o }; }
  return best && { k: M3_AX.findIndex((x) => x.k === best.o.k), a: best.o.a, u: best.o.u, X: G.X };
}
function m3GizmoDraw(ctx, px) {
  try { m3StudyMarkDraw(ctx, px); } catch (e) { console.warn("study mark:", e); }
  if (tool !== "camera" || maskEdit) return; const T = m3Target(), G = m3Gizmo(T); if (!G) return;
  const act = live && live.kind === "cam3d" && live.mode === "axis" ? live.ax : -1;
  ctx.save(); ctx.lineCap = "round"; ctx.font = `600 ${9.5 * px}px system-ui,sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  G.h.forEach((o, i) => { if (act >= 0 && i !== act) ctx.globalAlpha = 0.25; else ctx.globalAlpha = 1;
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 4 * px; ctx.beginPath(); ctx.moveTo(G.c[0], G.c[1]); ctx.lineTo(o.end[0], o.end[1]); ctx.stroke();
    ctx.strokeStyle = o.col; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.moveTo(G.c[0], G.c[1]); ctx.lineTo(o.end[0], o.end[1]); ctx.stroke();
    ctx.fillStyle = o.col; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.75 * px; ctx.beginPath(); ctx.arc(o.end[0], o.end[1], 9.5 * px, 0, 7); ctx.stroke(); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText(o.lab, o.end[0], o.end[1] + px * 0.5); });
  ctx.restore();
}
// The shadow lines on the canvas (m3Construct has the rules): the horizon and the vertical through the light and the point
// its ground lines run to, drawn right across the view; orange light rays, blue ground lines, the shadow's outline dark.
// The light's two marks are handles for the Camera tool (m3LightDrag). A mark outside the view gets a pointer at the
// view's edge, and "show all" (m3ConsFit) zooms out to hold both.
const M3_CC = { ray: "#d1541c", grd: "#2563b8", out: "#1f1d1a", hor: "#4f4b45", drop: "#8a857c" };
const m3ConsNames = (c) => c.lamp ? ["lamp", "lamp foot"] : [c.front ? "sun · light VP" : "light VP (sun behind you)", "shadow VP"];
function m3ConsDraw(ctx, px) {
  const T = tool === "camera" && !maskEdit ? m3Target() : null, chips = [], far = 3e4 * px;
  ctx.save(); ctx.lineCap = "round"; ctx.lineJoin = "round";
  const seg = (a, b, col, wd, dash) => { ctx.strokeStyle = col; ctx.lineWidth = wd * px; ctx.setLineDash(dash ? [6 * px, 4 * px] : []); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); };
  const long = (a, b, col, wd, dash) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l < 1e-12) return; const k = far / l; seg([a[0] - dx * k, a[1] - dy * k], [a[0] + dx * k, a[1] + dy * k], col, wd, dash); };
  const from = (vp, a, s, col, wd) => { /* from its vanishing point (or the lamp) through a to s; with neither (Ortho), through both */
    if (!vp) { const d = [s[0] - a[0], s[1] - a[1]]; seg([a[0] - d[0] * 0.25, a[1] - d[1] * 0.25], [s[0] + d[0] * 0.25, s[1] + d[1] * 0.25], col, wd); return; }
    const l = Math.hypot(s[0] - vp[0], s[1] - vp[1]); if (l < 1e-12) return; const d = [(s[0] - vp[0]) / l, (s[1] - vp[1]) / l], ta = (a[0] - vp[0]) * d[0] + (a[1] - vp[1]) * d[1];
    const lo = Math.max(Math.min(0, ta), l - far), hi = Math.min(Math.max(l, ta) + 10 * px, l + far); seg([vp[0] + d[0] * lo, vp[1] + d[1] * lo], [vp[0] + d[0] * hi, vp[1] + d[1] * hi], col, wd);
  };
  const dot = (p, col, r) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p[0], p[1], r * px, 0, 7); ctx.fill(); };
  const text = (t, x, y, col, al = "left") => { ctx.setLineDash([]); ctx.font = `600 ${11 * px}px system-ui,sans-serif`; ctx.textBaseline = "middle"; ctx.textAlign = al; ctx.lineWidth = 3.5 * px; ctx.strokeStyle = "rgba(255,255,255,.92)"; ctx.strokeText(t, x, y); ctx.fillStyle = col; ctx.fillText(t, x, y); };
  for (const L of layers) { if (L.kind !== "paint" || !shown(L)) continue;
    for (const im of imgsOf(L)) { if (!im.model || im.q || im.lat) continue; const c = m3ConsOf(im); if (!c || !c.parts) continue;
      const W = (p) => p && mPt(im.m, [p[0] * im.w, p[1] * im.h]), act = !!T && T.im === im && !im.model.lock, Lq = W(c.L), Fq = W(c.F), names = m3ConsNames(c);
      if (c.hor) { const a = W(c.hor[0]), b = W(c.hor[1]); long(a, b, M3_CC.hor, 1.25); text("horizon", a[0] + 6 * px, a[1] - 9 * px, M3_CC.hor); }
      { const A = Fq || Lq; if (A && c.vd) { const B = W([(c.F || c.L)[0] + c.vd[0] * 0.1, (c.F || c.L)[1] + c.vd[1] * 0.1]); if (c.lamp && Lq && Fq) seg(Lq, Fq, M3_CC.ray, 1.5); else long(A, B, M3_CC.ray, 1, true); } }
      for (const P of c.parts) {
        if (P.hull) { const H = P.hull.map(W); ctx.strokeStyle = M3_CC.out; ctx.lineWidth = 1.5 * px; ctx.setLineDash([]); ctx.beginPath(); H.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke(); }
        for (const K of P.keys) { const t = W(K.t), b = W(K.b), s = W(K.s);
          seg(t, b, M3_CC.drop, 1, true); from(Fq, b, s, M3_CC.grd, 1.1); from(Lq, t, s, M3_CC.ray, 1.1);
          dot(t, M3_CC.ray, 2.6); dot(b, M3_CC.grd, 2.6); dot(s, "#fff", 3.8); dot(s, M3_CC.out, 2.6); }
      }
      [[Lq, M3_CC.ray, names[0], c.lamp ? "lamp" : "sun"], [Fq, M3_CC.grd, names[1], "vp"]].forEach(([q, col, name, kind]) => { if (!q) return;
        const r = act ? 7 : 5; ctx.setLineDash([]); ctx.strokeStyle = col; ctx.lineWidth = 2 * px;
        if (kind === "sun" && c.front) { ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.moveTo(q[0] + Math.cos(a) * (r + 3) * px, q[1] + Math.sin(a) * (r + 3) * px); ctx.lineTo(q[0] + Math.cos(a) * (r + 7) * px, q[1] + Math.sin(a) * (r + 7) * px); } ctx.stroke(); }
        ctx.fillStyle = kind === "lamp" ? "#ffd75a" : "#fff"; ctx.beginPath(); ctx.arc(q[0], q[1], r * px, 0, 7); ctx.fill(); ctx.stroke(); dot(q, col, 2.2);
        const X = ctx.getTransform(), rt = X.a * q[0] + X.c * q[1] + X.e > ctx.canvas.width * 0.8; /* (near the right edge: the label goes on its left) */
        text(name, q[0] + (rt ? -1 : 1) * (kind === "sun" && c.front ? 20 : 12) * px, q[1], col, rt ? "right" : "left"); chips.push({ q, col, name });
      });
    } }
  ctx.restore();
  if (!chips.length) return;
  /* a mark outside the view: a pointer toward it at the view's edge (inside the bars) */
  const X = ctx.getTransform(), k = Math.hypot(X.a, X.b) * px, cw = ctx.canvas.width, ch = ctx.canvas.height, r = cv.getBoundingClientRect();
  const sc = chips.map((c) => ({ ...c, x: X.a * c.q[0] + X.c * c.q[1] + X.e, y: X.b * c.q[0] + X.d * c.q[1] + X.f })).filter((c) => c.x < 0 || c.y < 0 || c.x > cw || c.y > ch); if (!sc.length) return;
  const bar = ($("uiCtx") || $("bar")).getBoundingClientRect(), side = innerWidth > 760 ? $("side").getBoundingClientRect().width + 24 : 0;
  const x0 = 96 * k, y0 = (Math.max(bar.bottom - r.top, 0) + 18) * k, x1 = cw - (side + 18) * k, y1 = ch - 76 * k, mx = (x0 + x1) / 2, my = (y0 + y1) / 2; if (x1 - x0 < 80 * k || y1 - y0 < 80 * k) return;
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = `600 ${11 * k}px system-ui,sans-serif`; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  for (const c of sc) {
    const dx = c.x - mx, dy = c.y - my, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
    const t = Math.min(Math.abs(dx) > 1e-9 ? ((dx > 0 ? x1 : x0) - mx) / dx : Infinity, Math.abs(dy) > 1e-9 ? ((dy > 0 ? y1 : y0) - my) / dy : Infinity), ex = mx + dx * t, ey = my + dy * t, s = 8 * k;
    ctx.fillStyle = c.col; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 * k; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * s * 1.7 - uy * s * 0.75, ey - uy * s * 1.7 + ux * s * 0.75); ctx.lineTo(ex - ux * s * 1.7 + uy * s * 0.75, ey - uy * s * 1.7 - ux * s * 0.75); ctx.closePath(); ctx.stroke(); ctx.fill();
    const al = ux > 0.35 ? "right" : ux < -0.35 ? "left" : "center", tx = ex - ux * s * 2.6, ty = ey - uy * s * 2.6 - (al === "center" ? uy * 6 * k : 0); ctx.textAlign = al;
    ctx.lineWidth = 3.5 * k; ctx.strokeStyle = "rgba(255,255,255,.92)"; ctx.strokeText(c.name, tx, ty); ctx.fillStyle = c.col; ctx.fillText(c.name, tx, ty);
  }
  ctx.restore();
}
function m3ConsHit(im, wx, wy) { // the light's mark under the pointer: "L" (sun / lamp) or "F" (shadow VP / lamp foot)
  const c = im.model && im.model.cons && im.model.style === "shade" && !im.q && !im.lat && im._cons; if (!c) return null;
  let best = null; for (const k of ["L", "F"]) { if (!c[k]) continue; const q = mPt(im.m, [c[k][0] * im.w, c[k][1] * im.h]), d = Math.hypot(wx - q[0], wy - q[1]); if (d <= 14 / view.s && (!best || d < best.d)) best = { k, d }; }
  return best && best.k;
}
// Dragging a mark moves the light. A sun: its light VP anywhere (the sun's direction is the view ray through that point),
// its shadow VP along the horizon (turns the sun round, its height kept). A lamp: the lamp up and down above its foot,
// the foot across the ground (the lamp's height kept).
function m3LightDrag(g) {
  const im = g.im, m = im.model, V = M3.lib.THREE.Vector3;
  if (!g.LS) { const S = m3Setup(im, 1), LT = m3Light(S, m); S.scene.remove(S.E.root); g.LS = { C: S.C, E: S.E, LT, sun0: m3SunOf(m) }; }
  const { C, E, LT, sun0 } = g.LS, [wx, wy] = toWorld(g.cx, g.cy), q = mPt(invM(im.m), [wx, wy]), nx = 2 * q[0] / im.w - 1, ny = 1 - 2 * q[1] / im.h;
  const O = new V(nx, ny, -1).unproject(C), v = new V(nx, ny, 1).unproject(C).sub(O).normalize(); /* the view ray through the pointer */
  let d, D = sun0.dist;
  if (!LT.lamp) {
    if (g.lh === "L") { d = v.clone(); if (g.sgn == null) g.sgn = v.dot(LT.dir) < 0 ? -1 : 1; d.multiplyScalar(g.sgn); if (d.y < 0) d.negate(); /* (dragged across the horizon: the sun in front of you becomes the sun behind you) */ }
    else { const hv = new V(v.x, 0, v.z); if (hv.lengthSq() < 1e-9) return false; hv.normalize(); if (g.sgn == null) g.sgn = hv.dot(LT.dir) < 0 ? -1 : 1; const el = m3Clamp(sun0.el, 1, 90) * DEG; d = hv.multiplyScalar(g.sgn * Math.cos(el)).setY(Math.sin(el)); }
  } else {
    const fy = E.floor; let F = new V(LT.pos.x, fy, LT.pos.z), hgt = LT.pos.y - fy;
    if (g.lh === "F") { if (Math.abs(v.y) < 1e-6) return false; const t = (fy - O.y) / v.y; if (t <= 0) return false; /* (above the horizon: not on the ground) */ F = O.clone().addScaledVector(v, t); }
    else { const n = C.getWorldDirection(new V()); n.y = 0; if (n.lengthSq() < 1e-6) C.getWorldDirection(n); n.normalize(); const den = v.dot(n); if (Math.abs(den) < 1e-6) return false; const t = F.clone().sub(O).dot(n) / den; if (t <= 0) return false; hgt = Math.max(E.radius * 0.05, O.y + v.y * t - fy); }
    const vec = new V(F.x, hgt, F.z); D = m3Clamp(vec.length() / E.radius, 0.3, 20); d = vec.normalize();
  }
  const el = m3Clamp(Math.asin(m3Clamp(d.y, -1, 1)) / DEG, 2, 90), az = Math.atan2(d.dot(LT.rh), d.dot(LT.bh)) / DEG;
  im.model = { ...m, sun: { ...m3SunOf(m), az: +az.toFixed(2), el: +el.toFixed(2), dist: +D.toFixed(3) } }; return true;
}
function m3ConsFit(auto) { // zoom out until the picture and the light's marks are all in view (auto: only when a mark within reach is hidden — behind a bar, the layers or off the view — and without a word)
  const T = m3Target(), c = T && m3ConsOf(T.im); if (!c) { if (!auto) toast("Turn on “shadow lines” first (Camera bar, shaded look)."); return; }
  const im = T.im, W = (p) => mPt(im.m, [p[0] * im.w, p[1] * im.h]), P = [[0, 0], [1, 0], [1, 1], [0, 1]].map(W), size = Math.hypot(P[2][0] - P[0][0], P[2][1] - P[0][1]), mid = W([0.5, 0.5]), names = m3ConsNames(c), out = [];
  [c.L, c.F].forEach((p, i) => { if (!p) return; const q = W(p); if (Math.hypot(q[0] - mid[0], q[1] - mid[1]) < size * 12) P.push(q); else out.push(names[i]); });
  if (auto) { const r = cv.getBoundingClientRect(), side = innerWidth > 760 ? $("side").getBoundingClientRect().width + 24 : 0, top = Math.max(($("uiCtx") || $("bar")).getBoundingClientRect().bottom, 62) + 8; /* (the area the bars leave free, as fitDrawing has it) */
    if (P.slice(4).every((q) => { const v = w2s(q[0], q[1], view), x = v[0] + r.left, y = v[1] + r.top; return x >= 16 && x <= innerWidth - 16 - side && y >= top && y <= innerHeight - 62; })) return; }
  fitDrawing([Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))]);
  if (out.length && !auto) toast(`The ${out.join(" and the ")} ${out.length > 1 ? "are" : "is"} too far away to show: a wider lens (24 mm) or a light more in line with your view brings ${out.length > 1 ? "them" : "it"} closer.`);
}
function m3AxisT(S, X0, a, u, q, R) { // the distance t along axis a from X0 whose picture is q (canvas units) along u from where it began
  const zz0 = -X0[2], lim = (zz0 - R * 0.15) / Math.max(Math.abs(a[2]), 1e-9), lo0 = a[2] > 0 ? -1e4 * R : -lim, hi0 = a[2] > 0 ? lim : 1e4 * R, /* (a[2] > 0: moving that way comes towards the camera, so the far end is limited; else the near end) */ c0 = m3Proj(S, X0);
  let lo = Math.max(lo0, -1e4 * R), hi = Math.min(hi0, 1e4 * R);
  const f = (t) => { const p = m3Proj(S, X0.map((v, i) => v + a[i] * t)); return (p[0] - c0[0]) * u[0] + (p[1] - c0[1]) * u[1]; };
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (f(m) < q) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
function m3Place(im, S, Xn, sc, noFit = false) { // put a locked model's centre at Xn (camera coordinates): its picture moves and scales
  if (-Xn[2] < 1e-6) return null; const s1 = sc.k / Math.hypot(Xn[0], Xn[1], Xn[2]) /* (the picture's scale is k / the distance along the ray, not the depth) */, c = m3Proj(S, Xn), ax = sc.ax ?? im.w / 2, ay = sc.ay ?? im.h / 2;
  if (noFit) return { s: s1, c }; /* (a drag: camMove sets the picture and fits it once) */ im.m = [s1, 0, 0, s1, c[0] - s1 * ax, c[1] - s1 * ay]; m3SceneFit(im); return { s: s1, c };
}
function m3Nudge(e) { // arrow keys: nudge a model locked to the grid (Camera tool)
  if (tool !== "camera" || live || maskEdit || e.metaKey || e.ctrlKey || e.altKey) return false;
  const key = e.key; if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(key)) return false;
  const T = m3Target(); if (!T || !T.im.model.scene || T.im.model.lock) return false; const G = m3Gizmo(T); if (!G) return false;
  const E = M3.cache.get(T.im.model.mid), st = m3Step(E) * (e.shiftKey ? 4 : 1);
  const gx = G.h[0], gz = G.h[2], horiz = Math.abs(gx.u[0]) >= Math.abs(gz.u[0]) ? [gx, gz] : [gz, gx]; // across: the ground direction that runs more sideways on screen
  let o, t;
  if (key === "ArrowLeft" || key === "ArrowRight") { o = horiz[0]; t = (key === "ArrowRight" ? 1 : -1) * (o.u[0] >= 0 ? 1 : -1) * st; }
  else if (key === "ArrowUp" || key === "ArrowDown") { o = horiz[1]; t = (key === "ArrowUp" ? 1 : -1) * (Math.abs(o.a[2]) > 1e-4 ? (o.a[2] < 0 ? 1 : -1) : (o.u[1] < 0 ? 1 : -1)) * st; } // up: further away
  else { o = G.h[1]; t = (key === "PageUp" ? 1 : -1) * st; }
  const im = T.im, from = imgCopy(T.L), sc = { ...im.model.scene }; im.model = { ...im.model, scene: sc };
  const Y = m3Place(im, G.S, G.X.map((v, i) => v + o.a[i] * t), sc); if (!Y) { toast("That is too close to the camera."); return true; }
  im.src = m3RenderNow(im); im.data = null; docVer++; push({ t: "imgs", layer: T.L.id, label: "nudge along the grid", from, to: imgCopy(T.L) }); timing.op = "nudge along the grid"; changed(); camUI(); draw(); return true;
}
// ── its bar (and ⋯: light, section) ──
const M3_VIEWS = { front: [0, 0], side: [90, 0], top: [0, 89.9], iso: [45, 35.264] };
function camUI() {
  const T = m3Target(), m = T && T.im.model;
  for (const id of ["camPersp", "camP2", "camOrtho", "camLens", "camStyle", "camSpin", "camLock", "camFit", "camGrid", "camLight", "camCut", "camCutAt", "camCap", "camScene", "camSunAz", "camSunEl", "camSoft", "camMat", "camVal", "camCons", "camDist", "camConsFit"]) $(id).disabled = !m;
  for (const id of ["camLightSeg", "camSunSeg", "camStudySeg"]) for (const b of $(id).children) b.disabled = !m;
  for (const b of $("camViews").children) b.disabled = !m;
  try { m3ShapeUI(T); } catch {}
  $("camShadeBtn").classList.toggle("on", !!(m && m.style === "shade"));
  if (!m) { $("camInfo").textContent = "import a 3D model or insert a 3D shape (Menu)"; $("camObjGrp").style.display = $("camStudyAdd").style.display = "none"; return; }
  $("camPersp").classList.toggle("on", m.cam.proj !== "ortho" && m.cam.proj !== "p2"); $("camP2").classList.toggle("on", m.cam.proj === "p2"); $("camOrtho").classList.toggle("on", m.cam.proj === "ortho");
  const lens = $("camLens"), lv = String(Math.round(m.cam.lens)); if (![...lens.options].some((o) => o.value === lv)) lens.add(new Option(`${lv} mm`, lv)); lens.value = lv; lens.disabled = m.cam.proj === "ortho";
  $("camStyle").value = m.style || "clay"; const shd = m.style === "shade"; $("camShadeGrp").style.display = shd ? "contents" : "none"; $("camLightLbl").style.display = shd ? "none" : "";
  $("camLock").checked = !!m.lock; $("camScene").checked = !!m.scene;
  if (m.scene) { for (const id of ["camPersp", "camP2", "camOrtho", "camLens", "camFit", "camGrid"]) $(id).disabled = true; for (const b of $("camViews").children) b.disabled = true; $("camPersp").classList.remove("on"); $("camP2").classList.remove("on"); $("camOrtho").classList.remove("on"); } // locked to the grid: the grid is its camera
  const linked = !!(cgrid.link && cgrid.link.layer === T.L.id && cgrid.link.img === T.im.id); $("camGrid").classList.toggle("on", linked);
  const sl = (id, out, v, f) => { if (!$(id).dataset.drag) { if (+$(id).value !== v) $(id).value = v; $(out).textContent = f(v); } }; // (not while it is being dragged: setting a range input mid-drag makes it jump)
  sl("camSpin", "camSpinOut", Math.round(m.spin || 0), (v) => `${v}°`); sl("camLight", "camLightOut", Math.round(m.light ?? 135), (v) => `${v}°`);
  if (shd) { const su = m3SunOf(m); sl("camSunAz", "camSunAzOut", Math.round(su.az), (v) => `${v}°`); sl("camSunEl", "camSunElOut", Math.round(su.el), (v) => `${v}°`); sl("camSoft", "camSoftOut", Math.round(su.soft), (v) => `${v}°`); $("camMat").value = m.mat || "matte"; $("camVal").value = m.values || ""; $("camCons").checked = !!m.cons;
    const lamp = su.kind === "lamp", st = !!(m.gen && m.gen.kind === "study"), n = st ? m3StudyItems(m.gen).length : 0;
    for (const b of $("camLightSeg").children) b.classList.toggle("on", (b.dataset.light === "lamp") === lamp);
    $("camDistLbl").style.display = lamp ? "" : "none"; if (lamp) sl("camDist", "camDistOut", Math.round(su.dist * 10) / 10, (v) => `${v}×`);
    $("camConsFit").style.display = m.cons ? "" : "none"; $("camStudySeg").style.display = st ? "" : "none";
    if (st) for (const b of $("camStudySeg").children) b.disabled = b.dataset.add ? n >= M3_STUDY_MAX : n <= 1; }
  m3StudyUI(T, m, sl);
  $("camCut").value = (m.cut && m.cut.axis) || ""; sl("camCutAt", "camCutAtOut", Math.round(((m.cut && m.cut.at) || 0) * 100), (v) => `${v}%`); $("camCutAt").disabled = $("camCap").disabled = !(m.cut && m.cut.axis); $("camCap").value = m.cap || "solid";
  const E = M3.cache.get(m.mid), at = m.scene && cgrid.cam && m.scene.at, k = m3CPM(), mf = (v) => pcamFmt(v * k);
  const where = at && E ? `in the set-up: ${mf(at[0])} across, ${mf(at[1])} back, ${Math.abs(at[2] + E.floor) < 1e-4 ? "on the floor" : mf(at[2] + E.floor) + " up"}${E.bb ? ` · ${mf(E.bb.max.x - E.bb.min.x)} × ${mf(E.bb.max.z - E.bb.min.z)} × ${mf(E.bb.max.y - E.bb.min.y)} high` : ""} · ` : "";
  $("camInfo").textContent = `${T.im.name}${imgsOf(T.L).filter((x) => x.model).length > 1 ? " (tap another to switch)" : ""} · ` + where + (shd && m.cons && !m.lock ? `shadow lines: drag the ${m3SunOf(m).kind === "lamp" ? "lamp (up / down) or its foot (across the ground)" : "light VP or the shadow VP"} to move the light · ` : "") + (m.lock ? "camera locked" : m.scene ? "locked to the grid · drag the X / Y / Z handles to slide along the grid · drag: move · Shift: along the ground · Alt: closer / further · arrow keys, PgUp / PgDn: nudge" : "drag: orbit · Shift: pan · Alt: dolly");
}
$("camPersp").onclick = () => m3Change("perspective", (m) => { m.cam.proj = "persp"; return m; });
$("camScene").onchange = (e) => { const T = m3Target(); if (!T) { m3NoModel(); camUI(); return; } if (e.target.checked) m3Lock(T); else m3Unlock(T); };
$("camOrtho").onclick = () => m3Change("orthographic", (m) => { m.cam.proj = "ortho"; return m; });
$("camP2").onclick = () => m3Change("2-point perspective", (m) => { m.cam.proj = "p2"; m.cam.roll = 0; m.cam.el = Math.max(-P2_EL, Math.min(P2_EL, m.cam.el)); return m; });
$("camLens").onchange = (e) => m3Change(`lens ${e.target.value} mm`, (m) => { const f0 = m3Fov(m.cam); m.cam.lens = +e.target.value; m.cam.dist *= Math.tan(f0 / 2) / Math.tan(m3Fov(m.cam) / 2); return m; }); // the model keeps its size in the picture: the camera moves in or out
function m3SetLook(style, label, T = m3Target()) { return m3Change(label, (m) => {
  if (style === "shade" && m.style !== "shade") m.lookBack = m.style || "clay"; /* (the Shading button turns back to it) */
  m.style = style;
  if (m.style === "shade" && !m.wide && !m.scene && T) { /* the first time: a wider picture (the model keeps its size on the canvas), so its shadows have room */
    const f = 1.5, im = T.im, c = mPt(im.m, [im.w / 2, im.h / 2]); m.wide = f; m.cam.dist *= f;
    im.m = im.m.map((v, i) => i < 4 ? v * f : v); im.m[4] = c[0] - im.m[0] * im.w / 2 - im.m[2] * im.h / 2; im.m[5] = c[1] - im.m[1] * im.w / 2 - im.m[3] * im.h / 2;
  }
  return m; }, T); }
$("camStyle").onchange = (e) => m3SetLook(e.target.value, `look: ${e.target.selectedOptions[0].textContent}`);
$("camShadeBtn").onclick = () => { /* the shading study in one tap: this model shaded (again: its look before), or, with no model, the study set */
  const T = m3Target(); if (!T) { insertShape("study"); return; }
  const m = T.im.model; if (m.style === "shade") m3SetLook(m.lookBack && m.lookBack !== "shade" ? m.lookBack : "clay", "shading study off", T); else m3SetLook("shade", "shading study", T);
};
$("camSunSeg").onclick = (e) => { const b = e.target.closest("button[data-sun]"); if (!b) return; m3Change(`sun: ${b.textContent.trim()}`, (m) => { m.sun = { ...m3SunOf(m), ...M3_SUNS[b.dataset.sun] }; return m; }); };
$("camMat").onchange = (e) => m3Change(`surface: ${e.target.selectedOptions[0].textContent}`, (m) => { m.mat = e.target.value; return m; });
$("camVal").onchange = (e) => m3Change(`shading: ${e.target.selectedOptions[0].textContent}`, (m) => { m.values = e.target.value || undefined; return m; });
$("camCons").onchange = (e) => m3Change(e.target.checked ? "shadow lines" : "no shadow lines", (m) => { m.cons = e.target.checked || undefined; return m; });
$("camConsFit").onclick = () => m3ConsFit();
$("camLightSeg").onclick = (e) => { const b = e.target.closest("button[data-light]"); if (!b) return; Promise.resolve(m3Change(b.dataset.light === "lamp" ? "light: lamp" : "light: sun", (m) => { const s0 = m3SunOf(m); m.sun = { ...s0, kind: b.dataset.light };
  if (b.dataset.light === "lamp" && s0.kind !== "lamp") Object.assign(m.sun, { el: Math.max(s0.el, 50), soft: Math.min(s0.soft, 2) }); /* a lamp just switched on: high enough for a compact shadow, and a small bulb (a near light blurs its shadows far more than the sun) */
  return m; })).then(() => requestAnimationFrame(() => m3ConsFit(true))); }; /* (the marks are other ones now, at other places: keep them in view) */
$("camStudySeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; const k = b.dataset.add;
  if (k) m3StudyEdit((it) => it.length >= M3_STUDY_MAX ? (toast(`A study holds up to ${M3_STUDY_MAX} objects.`), null) : [...it, k], `add ${M3_STUDY[k].toLowerCase()}`);
  else m3StudyEdit((it) => it.length <= 1 ? (toast("The last object stays: delete the layer to remove the study."), null) : it.slice(0, -1), "remove the last object"); };
$("camLock").onchange = (e) => m3Change(e.target.checked ? "lock camera" : "unlock camera", (m) => { m.lock = e.target.checked; return m; });
$("camViews").onclick = (e) => { const b = e.target.closest("button[data-v]"); if (!b) return; const [az, el] = M3_VIEWS[b.dataset.v]; m3Change(`${b.textContent.trim()} view`, (m) => { m.cam.az = az * DEG; m.cam.el = el * DEG; m.cam.roll = 0; return m; }); };
$("camFit").onclick = () => { const T = m3Target(); if (!T) { m3NoModel(); return; } m3Change("fit model", (m) => { const E = M3.cache.get(m.mid); m.cam = m3Frame(E, m.cam, T.im.w / T.im.h); return m; }, T); };
$("camCut").onchange = (e) => m3Change(e.target.value ? `section ${e.target.selectedOptions[0].textContent}` : "no section", (m) => { m.cut = e.target.value ? { axis: e.target.value, at: (m.cut && m.cut.at) || 0 } : null; return m; });
$("camCap").onchange = (e) => m3Change(`section fill: ${e.target.selectedOptions[0].textContent}`, (m) => { m.cap = e.target.value; return m; });
$("camGrid").onclick = () => {
  const T = m3Target(); if (!T) { m3NoModel(); return; }
  if (cgrid.link && cgrid.link.layer === T.L.id && cgrid.link.img === T.im.id) { cgrid.link = null; toast("The grid stays where it is; it no longer follows the camera."); }
  else {
    cgrid.link = { layer: T.L.id, img: T.im.id }; M3.gridKey = null; m3GridSync();
    toast(cgrid.type === "axo" ? "Grid from the 3D model: Ortho has no vanishing points, so its lines run parallel along the model's axes, and follow when the camera moves." : `Perspective grid from the 3D model (${cgrid.type === "p3" ? "3" : cgrid.type === "p2" ? "2" : "1"}-point): lines snap toward the model's vanishing points, and follow when the camera moves.`);
  }
  try { canvasUI(); } catch {} changed(); camUI(); draw();
};
// sliders that change the model live (half-size previews) and make one undo step when let go: turntable, light, section position
function m3Slider(id, outId, apply, fmt, label) {
  let drag = null; const sp = $(id);
  sp.addEventListener("pointerdown", () => { sp.dataset.drag = "1"; m3Lib().catch(() => {}); }); addEventListener("pointerup", () => { delete sp.dataset.drag; }, true); addEventListener("pointercancel", () => { delete sp.dataset.drag; }, true);
  sp.oninput = async () => {
    const T = drag ? drag.T : m3Target(); if (!T) return; if (T.im.model.lock) { m3Locked(); camUI(); return; }
    if (!drag) drag = { T, from: imgCopy(T.L) };
    T.im.model = apply({ ...T.im.model }, +sp.value); $(outId).textContent = fmt(+sp.value);
    try { await m3Lib(); await m3Entry(T.im.model); } catch { return; }
    if (drag && drag.T === T) { T.im.src = m3RenderNow(T.im, 0.5); docVer++; draw(); }
  };
  sp.onchange = async () => {
    if (!drag) return; const { T, from } = drag; drag = null;
    try { await m3Lib(); await m3Entry(T.im.model); } catch { return; }
    T.im.src = m3RenderNow(T.im); T.im.data = null; docVer++; push({ t: "imgs", layer: T.L.id, label: label(+sp.value), from, to: imgCopy(T.L) }); changed(); camUI(); draw();
  };
}
m3Slider("camSpin", "camSpinOut", (m, v) => ({ ...m, spin: v }), (v) => `${v}°`, (v) => `turn model ${v}°`);
m3Slider("camLight", "camLightOut", (m, v) => ({ ...m, light: v }), (v) => `${v}°`, (v) => `light ${v}°`);
m3Slider("camSunAz", "camSunAzOut", (m, v) => ({ ...m, sun: { ...m3SunOf(m), az: v } }), (v) => `${v}°`, (v) => `sun ${v}°`);
m3Slider("camSunEl", "camSunElOut", (m, v) => ({ ...m, sun: { ...m3SunOf(m), el: v } }), (v) => `${v}°`, (v) => `sun height ${v}°`);
m3Slider("camDist", "camDistOut", (m, v) => ({ ...m, sun: { ...m3SunOf(m), dist: v } }), (v) => `${v}×`, (v) => `lamp distance ${v}×`);
m3Slider("camSoft", "camSoftOut", (m, v) => ({ ...m, sun: { ...m3SunOf(m), soft: v } }), (v) => `${v}°`, (v) => `shadow softness ${v}°`);
m3Slider("camCutAt", "camCutAtOut", (m, v) => ({ ...m, cut: m.cut && m.cut.axis ? { ...m.cut, at: v / 100 } : m.cut }), (v) => `${v}%`, (v) => `section at ${v}%`);
