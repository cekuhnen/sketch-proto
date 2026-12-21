// ── Sketch Proto layout: canvas first (see ui.css) ──
// Runs after app.js. It builds the floating bars and moves the existing controls into them; every
// control keeps its id and handlers, so app.js goes on showing, hiding and reading them as before.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, html = "") => { const e = document.createElement(tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (html) e.innerHTML = html; return e; };
  const SV = (p) => `<svg class="uisvg" viewBox="0 0 24 24">${p}</svg>`;
  const I = {
    camera: '<path d="M3.5 8.5h3.2l1.8-2.5h7l1.8 2.5h3.2v10.5h-17z"/><circle cx="12" cy="13.5" r="3.4"/>',
    place: '<rect x="5" y="5" width="14" height="14"/><rect x="3" y="3" width="4" height="4"/><rect x="17" y="3" width="4" height="4"/><rect x="3" y="17" width="4" height="4"/><rect x="17" y="17" width="4" height="4"/>',
    brush: '<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-4 2-4 4s-.8 3-2 4c4.5 0 8.5-1 8.5-5"/>',
    airbrush: '<path d="M3 14h9l3-3h3"/><path d="M7 14v5h3"/><circle cx="20.5" cy="6" r=".9"/><circle cx="17.5" cy="4.5" r=".9"/><circle cx="21" cy="10" r=".9"/><circle cx="18" cy="8" r=".9"/>',
    pxerase: '<rect x="5" y="8" width="14" height="8" rx="2" transform="rotate(-35 12 12)"/><path d="M5 20.5h14"/>',
    smudge: '<path d="M10 13V5a1.5 1.5 0 0 1 3 0v6"/><path d="M13 11a1.5 1.5 0 0 1 3 0v1a1.5 1.5 0 0 1 3 0v3c0 3-2 6-6 6h-1c-3 0-4.5-2.5-5.5-4.5l-1.2-2.3a1.4 1.4 0 0 1 2.4-1.4L10 15"/>',
    dodge: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
    clone: '<path d="M9 4h6v6l2 3H7l2-3z"/><path d="M5 17h14v3H5z"/>',
    blur: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/><path d="M9 15a3 3 0 0 0 3 3" opacity=".5"/>',
    gradient: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M8 4.5v15" opacity=".25"/><path d="M12 4.5v15" opacity=".5"/><path d="M16 4.5v15" opacity=".8"/>',
    area: '<rect x="4" y="5" width="16" height="13" rx="1" stroke-dasharray="2.6 2.2"/><path d="M14 13l6 2.5-2.6.9L16.5 19z" fill="currentColor"/>',
    bucket: '<path d="M5 11l6-6 7 7-6 6z"/><path d="M5 11h13"/><path d="M19.5 15s2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2 2-3.5 2-3.5z"/>',
    select: '<path d="M6 3l13 8-6 1.4L9.6 19z" fill="currentColor"/>',
    points: '<path d="M6 3l13 8-6 1.4L9.6 19z"/>',
    pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
    line: '<path d="M6.5 17.5l11-11"/><circle cx="5" cy="19" r="1.7"/><circle cx="19" cy="5" r="1.7"/>',
    shape: '<rect x="3.5" y="9.5" width="10" height="10" rx="1"/><circle cx="15.5" cy="8.5" r="5"/>',
    erase: '<path d="M7 20h13"/><path d="M4.5 14.5l9-9 6 6-8 8H9z"/><path d="M9 10l6 6"/>',
    trim: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8 8.5L20 18M8 15.5L20 6"/>',
    split: '<path d="M3 15c3-5 5-6 7.5-6"/><path d="M13.5 9c2.5 0 4.5 1 7.5 6"/><path d="M12 4v16" stroke-dasharray="2 2.5"/>',
    deform: '<path d="M3 16c4 0 4-6 9-6s5 6 9 6"/><circle cx="12" cy="9.5" r="4.5" stroke-dasharray="2 2"/>',
    offset: '<path d="M4 18c2-8 6-12 16-12"/><path d="M8.5 20.5c2-6 5-9 11.5-9" stroke-dasharray="3 2"/>',
    fillet: '<path d="M5 20v-8a7 7 0 0 1 7-7h8"/><path d="M5 9V5h4" stroke-dasharray="1.5 2" opacity=".5"/>',
    chamfer: '<path d="M5 20V11l6-6h9"/><path d="M5 9V5h4" stroke-dasharray="1.5 2" opacity=".5"/>',
    move: '<path d="M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5"/>',
    mirror: '<path d="M12 3v18" stroke-dasharray="2 2.2"/><path d="M9 7L3.5 18H9zM15 7l5.5 11H15z"/>',
    scale: '<rect x="3.5" y="11.5" width="9" height="9"/><path d="M12.5 11.5l7-7M15 4.5h4.5V9"/>',
    rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v4.5h-4.5"/>',
    stretch: '<rect x="3" y="7" width="8" height="10"/><path d="M11 7h3M11 17h3"/><path d="M14 12h7M18 9l3 3-3 3"/>',
    join: '<path d="M3 18c3 0 5-2.5 6-6"/><path d="M15 12c1 3.5 3 6 6 6"/><path d="M9 12h6"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
    break: '<path d="M3 16c2-5 4-7 6.5-8"/><path d="M15 8c3 1 5 3 6 8"/><path d="M10.8 4.5l3 3M13.8 4.5l-3 3"/>',
    lengthen: '<path d="M3 12h11"/><path d="M14 12h7" stroke-dasharray="2 2"/><path d="M18 9l3 3-3 3"/><path d="M3 9v6"/>',
    ruler: '<rect x="2.5" y="8" width="19" height="8" rx="1"/><path d="M6 8v3M9 8v2M12 8v3M15 8v2M18 8v3"/>',
    protractor: '<path d="M3 18a9 9 0 0 1 18 0z"/><path d="M12 18l5-6"/><path d="M7 18a5 5 0 0 1 10 0" opacity=".45"/>',
    text: '<path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6"/>',
    dimension: '<path d="M4 7v10M20 7v10M5 12h14"/><path d="M7.5 9.5L5 12l2.5 2.5M16.5 9.5L19 12l-2.5 2.5"/>',
    array: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/>',
    blend: '<path d="M3 18c4 0 5-3 6-6"/><path d="M15 6c2 0 4-.3 6-1"/><path d="M9 12c1-3 3-6 6-6" stroke-dasharray="2 2"/>',
    tween: '<path d="M4 19c3-9 6-13 9-14"/><path d="M8 20c3-8 6-11 9-12" opacity=".55"/><path d="M12 21c3-7 5-9 8-10"/>',
    align: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="7" height="4" rx="1"/>',
    boolean: '<circle cx="9" cy="10" r="6"/><circle cx="15" cy="14" r="6"/><path d="M12 8.6a6 6 0 0 1 0 6.8" stroke-width="3" opacity=".35"/>',
    warp: '<path d="M3 6.5c6-3 12 3 18 0M3 12c6-3 12 3 18 0M3 17.5c6-3 12 3 18 0M7.5 5v14.5M12 6.5v12M16.5 5v14.5"/>',
    pick: '<path d="M14.5 3.5l6 6-2.5 2.5-6-6z"/><path d="M13.5 7.5l-8 8-1 4 4-1 8-8"/>',
    mask: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    fill: '<path d="M5 11l6-6 7 7-6 6z"/><path d="M5 11h13"/><path d="M19.5 15s2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2 2-3.5 2-3.5z"/>',
    fshape: '<path d="M5.5 16.5C3 12 5 6 10.5 5.5S20 7 19.5 12s-4 7.5-8.5 7.5c-2.6 0-4.3-1.2-5.5-3z" fill="currentColor" opacity=".35"/><path d="M5.5 16.5C3 12 5 6 10.5 5.5S20 7 19.5 12s-4 7.5-8.5 7.5c-2.6 0-4.3-1.2-5.5-3z"/>',
    curve: '<path d="M3.5 18C6 8 10 5 13 9s5 7 7.5-3"/><circle cx="3.5" cy="18" r="1.4" fill="currentColor"/><circle cx="20.5" cy="6" r="1.4" fill="currentColor"/>',
    menu: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    undo: '<path d="M9 5L4 10l5 5"/><path d="M4 10h10a5.5 5.5 0 0 1 0 11h-3"/>', redo: '<path d="M15 5l5 5-5 5"/><path d="M20 10H10a5.5 5.5 0 0 0 0 11h3"/>',
    zen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', fullExit: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    more: '<circle cx="6" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18" cy="12" r="1.4" fill="currentColor"/>',
    chev: '<path d="M7 10l5 5 5-5"/>',
    grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17"/>',
    snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M10 4v8a2 2 0 0 0 4 0V4"/><path d="M6 8h4M14 8h4"/>',
    guide: '<ellipse cx="12" cy="12" rx="9" ry="5.5" stroke-dasharray="2.5 2.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    sym: '<path d="M12 3v18" stroke-dasharray="2 2.2"/><path d="M9.5 7C5 8 4 13.5 8.5 17M14.5 7C19 8 20 13.5 15.5 17"/>',
    units: '<rect x="2.5" y="8" width="19" height="8" rx="1"/><path d="M6 8v3M9 8v2M12 8v3M15 8v2M18 8v3"/>',
  };
  // the three tool categories
  const CAT = { fshape: "draw", area: "draw", curve: "draw", place: "draw", brush: "draw", airbrush: "draw", pxerase: "draw", smudge: "draw", blur: "draw", dodge: "draw", clone: "draw", gradient: "draw", bucket: "draw", pen: "draw", line: "draw", shape: "draw", fill: "draw", erase: "draw", pick: "draw", mask: "draw",
    trim: "draft", split: "draft", break: "draft", join: "draft", lengthen: "draft", offset: "draft", fillet: "draft", chamfer: "draft", blend: "draft", boolean: "draft", tween: "edit", align: "edit", dimension: "draft", text: "draft", ruler: "draft", protractor: "draft",
    select: "edit", points: "edit", fair: "edit", camera: "edit", move: "edit", mirror: "edit", scale: "edit", rotate: "edit", stretch: "edit", array: "edit", warp: "edit", deform: "edit" };
  const ORDER = ["pen", "curve", "line", "shape", "fshape", "fill", "area", "place", "brush", "airbrush", "gradient", "erase", "bucket", "pxerase", "smudge", "blur", "dodge", "clone", "mask", "pick",
    "trim", "split", "break", "join", "lengthen", "offset", "fillet", "chamfer", "blend", "boolean", "dimension", "text", "ruler", "protractor",
    "points", "fair", "move", "rotate", "scale", "mirror", "stretch", "array", "align", "tween", "warp", "deform", "camera", "select"];
  // settings that stay in the context bar; everything else a tool shows goes under ⋯
  const PRIMARY = new Set(["bSizeLbl", "bOpacityLbl", "bHardLbl", "bFlowLbl", "bGrainLbl", "airGrainLbl", "gEnds", "gradType", "pxModeGrp", "pxStraight", "placeFlipH", "placeFlipV", "placeRot",
    "widthLbl", "stdSize", "penAlphaLbl", "shapeFromSeg", "fsGrp", "penSmoothLbl", "penCvLbl", "vbrushLbl", "koLbl", "mkTipLbl", "inkNibLbl", "pgHardLbl", "pgSideSeg", "pgSideWLbl", "lineGrp", "shDimGrp", "pgGrp", "selShapeLbl", "copyGrp", "ptGrp", "annGrp",
    "vsizeLbl", "dmodeLbl", "dstrLbl", "maskGrp", "areaGrp", "trimGrp", "brkGrp", "joinGrp", "fairGrp", "camGrp", "lenGrp", "offGrp", "filGrp", "chaGrp", "blendGrp", "tweenGrp", "alignGrp", "boolGrp",
    "dimGrp", "txtGrp", "rulerGrp", "protGrp", "mvGrp", "rtGrp", "scGrp", "mirGrp", "stGrp", "arrGrp", "warpGrp", "gapLbl", "texPickLbl", "fillWcGrp", "gTexLbl"]);
  const GATED = ["brushGrp", "gradGrp", "placeGrp"]; // app.js shows or hides these groups as a whole
  const FOLLOW = { stdSize: "widthLbl" }; // shown only together with another setting
  const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem("fcui." + k); localStorage.setItem("fcui." + k, v); } catch { return null; } };

  // ── build ──
  const body = document.body;
  const TL = el("div", { id: "uiTL", class: "uif" }), TR = el("div", { id: "uiTR", class: "uif" }), CTX = el("div", { id: "uiCtx", class: "uif" });
  const RAIL = el("div", { id: "uiRail", class: "uif" }), STACK = el("div", { id: "uiStack", class: "uif" }), PREC = el("div", { id: "uiPrec", class: "uif" });
  const SCRIM = el("div", { id: "uiScrim", hidden: "" });
  body.append(TL, TR, CTX, RAIL, STACK, PREC, SCRIM);
  const pop = (id, title) => { const p = el("div", { id, class: "uipop", hidden: "" }, title ? `<h4>${title}</h4>` : ""); body.appendChild(p); return p; };
  const mi = (label, onclick, k = "", cls = "") => { const b = el("button", { class: "uimi " + cls }, `${label}${k ? `<span class="k">${k}</span>` : ""}`); b.onclick = onclick; return b; };
  const hr = () => el("div", { class: "uihr" });
  const move = (id, to) => { const e = $(id); if (e) to.appendChild(e); return e; };
  const iconBtn = (id, icon, title) => el("button", { id, class: "uib", title }, SV(I[icon]));

  // top left: menu, document, undo / redo
  const bMenu = iconBtn("uiMenu", "menu", "Menu: open, save, export, import, preferences"); TL.append(bMenu);
  move("docName", TL); TL.append(el("span", { class: "uisep" }));
  for (const id of ["undo", "redo"]) { const b = move(id, TL); b.classList.add("uib"); b.innerHTML = SV(I[id]); }
  const popMenu = pop("uiPopMenu");
  const pDemo = (k, nm) => mi(nm, async () => { closePop(); await libFlush(true); await perspDemo(k); libLoaded(null, nm, null); libFlush(true); }); /* each a drawing of its own, like the quick tour */
  popMenu.append(mi("Drawings…", () => { closePop(); libShow(); }), mi("New drawing", () => { closePop(); libNew(); }), ...(typeof drvWeb === "function" && drvWeb() ? [mi("Google Drive…", () => { closePop(); drvBrowse(); }), mi("Save to Google Drive", () => { closePop(); drvSave(); })] : []), pDemo("room", "Perspective demo: room"), pDemo("product", "Perspective demo: product"), hr());
  for (const [id, k] of [["open", "⌘O"], ["save", "⌘S"], ["export", ""], ["importImg", ""], ["importModel", ""]]) { const b = move(id, popMenu); b.classList.add("uimi"); if (k) b.insertAdjacentHTML("beforeend", `<span class="k">${k}</span>`); }
  $("importImg").firstChild.textContent = "Import image…";
  { /* 3D shapes to sketch over (model3d.js builds them): a small picker, each shape at its real size, sizes editable in the Camera bar */
    const popShapes = pop("uiPopShapes", "3D shapes"), G = el("div", { class: "uiShapes" }); popShapes.appendChild(G);
    const ico = { box: "M6 11l10-5 10 5v11l-10 5-10-5zM6 11l10 5 10-5M16 16v11", cylinder: "M7 9a9 3.5 0 0 0 18 0a9 3.5 0 0 0-18 0v15a9 3.5 0 0 0 18 0V9", cylinderH: "M8 10a3.5 7 0 0 0 0 14a3.5 7 0 0 0 0-14h15a3.5 7 0 0 1 0 14H8", sphere: "M5 16a11 11 0 1 0 22 0a11 11 0 1 0-22 0M5 16a11 4 0 0 0 22 0", cone: "M16 4L7 24a9 3.5 0 0 0 18 0L16 4", bottle: "M13 3h6v6c0 3 5 4 5 9v9a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2v-9c0-5 5-6 5-9z", flask: "M12 3h8v6h-8zM12 9h8l3 3v16a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V12z", cup: "M7 7h18l-3 21H10zM7 7a9 2.5 0 0 0 18 0", bowl: "M4 13h24c0 7-5 12-12 12S4 20 4 13zM4 13a12 3 0 0 0 24 0M12 25h8", chair: "M10 4v24M10 17h13v11M10 17l-2 11M23 17l2 11M10 6h3v9", room: "M4 24l12 5 12-5M4 24V8l12-5v26M16 3l12 5v16M8 16v9M8 16h4v10", study: "M3 21a5 5 0 1 0 10 0a5 5 0 1 0-10 0M15 17l6-3 6 3v7l-6 3-6-3zM15 17l6 3 6-3M21 20v7M2 29h28", dryer: "M6 7h13l8 3v4l-8 3H6a5 5 0 0 1 0-10zM11 17l-3 12h5l2-12", drill: "M5 5h15v3h3l2 2-2 2h-3v3H12l-3 10H5l3-10H5zM4 25h12v4H4z", mower: "M3 20c0-6 6-10 13-10s13 4 13 10zM12 8h8v2h-8zM6 24a4 4 0 1 0 8 0a4 4 0 1 0-8 0M21 24a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0" };
    for (const k of Object.keys(ico)) {
      const nm = (typeof M3_SHAPES !== "undefined" && M3_SHAPES[k] || { name: k }).name;
      const b = el("button", { class: "uiShape", title: `Insert a ${nm.toLowerCase()} at real size (mm) on its own 3D layer; change its sizes in the Camera bar` }, `<svg viewBox="0 0 32 32" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="${ico[k]}"/></svg><span>${nm}</span>`);
      b.onclick = () => { closePop(); if (typeof insertShape === "function") insertShape(k); }; G.appendChild(b);
    }
    popMenu.insertBefore(mi("Insert 3D shape…", () => setTimeout(() => openPop(popShapes, bMenu))), $("importModel").nextSibling);
  }
  popMenu.append(hr());
  for (const [id, k] of [["cbCopy", "⌘C"], ["cbCut", "⌘X"], ["cbPaste", "⌘V"], ["cbDup", "⌘D"]]) { const b = move(id, popMenu); b.classList.add("uimi"); b.insertAdjacentHTML("beforeend", `<span class="k">${k}</span>`); }
  { const b = move("clear", popMenu); b.classList.add("uimi", "warn"); b.textContent = "Clear drawing…"; } /* (with the edit commands; it asks first) */
  popMenu.append(hr());
  const popPaper = pop("uiPopPaper", "Paper"), popTex = pop("uiPopTex", "Textures"); // Paper: from the menu; Textures: from the Fill / Bucket / Gradient bars
  const miPaper = mi("Paper…", () => setTimeout(() => openPop(popPaper, bMenu))), miAb = mi("Add artboard", () => abAddFromMenu()), miPrefs = mi("Preferences…", () => setTimeout(() => openPop(popSet, bMenu)));
  popMenu.append(miPaper, miAb, miPrefs); // artboards: added here, everything else about them on the canvas (tap an artboard's name)
  { const keep = el("div", { hidden: "" }); body.append(keep); for (const id of ["demo", "stress"]) move(id, keep); } /* Demo and +2,000: out of the menu (the app still has them) */

  // top right: view, layers (paper & artboards, export and preferences: in the menu)
  for (const id of ["fitBtn", "zoomBtn", "rotBtn", "modShift", "modAlt"]) move(id, TR);
  // Full screen (Chrome, Edge, Firefox; Safari on Mac and iPad — not on iPhone, which only shows videos full screen):
  // the whole window, without the browser's tabs and address bar. Esc (or the button again) leaves it.
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const fsCan = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const bFull = iconBtn("uiFull", "full", "Full screen"); bFull.hidden = !fsCan;
  async function toggleFull() {
    try {
      if (fsEl()) { await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()); return; }
      const de = document.documentElement; await (de.requestFullscreen ? de.requestFullscreen({ navigationUI: "hide" }) : de.webkitRequestFullscreen());
    } catch (e) { console.warn("full screen:", e); try { toast("This browser won't show Sketch Proto full screen here."); } catch {} }
  }
  const iPadOS = /iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const fullUI = () => {
    const on = !!fsEl(); bFull.innerHTML = SV(I[on ? "fullExit" : "full"]); bFull.title = on ? "Leave full screen (Esc)" : "Full screen"; bFull.classList.toggle("on", on);
    body.classList.toggle("fsOn", on); body.classList.toggle("fsIPad", on && iPadOS); // iPad: Safari's own × sits at the top left, over the menu
    const settle = () => { try { window.scrollTo(0, 0); resize(); } catch {} dispatchEvent(new Event("resize")); }; // iPadOS reports the new size late and can leave the page scrolled up
    settle(); setTimeout(settle, 250); setTimeout(settle, 700);
    if (on && iPadOS && !pref("fsTip")) { pref("fsTip", "1"); try { toast("Safari's full screen keeps its × and leaves when a stroke starts at the edge. For a cleaner full screen, add Sketch Proto to the Home Screen (Share → Add to Home Screen) and open it from there."); } catch {} } /* once */
  };
  bFull.onclick = toggleFull; document.addEventListener("fullscreenchange", fullUI); document.addEventListener("webkitfullscreenchange", fullUI);
  window.fcFullScreen = toggleFull;
  addEventListener("keydown", (e) => { if (fsCan && e.ctrlKey && e.metaKey && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopImmediatePropagation(); toggleFull(); } }, true); /* ⌃⌘F, as macOS apps */
  const bLayers = iconBtn("uiLayers", "layers", "Show / hide the layers");
  const fullSep = el("span", { class: "uisep" }); fullSep.hidden = bFull.hidden;
  TR.append(bLayers, fullSep, bFull); /* (layers next to the view readouts; full screen and hide-controls together at the end) */
  /* Draw freely: hide every control; a faint corner handle or Tab brings them back */
  const bZen = iconBtn("uiZenOn", "zen", "Hide all controls to sketch freely (Tab). A small handle in the top-right corner, or Tab, brings them back."); TR.append(bZen);
  const bZenBack = iconBtn("uiZen", "zen", "Show the controls (Tab)"); bZenBack.hidden = true; body.appendChild(bZenBack);
  function zen(on) {
    on = on === undefined ? !body.classList.contains("zen") : !!on;
    if (on) { try { closePop(); } catch {} try { $("wheelPanel").hidden = true; } catch {} }
    body.classList.toggle("zen", on); bZenBack.hidden = !on;
    if (on) { const t = $("toast"); t.textContent = "Controls hidden — Tab or the corner handle brings them back"; t.classList.add("show"); clearTimeout(zen.t); zen.t = setTimeout(() => t.classList.remove("show"), 2200); }
    try { layout(); } catch {}
  }
  bZen.onclick = () => zen(true); bZenBack.onclick = () => zen(false);
  addEventListener("keydown", (e) => { if (e.key !== "Tab" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return; e.preventDefault(); zen(); });
  body.appendChild($("exportPanel")); // Export: a dialog in the middle of the window, above everything (it used to sit in the Layers column)
  const popSet = pop("uiPopSet", "Preferences");
  for (const id of ["penOnly", "fastNav", "liteBrush", "perfBtn", "dbg"]) { const b = move(id, popSet); b.classList.add("uimi"); }
  $("perfBtn").insertAdjacentText("beforeend", " speed readout"); $("dbg").textContent = "debug overlay & status";
  const bLefty = mi("Left-handed layout", () => { body.classList.toggle("uiLefty"); pref("lefty", body.classList.contains("uiLefty") ? "1" : ""); bLefty.classList.toggle("on", body.classList.contains("uiLefty")); layout(); });
  popSet.append(hr(), bLefty);
  if (pref("lefty")) { body.classList.add("uiLefty"); bLefty.classList.add("on"); }

  // context bar: tool name, colour, main settings, ⋯
  move("optName", CTX);
  const bColor = el("button", { id: "uiColor", title: "Colour" }); CTX.append(bColor); // (the Pens button that sat next to it is gone: pens open by long-pressing the canvas, right-click or `)
  const CB = el("div", { id: "uiCtxBody" }); CTX.append(CB);
  const NONE = el("span", { id: "uiNone" }, "no settings"); CB.append(NONE);
  const bMore = iconBtn("uiMore", "more", "All settings of this tool"); CTX.append(bMore);
  const popMore = pop("uiPopMore"), MB = el("div", { id: "uiMoreBody" }); popMore.append(MB);
  const popColor = pop("uiPopColor", "Colour"); move("swatches", popColor); move("alphaRow", popColor);
  // selection panel: one colour button each for strokes and fills; their swatches (and wheel) in a popover
  body.appendChild($("selBar")); // the selection's quick actions float over the canvas (positioned by app.js)
  const popSelS = pop("uiPopSelStroke", "Stroke colour"); popSelS.appendChild($("selStrokeSw"));
  const popSelF = pop("uiPopSelFill", "Fill colour"); popSelF.appendChild($("selFillSw"));
  // every setting of the old options row, each in a wrapper that follows its group's hidden state
  const wraps = [];
  for (const g of [...$("opts").children]) {
    if (!g.classList.contains("grp") || g.id === "swatches" || g.id === "alphaRow" || g.id === "symGrp") continue;
    for (const item of [...g.children]) {
      if (item.id === "snapLbl" || item.id === "angLbl") continue;
      const w = el("span", { class: "uiw" }); w.dataset.g = g.id; w.appendChild(item); wraps.push(w);
      (PRIMARY.has(item.id) ? CB : MB).appendChild(w);
    }
  }
  const moreHead = el("h4"); popMore.prepend(moreHead);
  { const gy = el("div", { hidden: "" }); body.appendChild(gy); const w = $("shapeGrp").parentNode; gy.appendChild(w); } // the shape select: replaced by the mode buttons below
  { // CV chip: "CV" alone while off; on, "fair" and its slider appear (and the comb next to it)
    const lb = $("penCvLbl"); for (const n of [...lb.childNodes]) if (n.nodeType === 3 && /CV/.test(n.textContent)) { const f = document.createElement("span"); f.className = "uiFairTxt"; f.textContent = "· fair"; n.textContent = " CV "; lb.insertBefore(f, n.nextSibling); break; } }
  { // the drawing tools' bar, in this order: the brush and its tip, width (and standard size, opacity), smooth, then CV · fair and the comb last
    let at = NONE; for (const id of ["vbrushLbl", "mkTipLbl", "inkNibLbl", "pgHardLbl", "widthLbl", "stdSize", "pgSideSeg", "pgSideWLbl", "penAlphaLbl", "penSmoothLbl", "penCvLbl", "combLbl"]) { const w = $(id) && $(id).parentNode; if (w && w.classList.contains("uiw")) { CB.insertBefore(w, at.nextSibling); at = w; } } }
  // ⋯ of the drawing tools in two parts, the same order for every tool: "Brush" — how the stroke looks (kept on it, so the
  // same for Pen, Curve, Line and Shape, and editable later on selected strokes) — then "Pen" — what only the Pen has: how
  // its pressure, speed and tilt shape the stroke, the rubber band, hold to shape
  const SEC_LOOK = ["inkAngLbl", "inkRimLbl", "inkShadeLbl", "inkDilLbl", "inkSheenLbl", "inkFeatherLbl", "inkRoughLbl", "mkNibLbl", "mkModeLbl", "mkPaperLbl", "mkFineLbl", "mkDryLbl", "mkSpeedLbl", "mkSpeedAmtLbl", "mkDryEndLbl", "mkFadeLenLbl", "mkBlendLbl", "mkDirtyLbl", "mkTexLbl", "mkGrainLbl", "mkGrainSzLbl", "pgPaperLbl", "pgWearLbl", "pgSharpen", "airLbl", "airPaintLbl", "airSpkLbl", "airSpitLbl", "psSoftLbl", "psDensLbl", "psGrainLbl", "psStreakLbl", "airStencil", "airSideLbl", "airEdgeLbl", "smToolLbl", "smLiftLbl", "smPickLbl", "lnTaperLbl", "hatchLbl", "htHandLbl", "dashLbl", "dsFitLbl", "dsHandLbl", "wcModeLbl", "wcPaperLbl", "bleedLbl", "wcSepLbl", "wcLiftLbl", "wcChargeLbl", "wcSaltLbl", "wcBloomLbl", "wcDryLbl"];
  const SEC_PEN = ["inkLbl", "inkSpeedLbl", "inkTiltLbl", "mkLbl", "mkEdgeLbl", "mkStreakLbl", "mkFollowLbl", "pgLbl", "pgTiltLbl", "airPModeLbl", "airTiltLbl", "psPressLbl", "smReachLbl", "smTiltLbl", "lnPressLbl", "htPressLbl", "bleedPressLbl", "wcRimLbl", "wcGranLbl", "penOpLbl", "holdShapeLbl"];
  // Stroke ▾: how the stroke is made — smoothing, the rubber band, CV · fair, the comb and the pen's pressure — in one chip
  // that names the recipe in use (or sums the settings up); ⋯ keeps how it looks
  const popStroke = pop("uiPopStroke", "Stroke"), RL = el("div", { id: "uiRecipes" }), SB = el("div", { id: "uiStrokeBody" }); popStroke.append(RL, SB);
  const bStroke = el("button", { id: "uiStroke", title: "How the stroke is made: smoothing, rubber band, CV curve · fair, comb, pressure — and saved recipes of them" }, `<span class="k">stroke</span><span class="v"></span>${SV(I.chev)}`);
  { const w = $("penSmoothLbl").parentNode; CB.insertBefore(bStroke, w); }
  const SECS = [[MB, "Brush", SEC_LOOK], [SB, "Smoothing", ["penSmoothLbl", "steadyLbl"]], [SB, "Curve", ["penCvLbl"]], [SB, "Pen", SEC_PEN]].map(([box, name, ids]) => { const h = el("h5", { class: "uiSec" }, name); box.append(h); const ws = []; for (const id of ids) { const w = $(id) && $(id).parentNode; if (w && w.classList.contains("uiw") && (w.parentNode === MB || w.parentNode === CB)) { box.append(w); ws.push(w); } } return [h, ws, box]; });
  SECS[2][1].push($("combLbl").parentNode); // the comb: under CV · fair with the Pen (PLACE), in the bar for the other curve tools
  { const t = $("penSmoothLbl").firstChild; if (t && t.nodeType === 3) t.textContent = "smoothing "; }
  // recipes: name a stroke set-up and reuse it (smoothing, rubber band, CV, fair, comb; not the brush, colour or width)
  const R_BUILT = [
    { n: "Freehand", d: "light smoothing, sketchy", smooth: 30, steady: 0, cv: false, fair: 2, comb: false },
    { n: "Clean line", d: "full smoothing", smooth: 100, steady: 0, cv: false, fair: 2, comb: false },
    { n: "Lead ruler", d: "rubber band 6: steer long, even curves", smooth: 40, steady: 6, cv: false, fair: 2, comb: false },
    { n: "Class-A CV", d: "fair CV curve (12 px), comb", smooth: 100, steady: 0, cv: true, fair: 12, comb: true },
  ];
  const rMine = () => { try { return JSON.parse(pref("recipes") || "[]"); } catch { return []; } };
  const rNow = () => ({ smooth: +$("penSmooth").value, steady: +$("steady").value, cv: $("penCV").checked, fair: +$("penFair").value, comb: $("comb").checked });
  const rSame = (a, b) => a.smooth === b.smooth && a.steady === b.steady && a.cv === b.cv && a.comb === b.comb && (!a.cv || a.fair === b.fair);
  const rDesc = (r) => [r.steady ? `rubber band ${r.steady}` : r.smooth ? `smoothing ${r.smooth}%` : "raw", r.cv ? `CV ${r.fair} px` : "", r.comb ? "comb" : ""].filter(Boolean).join(" · ");
  const rFind = () => { const c = rNow(); return [...rMine(), ...R_BUILT].find((r) => rSame(r, c)); };
  function rApply(r) {
    try {
      prefs.penSmooth = r.smooth; penSmoothUI(); setSteady(r.steady);
      prefs.penCV = r.cv; $("penCV").checked = r.cv; prefs.penFair = r.fair; $("penFair").value = r.fair; $("penFairOut").textContent = r.fair + " px";
      $("comb").checked = r.comb; $("comb").onchange({ target: $("comb") }); // saves the prefs, keeps the selection panel's comb in step, redraws
      combUI();
    } catch (e) { console.warn(e); }
    sync();
  }
  function rList() {
    const cur = rFind(), mine = rMine();
    RL.innerHTML = "";
    const row = (r, i) => { const b = el("button", { class: "uimi uiRecipe" + (cur === r ? " on" : ""), title: rDesc(r) }); b.append(el("span", { class: "rn" }), el("span", { class: "rd" })); b.firstChild.textContent = r.n; b.lastChild.textContent = r.d || rDesc(r); b.onclick = () => { rApply(r); closePop(); };
      if (i != null) { const x = el("span", { class: "rx", title: `Delete the recipe “${r.n}”`, role: "button" }, "×"); x.onclick = (e) => { e.stopPropagation(); const m = rMine(); m.splice(i, 1); pref("recipes", JSON.stringify(m)); rList(); sync(); }; b.append(x); }
      RL.append(b); };
    RL.append(el("h5", { class: "uiSec" }, "Recipes"));
    for (const r of R_BUILT) row(r);
    mine.forEach((r, i) => row(r, i));
    const save = el("div", { class: "uiRecipeSave" });
    const inp = el("input", { type: "text", placeholder: "name this set-up", maxlength: "32", "aria-label": "Recipe name" }), ok = el("button", {}, "Save");
    const doSave = () => { const n = inp.value.trim(); if (!n) { inp.focus(); return; } const m = rMine().filter((r) => r.n !== n); m.push({ n, ...rNow() }); pref("recipes", JSON.stringify(m)); inp.value = ""; rList(); sync(); };
    ok.onclick = doSave; inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); doSave(); } e.stopPropagation(); };
    save.hidden = !!cur; save.append(inp, ok); RL.append(save);
  }
  bStroke.onclick = () => { rList(); openPop(popStroke, bStroke); };
  // mode buttons for Line (Line · Polyline), Curve (Spline · CV curve) and Shape (closed shapes, Arc)
  const MODES = { mask: [["mask", "Freehand", "tool"], ["mask:cv", "CV curve", "tool"], ["mask:spline", "Spline", "tool"]], line: [["line", "Line", "tool"], ["polyline", "Polyline", "tool"]], curve: [["spline", "Spline"], ["cv", "CV curve"]], shape: [["rect", "Rect"], ["ellipse", "Ellipse"], ["circle", "Circle"], ["arc", "Arc"], ["polygon", "Polygon"]],
    warp: [["warp", "Lattice", "tool"], ["persp", "Perspective", "tool"], ["shear", "Shear", "tool"]] };
  const modeOf = (u) => u === "mask" ? (tool === "shape" ? "mask:" + shapeMode : "mask") : u === "warp" ? (tool === "select" ? (perspMode === "shear" ? "shear" : "persp") : "warp") : tool === "shape" ? shapeMode : u;
  // settings whose place depends on the tool: Select shows its own in the bar; Free-form's Perspective / Shear (Select inside) hides them
  const GY = el("div", { hidden: "" }); body.appendChild(GY);
  const onPaint = () => { try { return tool === "select" && !maskEdit && cur() && cur().kind === "paint"; } catch { return false; } }; // Select on a paint layer: images, not strokes
  const PLACE = { selScopeLbl: (u) => onPaint() ? GY : u === "select" ? CB : u === "warp" ? GY : MB, scaleWLbl: (u) => onPaint() ? GY : u === "select" ? CB : u === "warp" ? GY : MB, combLbl: (u) => u === "pen" ? SB : CB, imgMerge: () => CB, copyGrp: (u) => onPaint() || u === "warp" ? GY : CB, selShapeLbl: () => onPaint() ? GY : CB };
  const HINT = el("span", { id: "uiHint", class: "hint", hidden: "" }); CB.appendChild(HINT);
  const SEG = el("span", { id: "uiModes", class: "seg" }); CB.insertBefore(SEG, CB.firstChild);
  { const w = $("shapeFromSeg") && $("shapeFromSeg").parentNode; if (w && w.classList.contains("uiw")) SEG.after(w); const d = $("shDimGrp") && $("shDimGrp").parentNode; if (d && d.classList.contains("uiw")) (w && w.classList.contains("uiw") ? w : SEG).after(d); } // the shape's sizes: right after its buttons // corner → corner / from the centre: next to the shape buttons
  SEG.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.t) setTool(b.dataset.t); else { const s = $("shapeMode"); s.value = b.dataset.m; s.dispatchEvent(new Event("change", { bubbles: true })); } sync(); };
  let segFor = "";

  // tool rail
  RAIL.innerHTML = `<div id="uiCats"><button data-c="draw">Draw</button><button data-c="draft">Draft</button><button data-c="edit">Edit</button></div>`;
  const tools = $("tools"); RAIL.appendChild(tools); tools.className = "";
  const btns = [...tools.children];
  btns.sort((a, b) => ORDER.indexOf(a.dataset.tool) - ORDER.indexOf(b.dataset.tool)).forEach((b) => tools.appendChild(b)); // app.js finds them by data-tool, not by position
  for (const b of btns) { const t = b.dataset.tool; b.dataset.cat = CAT[t] || "draw"; b.insertAdjacentHTML("beforeend", SV(I[t] || I.pen)); if (t === "pick") b.firstChild.textContent = "Eyedropper"; if (t === "points") b.firstChild.textContent = "Edit points"; if (t === "place") b.firstChild.textContent = "Transform"; if (t === "warp") { b.firstChild.textContent = "Free-form"; b.title = "Free-form: Lattice (bend with a grid of handles), Perspective (drag a corner of the selection box), Shear (slide an edge of the box)"; } }
  const EMPTY = el("div", { id: "uiEmpty", hidden: "" }, "These tools work on vector layers"); RAIL.appendChild(EMPTY);
  const PIN = el("div", { id: "uiPinned" }), bSel = el("button", { id: "uiSelect", title: "Select (V)" }, `${SV(I.select)}Select`); PIN.append(bSel); RAIL.insertBefore(PIN, RAIL.firstChild); // Select first, at the top of the rail: the tool you come back to most
  bSel.onclick = () => { const s = btns.find((b) => b.dataset.tool === "select"); if (s && !s.hidden) s.click(); };
  let cat = "draw", catHold = null, prevTool = null; const last = { draw: "pen", draft: "fillet", edit: "move" };
  try { const v = JSON.parse(pref("last") || "null"); if (v) Object.assign(last, v); } catch {}
  $("uiCats").onclick = (e) => {
    const c = e.target.closest("button"); if (!c) return; cat = c.dataset.c;
    const vis = btns.filter((b) => b.dataset.cat === cat && !b.hidden && b.dataset.tool !== "select");
    const b = vis.find((x) => x.dataset.tool === last[cat]) || vis[0];
    if (b) b.click(); else { catHold = cat; sync(); } // nothing to pick here (Draft on a paint layer): show the category and say why
  };

  // pen presets: the panel next to the rail is gone (it didn't work well); the presets stay in the app (keys 1–9),
  // their row is kept out of sight so app.js can still build and update it
  move("pensRow", STACK); STACK.hidden = true;

  // precision bar
  const popGrid = pop("uiPopGrid", "Grid"), popSnap = pop("uiPopSnap", "Snap"), popGuide = pop("uiPopGuide", "Guide"), popSym = pop("uiPopSym", "Symmetry"), popUnits = pop("uiPopUnits", "Units & drawing scale");
  for (const c of [...$("cvGridBox").children]) if (c.tagName !== "SUMMARY") popGrid.appendChild(c);
  for (const c of [...$("cvUnitsBox").children]) if (c.tagName !== "SUMMARY") popUnits.appendChild(c);
  popUnits.appendChild(el("div", { class: "muted", style: "max-width:260px;padding:6px 8px 2px;font-size:12px;line-height:1.4" }, "Lengths and dimensions read in these units, times the scale; the grid is a real length too, in its own unit (Grid options). Line and brush widths are sizes on paper: they show in mm (px for pixels) and don't change with the scale."));
  $("cvGridBox").hidden = $("cvUnitsBox").hidden = true;
  { const r1 = el("div", { class: "uirow" }), r2 = el("div", { class: "uirow" }), r3 = el("div", { class: "uirow" }); const l1 = el("label"), l2 = el("label"), l3 = el("label", { title: "Line, Shape and the other snapping tools also snap to imported 3D models: their visible corners, the middles of their straight edges, and onto their edges and outline. Off: models are only a picture to draw over." });
    l1.append($("snap"), " snap to ends, corners, centres and crossings"); l3.append($("snapM3"), " also to 3D models' corners and edges"); l2.append("angle step ", $("angStep"), "°  (Line, Shape, Move, Rotate…)"); r1.append(l1); r3.append(l3); r2.append(l2); popSnap.append(r1, r3, r2); }
  move("guideBar", popGuide); move("symGrp", popSym); $("symGrp").classList.add("uirow");
  popSym.append(el("div", { class: "uirow muted" }, "For Pen, Line, Shape and the pixel brushes: mirror draws both sides, radial repeats every stroke round the centre."));
  for (const c of [...$("cvPaperBox").children]) if (c.tagName !== "SUMMARY") popPaper.appendChild(c); // the paper's colour and structure
  $("canvasPanel").hidden = true; body.appendChild($("canvasPanel"));
  move("texPanel", popTex);
  $("texPick").onclick = (e) => { e.stopPropagation(); texPickerFor("fill"); openPop(popTex, $("texPick")); };
  $("gTexPick").onclick = (e) => { e.stopPropagation(); texPickerFor("grad"); openPop(popTex, $("gTexPick")); }; // the same picker, for the Gradient tool // the texture picker opens under its button in the Fill / Bucket bar
  const pcs = {};
  const pc = (k, icon, name, tog, opt) => {
    const d = el("div", { class: "uipc" }); d.innerHTML = `<button title="${name}: on / off">${SV(I[icon])}<span>${name}</span></button><button title="${name} options"><span class="v"></span>${SV(I.chev)}</button>`;
    d.firstChild.onclick = tog; d.lastChild.onclick = () => openPop(opt, d, "up"); PREC.appendChild(d); pcs[k] = d; return d;
  };
  const GRID_KEEP = ["square", "iso", "p1", "p2", "p3"]; /* (not "model": it needs a 3D model in the drawing) */
  let lastGrid = GRID_KEEP.includes(pref("grid")) ? pref("grid") : "square", lastSym = "mirror";
  $("cvGrid").addEventListener("change", (e) => { const v = e.target.value; if (v !== "off") lastGrid = v; if (GRID_KEEP.includes(v)) pref("grid", v); }); // the Grid button turns on the last type used, also after a reload
  const fire = (e) => e.dispatchEvent(new Event("change", { bubbles: true }));
  pc("grid", "grid", "Grid", () => { const s = $("cvGrid"); if (s.value !== "off") { lastGrid = s.value; s.value = "off"; } else s.value = lastGrid; fire(s); sync(); }, popGrid);
  pc("snap", "snap", "Snap", () => { $("snap").click(); sync(); }, popSnap);
  pc("guide", "guide", "Guide", () => { if (!$("guideOff").disabled) { $("guideOff").click(); sync(); } else openPop(popGuide, pcs.guide, "up"); }, popGuide);
  pc("sym", "sym", "Symmetry", () => { const s = $("symMode"); if (s.value !== "off") { lastSym = s.value; s.value = "off"; } else s.value = lastSym; fire(s); sync(); }, popSym);
  PREC.append(el("span", { class: "uisep" }));
  pc("units", "units", "Units", () => openPop(popUnits, pcs.units, "up"), popUnits);

  // the active layer's settings (opacity, blend, order, group, fill regions, mask) behind ⋯ in the Layers header
  const popLayer = pop("uiPopLayer", "Layer");
  for (const c of [...$("layers").querySelector(".lbody").children]) if (c.id !== "layerList" && c.id !== "lmulti") popLayer.appendChild(c); // (the several-layers bar stays above the list)
  const bLay = el("button", { id: "uiLayMore", title: "Layer settings: opacity, blend, order, group, fill regions, mask" }, "⋯"); $("lhead").querySelector("span").appendChild(bLay);
  bLay.onclick = (e) => { e.stopPropagation(); openPop(popLayer, bLay); };
  $("maskEditBtn").addEventListener("click", () => setTimeout(() => { if (open === popLayer) closePop(); }, 0)); // editing the mask: its controls move under the layer list, the popover goes
  $("placeIn").addEventListener("click", () => setTimeout(() => { if (open === popMore) closePop(); }, 0)); // Place inside: the next tap goes to the canvas, not to closing the popover
  // layers on / off
  if (pref("nolayers")) $("side").classList.add("nolayers");
  bLayers.onclick = () => { const s = $("side"); s.classList.toggle("nolayers"); pref("nolayers", s.classList.contains("nolayers") ? "1" : ""); sync(); };

  // ── popovers ──
  let open = null, openAnchor = null;
  function openPop(p, anchor, dir = "down") {
    const again = open === p; closePop(); if (again) return;
    open = p; openAnchor = anchor; anchor.classList && anchor.classList.add("open"); p.hidden = false; SCRIM.hidden = false;
    const r = anchor.getBoundingClientRect(), W = innerWidth, H = innerHeight, pw = p.offsetWidth, ph = p.offsetHeight;
    let x = r.left + r.width / 2 - pw / 2, y = dir === "up" ? r.top - ph - 8 : r.bottom + 8;
    p.style.left = Math.max(8, Math.min(W - pw - 8, x)) + "px"; p.style.top = Math.max(8, Math.min(H - ph - 8, y)) + "px";
  }
  function closePop() { if (open) open.hidden = true; SCRIM.hidden = true; if (openAnchor && openAnchor.classList) openAnchor.classList.remove("open"); open = openAnchor = null; }
  SCRIM.addEventListener("pointerdown", (e) => { e.preventDefault(); closePop(); });
  bMenu.onclick = () => openPop(popMenu, bMenu);
  bMore.onclick = () => openPop(popMore, bMore); bColor.onclick = () => openPop(popColor, bColor);
  $("docName").addEventListener("click", () => { try { libShow(); } catch { openPop(popMenu, bMenu); } }); /* the file name opens Drawings */
  $("docName").title = "Your drawings";
  addEventListener("keydown", (e) => { if (e.key === "Escape" && open) closePop(); }, true);
  // menu items and the colour wheel close their popover (the wheel opens its own panel)
  for (const p of [popMenu, popSet]) p.addEventListener("click", (e) => { if (e.target.closest("button") && !e.target.closest("#uiPopSet")) closePop(); });
  popColor.addEventListener("click", (e) => { if (e.target.closest("button")) setTimeout(closePop, 0); });
  for (const [p, b] of [[popSelS, $("selStrokeCol")], [popSelF, $("selFillCol")]]) { b.onclick = (e) => { e.stopPropagation(); openPop(p, b); }; p.addEventListener("click", (e) => { if (e.target.closest("button")) setTimeout(closePop, 0); }, true); } // (capture: the wheel button stops its click)
  popGuide.addEventListener("click", (e) => { if (e.target.closest("button[data-g], #guideOff")) setTimeout(() => { closePop(); sync(); }, 0); });

  // ── keep everything in step with app.js ──
  const shown = (e) => !e.hidden && (e.matches("label,button,select,input,output,canvas,span.muted,span.hint,span.gends") || [...e.children].some(shown));
  const gateOK = (w) => (!GATED.includes(w.dataset.g) || !$(w.dataset.g).hidden) && !(FOLLOW[w.firstChild.id] && $(FOLLOW[w.firstChild.id]).hidden);
  function sync() {
    syncQueued = false;
    const mEd = (() => { try { return !!maskEdit; } catch { return false; } })(); // editing a mask: its own palette
    for (const w of wraps) { const h = !gateOK(w); if (w.hidden !== h) w.hidden = h; }
    const on = btns.find((b) => b.classList.contains("on")), t = on ? on.dataset.tool : "pen";
    if (t !== prevTool) { prevTool = t; catHold = null; }
    if (catHold) cat = catHold;
    else if (t !== "select" && CAT[t]) { cat = CAT[t]; if (!mEd && last[cat] !== t) { last[cat] = t; pref("last", JSON.stringify(last)); } }
    document.documentElement.style.setProperty("--cat", `var(--${t === "select" ? "edit" : CAT[t] || "draw"})`);
    RAIL.dataset.cat = cat;
    RAIL.classList.toggle("mask", mEd); { const mb = btns.find((b) => b.dataset.tool === "mask"), w = mEd ? "Draw" : "Mask"; const wb = btns.find((b) => b.dataset.tool === "warp"), ww = mEd ? "Lattice" : "Free-form"; if (wb && wb.firstChild.textContent !== ww) wb.firstChild.textContent = ww; // (on a mask: the Lattice only)
      if (mb && mb.firstChild.textContent !== w) { mb.firstChild.textContent = w; mb.title = mEd ? "Draw into the mask: Freehand (the mask brush), CV curve or Spline (in the bar). Hide / Reveal, size, soft and opacity in the bar. M" : "Mask brush: paints straight into the active layer's mask (adds a mask if the layer has none). Alt: the other mode, X: switch hide/reveal, [ ]: size"; } } // editing a mask: its own palette (Mask brush first; no Edit category — Select's box and bar move, scale, turn and flip)
    for (const c of $("uiCats").children) { const has = (c.dataset.c === "edit" && !mEd) || btns.some((b) => b.dataset.cat === c.dataset.c && !b.hidden && b.dataset.tool !== "select"); if (c.hidden === has) c.hidden = !has; } // no Draft on a paint layer
    if ($("uiCats").querySelector(`[data-c="${cat}"]`)?.hidden) { const f = [...$("uiCats").children].find((c) => !c.hidden); cat = f ? f.dataset.c : "draw"; catHold = null; RAIL.dataset.cat = cat; } // (a 3D layer: only Edit)
    for (const c of $("uiCats").children) c.classList.toggle("on", c.dataset.c === cat);
    EMPTY.hidden = btns.some((b) => b.dataset.cat === cat && !b.hidden && b.dataset.tool !== "select");
    const sb = btns.find((b) => b.dataset.tool === "select"); bSel.classList.toggle("on", t === "select"); bSel.hidden = !sb || sb.hidden;
    // mode buttons
    { const u = (() => { try { return uiTool(); } catch { return t; } })(), L = (u === "mask" && !mEd) || (u === "warp" && mEd) ? null : MODES[u], mode = modeOf(u), sk = u + (mEd ? "*" : "");
      for (const w of wraps) { const f = PLACE[w.firstChild.id]; if (f) { const to = f(u); if (to === SB) { const a = $("penCvLbl").parentNode; if (w.previousSibling !== a) a.after(w); } else if (w.parentNode !== to) to.appendChild(w); } }
      const hint = onPaint() ? ((() => { try { return pxTarget() && pxTarget().im && pxTarget().im.model ? "3D model: drag to move · corners scale · round handle rotates · to bend or mirror it: the layer's ⋯ menu → Convert 3D model to image" : ""; } catch { return ""; } })()) : u === "warp" && tool === "select" ? (perspMode === "shear" ? "select strokes, then slide an edge of the box (⇧ 15°)" : "select strokes, then drag a corner of the box") : ""; HINT.textContent = hint; HINT.hidden = !hint; if (HINT.parentNode === CB && CB.lastChild !== HINT) CB.appendChild(HINT);
      if (segFor !== sk) { segFor = sk; SEG.innerHTML = L ? L.map(([m, n, k]) => `<button ${k ? `data-t="${m}"` : `data-m="${m}"`}>${n}</button>`).join("") : ""; }
      SEG.hidden = !L; for (const b of SEG.children) b.classList.toggle("on", (b.dataset.m || b.dataset.t) === mode); }
    // context bar and ⋯
    const anyMain = wraps.some((w) => w.parentNode === CB && !w.hidden && shown(w.firstChild));
    const anyMore = wraps.some((w) => w.parentNode === MB && !w.hidden && shown(w.firstChild));
    for (const [h, ws, box] of SECS) { const any = ws.some((w) => w.parentNode === box && !w.hidden && shown(w.firstChild)); if (h.hidden === any) h.hidden = !any; }
    { const any = wraps.some((w) => w.parentNode === SB && !w.hidden && shown(w.firstChild)); if (bStroke.hidden === any) bStroke.hidden = !any; if (!any && open === popStroke) closePop();
      if (any) { const r = $("penCvLbl").hidden ? null : rFind(), c = rNow(), t = r ? r.n : [c.steady ? `band ${c.steady}` : c.smooth ? `smooth ${c.smooth}%` : "raw", c.cv && !$("penCvLbl").hidden ? `CV ${c.fair}` : ""].filter(Boolean).join(" · "); const v = bStroke.querySelector(".v"); if (v.textContent !== t) v.textContent = t; bStroke.classList.toggle("named", !!r); }
      if (open === popStroke) { const r = rFind(); for (const b of RL.querySelectorAll(".uiRecipe")) b.classList.toggle("on", !!r && b.firstChild.textContent === r.n); const sv = RL.querySelector(".uiRecipeSave"); if (sv) sv.hidden = !!r; } }
    bColor.hidden = $("swatches").hidden;

    if (!bColor.hidden) { let c = null; try { c = slotGet(curSlot()); const a = slotAlpha(curSlot()); if (c && a != null) c = checkerBg(withA(c, a)); } catch {} bColor.style.background = c || ($("swatches").querySelector(".sw.on") || {}).dataset?.c || "#1d1d1f"; }
    NONE.hidden = anyMain || !bColor.hidden; bMore.hidden = !anyMore;
    { const sec = tool === "camera"; if (bMore.classList.contains("uiSec") !== sec) { bMore.classList.toggle("uiSec", sec); bMore.innerHTML = sec ? "Section" : SV(I.more); bMore.title = sec ? "Section: cut the model with a plane, its fill and where it cuts" : "All settings of this tool"; } } /* the Camera's ⋯ holds only the section */
    moreHead.textContent = tool === "camera" ? "Section" : `${$("optName").textContent} settings`;
    if (open === popMore && !anyMore) closePop();
    // presets only for the tools that draw vector strokes
    STACK.hidden = true;
    // precision bar
    const gv = $("cvGrid").value; pcs.grid.classList.toggle("on", gv !== "off"); pcs.grid.querySelector(".v").textContent = gv === "off" ? "off" : gv === "model" ? "3D" : $("cvGrid").selectedOptions[0].textContent.replace("-point perspective", "-pt");
    pcs.snap.classList.toggle("on", $("snap").checked); pcs.snap.querySelector(".v").textContent = $("snap").checked ? `∠ ${$("angStep").value}°` : "off";
    const g = $("guideBar").querySelector("button[data-g].on"); pcs.guide.classList.toggle("on", !!g); pcs.guide.querySelector(".v").textContent = g ? g.textContent.trim() : "off";
    const sm = $("symMode").value; pcs.sym.classList.toggle("on", sm !== "off"); pcs.sym.classList.toggle("na", $("symGrp").hidden); pcs.sym.querySelector(".v").textContent = sm;
    pcs.units.classList.add("on"); { const u = $("cvUnit").value, k = +$("cvScale").value || 1; pcs.units.querySelector(".v").textContent = u === "px" ? "px" : `${u} · 1:${k}`; } // "mm · 1:50"; widths stay on paper (see the note in the popover)
    bLayers.classList.toggle("on", !$("side").classList.contains("nolayers"));
    body.classList.toggle("uiNoDebug", !$("dbg").classList.contains("on"));
    layout();
    if (moSync) moSync.takeRecords(); // what this pass changed itself is not a reason for another pass (re-setting hidden to the same value counts as a change: it looped ~170×/s, re-placing the bar under a dragged slider)
  }
  let syncQueued = false;
  const queue = () => { if (!syncQueued) { syncQueued = true; setTimeout(sync, 0); } };
  var moSync = new MutationObserver((ms) => { if (ms.some((m) => m.target !== CTX)) queue(); }); moSync.observe(body, { subtree: true, attributes: true, attributeFilter: ["hidden", "class"] }); // (not the context bar's own "wrap": layout() sets it, and reacting to that looped forever, moving the bar under a dragged slider)
  for (const ev of ["change", "input", "click", "keyup"]) document.addEventListener(ev, (e) => { if (ev === "input" && e.target && e.target.type === "range") return; queue(); }, true); // (a slider being dragged: on release, its "change"; laying the bar out mid-drag made Chrome's range input jump to its end)
  addEventListener("resize", () => { closePop(); queue(); });

  // the context bar sits between the top pills when it fits, otherwise in a row below them
  let lastKey = "";
  function layout() {
    if (document.querySelector("input[type=range]:active")) return; // not while a slider is held (re-measuring the bar breaks its drag)
    const L = TL.getBoundingClientRect(), R = TR.getBoundingClientRect();
    const wasWrap = CTX.classList.contains("wrap"), w0 = CTX.style.width; let wrap = false;
    CTX.classList.remove("wrap"); CTX.style.maxWidth = "none"; CTX.style.width = "max-content"; const need = CTX.offsetWidth; CTX.style.width = "";
    const gap = 12, room = R.left - L.right - 2 * gap;
    let key;
    if (need <= room) { const x = Math.max(L.right + gap, Math.min(innerWidth / 2 - need / 2, R.left - gap - need)); CTX.style.left = x + "px"; CTX.style.top = L.top + "px"; CTX.style.maxWidth = room + "px"; key = "top"; }
    else {
      const narrow = matchMedia("(max-width: 760px)").matches; // phones: Layers is a sheet at the bottom, not a column on the right
      const lefty = body.classList.contains("uiLefty"), sideR = narrow || $("side").classList.contains("nolayers") ? 0 : $("side").getBoundingClientRect().width + 12;
      const stackW = STACK.hidden || getComputedStyle(STACK).display === "none" ? 90 : 168;
      const x0 = lefty ? 12 + sideR : stackW, x1 = innerWidth - (lefty ? stackW : 12 + sideR);
      const top = Math.max(L.bottom, R.bottom) + 8; // under the top bars (on a phone the right one sits in a second row)
      const w = Math.min(need, x1 - x0); CTX.style.left = Math.max(x0, (x0 + x1) / 2 - w / 2) + "px"; CTX.style.top = top + "px"; CTX.style.maxWidth = (x1 - x0) + "px"; key = "low";
      if (need > x1 - x0) { wrap = true; CTX.style.width = (x1 - x0) + "px"; } // still too long: more rows instead of scrolling sideways
    }
    if (wrap) CTX.classList.add("wrap"); else if (wasWrap && w0) CTX.style.width = ""; // (measured without it: same outcome, same class)
    CTX.style.transform = "none"; lastKey = key;
  }
  // ── Welcome (first run) and keyboard shortcuts (?) ── one dialog, two pages; both also in the menu
  const HELP = el("div", { id: "uiHelp", hidden: "", role: "dialog", "aria-modal": "true" }), HC = el("div", { class: "uiHelpCard" }); HELP.append(HC); body.append(HELP);
  const KEYS = [
    ["General", [["⌘Z / ⇧⌘Z", "Undo / redo (iPad: two-finger tap undoes)"], ["⌘S / ⇧⌘S", "Save / save as a file"], ["⌘O", "Open a file"], ["⌘E", "Export"], ["⌘A", "Select all on the layer"], ["⌘C ⌘X ⌘V ⌘D", "Copy, cut, paste, duplicate"], ["Delete", "Delete the selection"], ["Esc", "Cancel, deselect"], ["Space + drag", "Pan (or two fingers; pinch to zoom)"], ["`", "Quick wheel (or right-click)"], ["⇧1", "Fit the drawing"], ["⌃⌘F", "Full screen (Esc leaves it)"], ["1 – 9", "Pen presets"], ["?", "This list (Help in the menu: the guide)"]]],
    ["Vector layer tools", [["V", "Select"], ["P", "Pen"], ["L", "Line"], ["R", "Shape"], ["F", "Fill"], ["G", "Gradient"], ["E", "Erase"], ["I", "Eyedropper"], ["T", "Trim (⇧: extend)"], ["K", "Split"], ["X", "Break"], ["Z", "Join"], ["B", "Bridge"], ["O", "Offset"], ["J", "Fillet"], ["H", "Chamfer"], ["A", "Edit points"], ["D", "Deform"], ["W", "Free-form"], ["U", "Move"], ["C", "Rotate"], ["S", "Scale"], ["Y", "Stretch"], ["Q", "Mirror"], ["N", "Array"], ["M", "Mask"]]],
    ["Paint layer tools", [["V", "Select"], ["L", "Area"], ["B", "Brush"], ["A", "Airbrush"], ["G", "Gradient"], ["F", "Bucket"], ["E", "Eraser"], ["S", "Smudge"], ["U", "Blur"], ["M", "Mask"], ["I", "Eyedropper"], ["[ ]", "Brush size"]]],
    ["While drawing", [["⇧", "Snap angles, perfect circles and squares, whole units"], ["0 – 9", "Type a length or size right after drawing (Line, Shape)"], ["Enter", "Finish a polyline"], ["Backspace", "Remove a polyline's last point"]]],
  ];
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  function helpShow(page) {
    if (page === "keys") HC.innerHTML = `<div class="uiHelpHead"><h3>Keyboard shortcuts</h3><a class="uiHelpLink" href="${assetURL("guide.html")}" target="_blank" rel="noopener">User guide ↗</a><button class="uib uiHelpX" title="Close (Esc)">×</button></div><div class="uiHelpKeys">${KEYS.map(([h, rows]) => `<section><h5>${esc(h)}</h5>${rows.map(([k, d]) => `<div class="kr"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join("")}</section>`).join("")}</div>`;
    else HC.innerHTML = `<div class="uiHelpHead"><h3>Sketch Proto</h3><button class="uib uiHelpX" title="Close (Esc)">×</button></div>
      <p class="lead">Sketch, draft and refine vector drawings, with pressure, real pen sizes and precise curves.</p>
      <div class="uiHelpCats"><div><b style="color:var(--draw)">Draw</b><span>Pen, Curve, Line, Shape, Fill</span></div><div><b style="color:var(--draft)">Draft</b><span>Trim, Fillet, Offset, Length, Blend…</span></div><div><b style="color:var(--edit)">Edit</b><span>Move, Scale, Edit points, Deform…</span></div></div>
      <ul><li>Pick a tool on the left. Its settings are in the bar at the top; <b>⋯</b> has the rest.</li><li><b>⌘Z</b> undoes (on iPad: tap with two fingers). Two fingers pan and pinch to zoom.</li><li><b>Drawings</b> (tap the file name at the top left) holds all your drawings; each saves itself as you work. Browsers can clear their storage, so use <b>Save (⌘S)</b> or <b>Back up all</b> now and then.</li><li>Your drawings stay on this device: Sketch Proto has no account and needs no connection (its fonts are built in). It sends a drawing only where you save it: a file, or your own Google Drive (Menu → Google Drive) to work on it on another device.</li></ul>
      <div class="uiHelpBtns"><label class="uiHelpStart"><input type="checkbox" class="uiHelpStartCb"${pref("welcomeStart") ? " checked" : ""}> Show at start</label><button class="uiHelpGuideBtn">User guide</button><button class="uiHelpKeysBtn">Keyboard shortcuts</button><button class="uiHelpGo primary">Start drawing</button></div>
      <p class="uiHelpFoot">© 2026 Claas Kuhnen. Sketch Proto is open source under the <a href="${assetURL("LICENSE.txt")}" target="_blank" rel="noopener">MIT licence</a>. It includes three.js and opentype.js (both MIT).</p>`;
    HELP.hidden = false; HELP.dataset.page = page;
    const x = HC.querySelector(".uiHelpX"); if (x) x.onclick = helpClose;
    const g = HC.querySelector(".uiHelpGo"); if (g) { g.onclick = helpClose; setTimeout(() => { try { g.focus(); } catch {} }); }
    const kb = HC.querySelector(".uiHelpKeysBtn"); if (kb) kb.onclick = () => helpShow("keys");
    const sc = HC.querySelector(".uiHelpStartCb"); if (sc) sc.onchange = () => { pref("welcomeStart", sc.checked ? "1" : ""); try { const m = [...popSet.querySelectorAll(".uimi")].find((x) => /welcome card/.test(x.textContent)); if (m) m.classList.toggle("on", sc.checked); } catch {} };
    const gb = HC.querySelector(".uiHelpGuideBtn"); if (gb) gb.onclick = () => { helpClose(); openGuide(); };
  }
  function openGuide() { window.open(assetURL("guide.html"), "_blank", "noopener"); } /* its own tab: the drawing stays open here */
  function helpClose() { HELP.hidden = true; pref("welcomed", "1"); }
  HELP.addEventListener("pointerdown", (e) => { if (e.target === HELP) helpClose(); });
  addEventListener("keydown", (e) => {
    if (!HELP.hidden && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); helpClose(); return; }
    if (e.key === "?" && !e.metaKey && !e.ctrlKey && !(e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable))) { e.preventDefault(); e.stopImmediatePropagation(); if (!HELP.hidden && HELP.dataset.page === "keys") helpClose(); else helpShow("keys"); }
  }, true);
  { const miHelp = mi("Help", () => { try { closePop(); } catch {} helpShow("welcome"); }, "?"); miPrefs.after(miHelp); } /* one entry: the card has the user guide and the shortcuts */
  { const b = mi("Show the welcome card at start", () => { pref("welcomeStart", pref("welcomeStart") ? "" : "1"); b.classList.toggle("on", !!pref("welcomeStart")); }); b.classList.toggle("on", !!pref("welcomeStart")); popSet.append(b); }
  { // Preferences, compact: plain names with a ✓ when on; the speed readout and debug overlay folded under "Developer"
    const lbl = (id, t) => { const b = $(id); if (!b) return; for (const n of [...b.childNodes]) if (n.nodeType === 3) n.remove(); b.prepend(document.createTextNode(t)); };
    lbl("penOnly", "Pencil only (fingers pan)"); lbl("fastNav", "Smooth pan & zoom"); lbl("liteBrush", "Lighter brushes"); lbl("perfBtn", "Speed readout"); lbl("dbg", "Debug overlay");
    const welc = [...popSet.querySelectorAll(".uimi")].find((x) => /welcome card/.test(x.textContent)); if (welc) welc.textContent = "Welcome card at start";
    const hrs = [...popSet.querySelectorAll(".uihr")]; for (const h of hrs) h.remove();
    const dev = el("div", { class: "uiDev", hidden: "" }), bDev = mi("Developer", () => { dev.hidden = !dev.hidden; bDev.classList.toggle("open", !dev.hidden); });
    bDev.classList.add("uiDevBtn");
    const devBtns = [["perfBtn"], ["dbg"], ["demo", "Open the quick tour"], ["stress", "Open 2,000 random strokes"]].map(([id, t]) => { const b = $(id); if (b && t) { b.classList.add("uimi"); b.textContent = t; } return b; }).filter(Boolean); /* (looked up before they move: off the page, $ can't find them) */
    dev.append(...devBtns);
    const order = ["penOnly", "fastNav", "liteBrush"].map((id) => $(id)); const lefty = [...popSet.querySelectorAll(".uimi")].find((x) => /Left-handed/.test(x.textContent));
    if (lefty) lefty.textContent = "Left-handed layout";
    popSet.append(...order, lefty, welc); if (DEV_HOST) popSet.append(hr(), bDev, dev); else popSet.append(dev); /* dev: off the page, still there for app.js */
    popSet.classList.add("uiPrefs");
  }
  window.fcHelp = helpShow;
  if (!pref("welcomed") || pref("welcomeStart")) setTimeout(() => helpShow("welcome"), 300);

  // ── The installable app (PWA) ── offline copy (service worker, on https or this computer), an install entry in the
  // menu (Chrome / Edge: their install prompt; iPad / iPhone Safari: how to add it to the Home Screen), .fillsketch files
  // opened from the desktop (an installed app on Chrome / Edge), and a few things a Home Screen app doesn't need.
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone) body.classList.add("pwa");
  if (standalone && iPadOS) bFull.hidden = fullSep.hidden = true; /* an iPad Home Screen app already fills the screen: Safari's full screen inside it only adds its × (an installed desktop app keeps it: it hides the window's title bar) */
  if ("serviceWorker" in navigator && window.isSecureContext && location.protocol !== "file:") addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch((e) => console.warn("offline copy:", e)); });
  const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let installEv = null; const miInstall = mi("Install Sketch Proto…", async () => {
    closePop();
    if (installEv) { installEv.prompt(); try { const r = await installEv.userChoice; if (r && r.outcome === "accepted") miInstall.hidden = true; } catch {} installEv = null; return; }
    if (iOS) { try { toast("In Safari: tap Share (the square with the arrow), then Add to Home Screen. The Home Screen app keeps its own drawings: bring them over with Drawings → Back up all here, then Restore backup… in the app."); } catch {} }
  });
  miInstall.hidden = standalone || !iOS; miPrefs.before(miInstall);
  // the single-file copy for working offline from disk (Mac / PC, Chrome or Edge): offered by the published site (web/release.py puts it next to the app)
  const miOffline = mi("Download for offline use…", async () => {
    closePop();
    try { const r = await fetch("fillcore-offline.html", { method: "HEAD", cache: "no-store" }); if (!r.ok) throw new Error(); } catch { try { toast("The offline file comes with the published app (web/release.py builds it)."); } catch {} return; }
    const a = document.createElement("a"); a.href = "fillcore-offline.html"; a.download = "Sketch Proto.html"; document.body.append(a); a.click(); a.remove();
    try { toast("Sketch Proto.html: open it in Chrome or Edge from any folder, USB stick or network share. It works without internet; its drawings stay in that browser."); } catch {}
  });
  miOffline.hidden = iOS || standalone || location.protocol === "file:"; miPrefs.before(miOffline);
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEv = e; if (!standalone) miInstall.hidden = false; });
  addEventListener("appinstalled", () => { miInstall.hidden = true; installEv = null; try { toast("Sketch Proto is installed: open it from your apps. It keeps its own drawings (Drawings → Back up all / Restore backup… moves them)."); } catch {} });
  if ("launchQueue" in window) window.launchQueue.setConsumer(async (p) => { // a .fillsketch double-clicked or opened with Sketch Proto (installed, Chrome / Edge)
    for (const h of (p && p.files) || []) { try { const f = await h.getFile(); await openText(await f.text(), f.name.replace(/\.(fillsketch|json)$/i, ""), h); } catch (e) { console.warn("open file:", e); } }
  });
  if (standalone && iOS) { const b = $("uiFull"); if (b) b.hidden = true; } /* a Home Screen app on iPad already fills the screen */

  sync();
})();
