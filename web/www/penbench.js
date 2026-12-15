// Speed benchmark for the stroke in progress (loaded only with ?penbench in the address, see index.html; ?bench is app.js's own redraw and pan speed test).
// It replays the same synthetic pen stroke with several brushes and test switches on the drawing that is open, at the
// zoom it is shown at, and lists what a frame and a pen lift cost — to find out on the device itself (an iPad) what
// makes a brush slow there. Every stroke is undone again; tool, brush, settings and the redo list are put back.
//   paced   – one pen event per screen refresh, the app drawing as it does by itself: frames per second, and the
//             script time of a redraw (painting the browser does afterwards is not in the script time)
//   flushed – each redraw is followed by reading one pixel back, which makes the browser finish painting: the whole
//             cost of a frame, script and painting (the reading itself costs a little too: compare the rows)
//   lift    – from the pen lifting to the finished picture (flushed)
// The switches it flips (LO_OFF, WIN_OFF, AP_OFF, BENCH.notex) are app.js's own test switches.
(() => {
  const N = 90, PID = 9907, PRESS = 0.7;
  const VARIANTS = [
    ["Fine liner 2 px", { brush: "line", px: 2 }],
    ["Fine liner 2 px · panels off", { brush: "line", px: 2, noPanels: true }],
    ["Airbrush 150 px", { brush: "airbrush", px: 150 }],
    ["Airbrush 150 px · grain 0 %", { brush: "airbrush", px: 150, grain: 0 }],
    ["Airbrush 150 px · no textured pieces", { brush: "airbrush", px: 150, notex: true }],
    ["Airbrush 150 px · half resolution", { brush: "airbrush", px: 150, half: true }],
    ["Airbrush 150 px · panels off", { brush: "airbrush", px: 150, noPanels: true }],
    ["Airbrush 150 px · lo=0 (soft layers full size)", { brush: "airbrush", px: 150, lo0: true }],
    ["Airbrush 150 px · win=0 (whole stroke built)", { brush: "airbrush", px: 150, win0: true }],
    ["Airbrush 150 px · ap=0 (no kept stretches)", { brush: "airbrush", px: 150, ap0: true }],
    ["Airbrush 40 px", { brush: "airbrush", px: 40 }],
    ["Marker 40 px", { brush: "marker", px: 40 }],
    ["Marker 40 px · lighter brushes", { brush: "marker", px: 40, lite: true }],
    ["Marker 40 px · no textured pieces", { brush: "marker", px: 40, notex: true }],
    ["Marker 40 px · half resolution", { brush: "marker", px: 40, half: true }],
    ["Pencil 6 px", { brush: "pencil", px: 6 }],
  ];
  const PANELS = ["status", "ptSyncSel", "selPanel", "chipsUI", "selBarUI", "dimTagsUI", "shapeBarDims"]; // what drawNow updates after every redraw
  const raf = () => new Promise((r) => requestAnimationFrame(r)), pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (A, f) => { if (!A.length) return 0; const B = [...A].sort((a, b) => a - b); return B[Math.min(B.length - 1, Math.floor(B.length * f))]; };
  const f1 = (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0));
  const ev = (t, x, y) => new PointerEvent(t, { pointerId: PID, pointerType: "pen", clientX: x, clientY: y, pressure: t === "pointerup" ? 0 : PRESS, buttons: t === "pointerup" ? 0 : 1, button: 0, bubbles: true, cancelable: true, isPrimary: true });
  const at = (u) => { const r = cv.getBoundingClientRect(); return [r.left + r.width * (0.5 + 0.3 * Math.sin(2 * Math.PI * 1.5 * u)), r.top + r.height * (0.5 + 0.25 * Math.sin(2 * Math.PI * 2 * u + 0.6))]; }; // a loop that crosses itself, in the middle of the canvas

  // ── one variant's switches: on, and off again ──
  function apply(o) {
    const back = [], keep = (get, set, v) => { const old = get(); set(v); back.push(() => set(old)); };
    setTool("pen"); setVBrush(o.brush); width = o.px / view.s;
    if (o.grain != null) keep(() => prefs.airGrainAmt, (v) => { if (v === undefined) delete prefs.airGrainAmt; else prefs.airGrainAmt = v; }, o.grain);
    if (o.notex) keep(() => BENCH.notex, (v) => { BENCH.notex = v; }, true);
    if (o.lo0) keep(() => LO_OFF, (v) => { LO_OFF = v; }, true);
    if (o.win0) keep(() => WIN_OFF, (v) => { WIN_OFF = v; }, true);
    if (o.ap0) keep(() => AP_OFF, (v) => { AP_OFF = v; }, true);
    if (o.lite) keep(() => prefs.liteBrush, (v) => { if (v === undefined) delete prefs.liteBrush; else prefs.liteBrush = v; docVer++; snap = null; snapDirty = true; }, true);
    if (o.noPanels) for (const k of PANELS) if (typeof window[k] === "function") { const fn = window[k]; window[k] = () => {}; back.push(() => { window[k] = fn; }); }
    if (o.half) { const d = Object.getOwnPropertyDescriptor(window, "devicePixelRatio"), r = window.devicePixelRatio || 1;
      try { Object.defineProperty(window, "devicePixelRatio", { value: r / 2, configurable: true, writable: true }); resize(); } catch {}
      back.push(() => { try { if (d) Object.defineProperty(window, "devicePixelRatio", d); else delete window.devicePixelRatio; } catch {} resize(); }); }
    snapDirty = true; drawFlush(); drawNow();
    return () => { for (const f of back.reverse()) f(); snapDirty = true; drawFlush(); drawNow(); };
  }
  // the picture a variant starts from: after a change of resolution the kept stroke pictures are made again ~0.3 s
  // later (app.js: strokeRasterZoomT), so wait for that and draw it all once more before measuring
  async function settle() { await pause(420); snapDirty = true; drawFlush(); drawNow(); await pause(60); }
  let whyNot = "";
  function penDown() { // → false: the press did not start a Pen stroke (whyNot says what the app made of it)
    if (pointers.size || panning) { pointers.clear(); panning = null; } // a press or a pan left over (a pointer whose release never arrived): it would turn the pen's press into a two-finger pan
    spaceDown = false; const [x, y] = at(0); cv.dispatchEvent(ev("pointerdown", x, y));
    if (live && live.kind === "pen") return true;
    whyNot = `no stroke started (${live ? "the press began: " + live.kind : panning ? "the press panned the canvas" : "the press was ignored"})`;
    cv.dispatchEvent(ev("pointerup", x, y)); pointers.delete(PID); if (!pointers.size) panning = null; if (live) live = null; return false; }
  function unstroke(n0) { let guard = 20; while (undo.length > n0 && guard--) doUndo(); drawFlush(); }
  function endStroke(n0) { const [x, y] = at(1); cv.dispatchEvent(ev("pointerup", x, y)); drawFlush(); unstroke(n0); }

  // ── paced: as the app draws by itself ──
  async function paced(o) {
    const off = apply(o), n0 = undo.length, iv = [], js = [], own = drawNow; let res = null;
    window.drawNow = function () { const t = performance.now(); own(); js.push(performance.now() - t); };
    try {
      await settle(); await raf(); await raf();
      if (!penDown()) return { err: whyNot };
      let last = performance.now(); js.length = 0;
      for (let i = 1; i <= N; i++) { await raf(); const now = performance.now(); iv.push(now - last); last = now; const [x, y] = at(i / N); cv.dispatchEvent(ev("pointermove", x, y)); }
      await raf();
      res = { fps: 1000 * iv.length / iv.reduce((a, b) => a + b, 0), frame: q(iv, 0.5), frame90: q(iv, 0.9), js: q(js, 0.5), js90: q(js, 0.9), px: `${cv.width}×${cv.height}` };
    } finally { window.drawNow = own; if (live) endStroke(n0); else unstroke(n0); off(); }
    return res;
  }
  // ── flushed: script and painting together ──
  async function flushed(o) {
    const off = apply(o), n0 = undo.length, js = [], all = []; let res = null;
    try {
      await settle(); ctx.getImageData(1, 1, 1, 1);
      if (!penDown()) return { err: whyNot };
      for (let i = 1; i <= N; i++) {
        const w = performance.now(); while (performance.now() - w < 8); // the pen's pace: about 120 events a second
        const [x, y] = at(i / N); cv.dispatchEvent(ev("pointermove", x, y));
        const t0 = performance.now(); drawFlush(); const t1 = performance.now(); ctx.getImageData(1, 1, 1, 1); const t2 = performance.now(); js.push(t1 - t0); all.push(t2 - t0);
      }
      const [x, y] = at(1), t0 = performance.now(); cv.dispatchEvent(ev("pointerup", x, y)); drawFlush(); const t1 = performance.now(); ctx.getImageData(1, 1, 1, 1); const t2 = performance.now();
      res = { js: q(js, 0.5), all: q(all, 0.5), all90: q(all, 0.9), liftJs: t1 - t0, lift: t2 - t0 };
    } finally { if (live) endStroke(n0); else unstroke(n0); off(); }
    return res;
  }

  // ── where the time goes: the app's own functions timed (script only; a function's time includes the ones it calls) ──
  const TIMED = ["drawNow", "drawLayersCached", "liveAcc", "airAcc", "liveStroke0", "liveDirty", "catmullDense", "pressureProfile", "speedProfile", "newBrush", "brushParts", "brushFrame", "partsOf", "drawBrushStrokeNow", "loPaint", "drawStrokeRaster", "drawWetGroup", "markerWetGroups",
    "renderLayers", "paintLayer", "paintFills", "drawBackdrop", "drawAppended", "snapAppended", "snapCopy", "navCapture", "drawDims", "drawTexts", "paperTexDraw", "drawFootprint",
    "status", "ptSyncSel", "selPanel", "chipsUI", "selBarUI", "dimTagsUI", "shapeBarDims", "viewUI", "feed", "euroStep", "stabStep",
    "smoothPenSamples", "penSnapEnds", "edit", "refresh", "push", "layersPanel", "setDirty", "libTouched", "pgWore"];
  const BREAK = [["Fine liner 2 px", { brush: "line", px: 2 }], ["Airbrush 150 px", { brush: "airbrush", px: 150 }], ["Marker 40 px", { brush: "marker", px: 40 }], ["Pencil 6 px", { brush: "pencil", px: 6 }]];
  async function breakdown(o) {
    const off = apply(o), n0 = undo.length, T = {}, own = {}; let res = null;
    for (const k of TIMED) if (typeof window[k] === "function") { const fn = own[k] = window[k], t = T[k] = { ms: 0, n: 0 }; window[k] = function (...a) { const t0 = performance.now(); try { return fn.apply(this, a); } finally { t.ms += performance.now() - t0; t.n++; } }; }
    const take = () => { const r = {}; for (const k in T) { if (T[k].n) r[k] = { ms: T[k].ms, n: T[k].n }; T[k].ms = 0; T[k].n = 0; } return r; };
    try {
      await settle();
      if (!penDown()) return { err: whyNot };
      take(); let evMs = 0, drawMs = 0;
      for (let i = 1; i <= N; i++) {
        const w = performance.now(); while (performance.now() - w < 8);
        const [x, y] = at(i / N), t0 = performance.now(); cv.dispatchEvent(ev("pointermove", x, y)); const t1 = performance.now(); drawFlush(); const t2 = performance.now(); evMs += t1 - t0; drawMs += t2 - t1;
      }
      const frame = take(), [x, y] = at(1);
      const t0 = performance.now(); cv.dispatchEvent(ev("pointerup", x, y)); const t1 = performance.now(); const commit = take(); drawFlush(); const t2 = performance.now(); const redraw = take(); ctx.getImageData(1, 1, 1, 1); const t3 = performance.now();
      res = { evMs: evMs / N, drawMs: drawMs / N, frame, commitMs: t1 - t0, commit, redrawMs: t2 - t1, redraw, paintMs: t3 - t2 };
    } finally { for (const k in own) window[k] = own[k]; if (live) endStroke(n0); else unstroke(n0); off(); }
    return res;
  }
  function breakText(name, b) {
    if (!b || b.err) return [`${name}: ${b ? b.err : "not measured"}`];
    const list = (R, div, min) => Object.entries(R).map(([k, v]) => [k, v.ms / div, v.n / div]).filter((e) => e[1] >= min).sort((a, c) => c[1] - a[1]).slice(0, 14).map(([k, ms, n]) => `${k} ${f1(ms)}${n !== 1 ? ` (×${Number.isInteger(n) ? n : n.toFixed(1)})` : ""}`).join(" · ") || "(nothing above the clock's step)";
    return [`${name}`,
      `  a frame: the pen event ${f1(b.evMs)} + the redraw ${f1(b.drawMs)} ms — ${list(b.frame, N, 0.15)}`,
      `  pen lift, adding the stroke ${f1(b.commitMs)} ms — ${list(b.commit, 1, 1)}`,
      `  pen lift, the redraw ${f1(b.redrawMs)} ms (then ${f1(b.paintMs)} ms for the browser to finish painting) — ${list(b.redraw, 1, 1)}`];
  }

  // ── the run ──
  /* Is the browser compiling script, or interpreting it? One loop in JavaScript, the same in WebAssembly.
     Compiled: about 1–3 ms each on an M-series chip. Interpreted (no just-in-time compiler): about 60–100 and 13–20 ms. */
  function engineCheck() {
    const js = (n) => { let s = 0; const a = new Float64Array(64); for (let i = 0; i < n; i++) { a[i & 63] = Math.sqrt(i) + a[(i + 7) & 63] * 0.5; s += a[i & 63]; } return s; };
    let wm = null;
    try { wm = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0, 1,6,1,96,1,127,1,124, 3,2,1,0, 7,5,1,1,102,0,0, 10,34,1,32, 2,1,127,1,124, 3,64, 32,2, 32,1, 184, 159, 160, 33,2, 32,1, 65,1, 106, 34,1, 32,0, 73, 13,0, 11, 32,2, 11]))).exports.f; } catch (e) {}
    const best = (f, n) => { let b = 1e9; for (let k = 0; k < 4; k++) { const t = performance.now(); f(n); b = Math.min(b, performance.now() - t); } return b; };
    const j = best(js, 2e6), w = wm ? best(wm, 2e6) : NaN;
    const verdict = j > 25 || w > 8 ? "INTERPRETED: the just-in-time compiler is off here (Lockdown Mode, or this browser's web view)" : "compiled (normal)";
    return `script engine check: JavaScript loop ${j.toFixed(1)} ms, WebAssembly loop ${wm ? w.toFixed(1) : "?"} ms — ${verdict}; compiled is about 1–3 ms each, interpreted about 60–100 and 13–20 ms`;
  }
  async function run(say) {
    const L = cur();
    if (!L || L.kind !== "vector" || maskEdit) return "Pick a vector layer first (not a paint layer, and not while editing a mask), then run it again.";
    const was = { tool, vbrush, width, redo: redo.slice(), prefs: JSON.stringify(prefs), perf: perf.on };
    const P = [], F = [], B = []; perf.on = false;
    try {
      for (let i = 0; i < VARIANTS.length; i++) { say(`paced ${i + 1} / ${VARIANTS.length}: ${VARIANTS[i][0]}`); await pause(30); P.push(await paced(VARIANTS[i][1])); }
      for (let i = 0; i < BREAK.length; i++) { say(`breakdown ${i + 1} / ${BREAK.length}: ${BREAK[i][0]}`); await pause(30); B.push(await breakdown(BREAK[i][1])); }
      for (let i = 0; i < VARIANTS.length; i++) { say(`flushed ${i + 1} / ${VARIANTS.length}: ${VARIANTS[i][0]}`); await pause(30); F.push(await flushed(VARIANTS[i][1])); }
    } finally {
      for (const k of Object.keys(prefs)) delete prefs[k]; Object.assign(prefs, JSON.parse(was.prefs)); // every setting as it was (the pencil's wear too)
      try { pgWearUI(); } catch {} try { $("penOnly").classList.toggle("on", !!prefs.penOnly); } catch {} /* (the first pen event switches Stylus-only on: its button as the setting was) */
      setVBrush(was.vbrush); setTool(was.tool); width = was.width; try { $("width").value = width; $("widthOut").textContent = width; } catch {}
      redo.length = 0; redo.push(...was.redo); perf.on = was.perf; savePrefs();
      docVer++; snap = null; snapDirty = true; draw();
    }
    const strokes = layers.reduce((a, l) => a + (l.kind === "vector" ? sceneOf(l.id).strokes.length : 0), 0);
    const pad = (s, n) => (s + " ".repeat(n)).slice(0, n), rp = (s, n) => (" ".repeat(n) + s).slice(-n);
    const out = [
      "Sketch Proto speed benchmark",
      navigator.userAgent,
      engineCheck(),
      `canvas ${cv.width}×${cv.height} px at ${window.devicePixelRatio || 1}× · zoom ${Math.round(view.s * 100)} % · ${layers.length} layers, ${strokes} strokes (active layer: ${sceneOf(L.id).strokes.length})`,
      `${N} pen events a stroke, pressure ${PRESS}; widths in screen px; times in ms (middle value, and the 90 % value)`,
      "",
      pad("", 46) + "| paced: fps  frame  (90%)  script | flushed: frame (90%)  script | lift  script",
    ];
    VARIANTS.forEach(([name], i) => { const p = P[i] || {}, f = F[i] || {};
      const a = p.err ? pad(p.err, 34) : `${rp(f1(p.fps), 10)}  ${rp(f1(p.frame), 5)}  ${rp(f1(p.frame90), 5)}  ${rp(f1(p.js), 6)}`;
      const b = f.err ? "" : `${rp(f1(f.all), 14)} ${rp(f1(f.all90), 5)}  ${rp(f1(f.js), 6)} | ${rp(f1(f.lift), 4)}  ${rp(f1(f.liftJs), 6)}`;
      out.push(`${pad(name, 46)}| ${a} | ${b}${p.px && p.px !== `${cv.width}×${cv.height}` ? `   (${p.px})` : ""}`); });
    out.push("", "Where the script time goes (ms; a function's time includes the functions it calls; ×: calls a frame)");
    BREAK.forEach(([name], i) => out.push(...breakText(name, B[i])));
    return out.join("\n");
  }

  // ── a button to start it, and the result to copy ──
  const css = "position:fixed;z-index:99999;font:13px/1.4 ui-sans-serif,system-ui,sans-serif;";
  const btn = document.createElement("button"); btn.textContent = "Run speed benchmark";
  btn.style.cssText = css + "left:50%;top:64px;transform:translateX(-50%);padding:10px 16px;border-radius:10px;border:0;background:#2f6fde;color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.25);";
  const box = document.createElement("div"); box.hidden = true;
  box.style.cssText = css + "left:50%;top:64px;transform:translateX(-50%);width:min(94vw,900px);max-height:80vh;padding:12px;border-radius:12px;background:#fff;color:#1d1d1f;box-shadow:0 4px 24px rgba(0,0,0,.3);display:flex;flex-direction:column;gap:8px;";
  const msg = document.createElement("div"), ta = document.createElement("textarea"), row = document.createElement("div"), copy = document.createElement("button"), again = document.createElement("button"), close = document.createElement("button");
  ta.readOnly = true; ta.wrap = "off"; ta.style.cssText = "width:100%;height:46vh;font:11px/1.35 ui-monospace,Menlo,monospace;white-space:pre;border:1px solid #d2d2d7;border-radius:8px;padding:8px;box-sizing:border-box;";
  row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;"; copy.textContent = "Copy"; again.textContent = "Run again"; close.textContent = "Close";
  for (const b of [copy, again, close]) b.style.cssText = "padding:8px 14px;border-radius:8px;border:1px solid #d2d2d7;background:#f5f5f7;color:#1d1d1f;font:inherit;";
  row.append(copy, again, close); box.append(msg, ta, row); document.body.append(btn, box);
  let busy = false;
  async function go() {
    if (busy) return; busy = true; btn.hidden = true; box.hidden = false; box.style.display = "flex"; ta.hidden = row.hidden = true; msg.textContent = "Starting…";
    let text; try { text = await run((s) => { msg.textContent = "Measuring — leave the screen alone · " + s; }); } catch (e) { text = "The benchmark stopped: " + (e && e.stack || e); }
    msg.textContent = "Done. Copy the result and send it back."; ta.value = text; ta.hidden = row.hidden = false; row.style.display = "flex"; busy = false; window.__benchResult = text;
  }
  btn.onclick = go; again.onclick = go;
  close.onclick = () => { box.hidden = true; box.style.display = "none"; btn.hidden = false; };
  copy.onclick = async () => { try { await navigator.clipboard.writeText(ta.value); copy.textContent = "Copied"; } catch { ta.focus(); ta.select(); copy.textContent = "Selected — copy it"; } setTimeout(() => { copy.textContent = "Copy"; }, 1500); };
  box.style.display = "none";
})();
