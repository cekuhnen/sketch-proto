// Google Drive: save drawings to the user's Google Drive and open them there on another device (Mac, iPad, …).
// No server: the browser signs in with Google (OAuth, a token that lasts about an hour) and talks to the Drive API itself.
// The scope is drive.file: the app sees only the files it made (in a folder "Sketch Proto"), nothing else in the Drive.
// A drawing saved to Drive keeps the link in its library entry (meta.drive = { id, version, mod }): ⌘S saves it to Drive
// again, and before writing, the file's version on Drive is compared with the one it was opened / saved at, so a save
// from another device is never overwritten without asking. dirty (set by app.js's library): drawn on here since then.
// Sign-in: a popup (Mac, iPad Safari) or, in the installed app (home screen) and when popups are blocked, the whole page
// goes to Google and comes back (drive-auth.html), and what was asked for (save, open, the list) carries on after the reload.
"use strict";
const DRIVE_CLIENT_ID = ""; // the OAuth client ID (Google Cloud console → APIs & Services → Credentials); "" = set it in the app (Drawings → Google Drive)
const DRV = { list: null, listErr: "", loading: false, folder: null, open: false, cur: null, curId: null, wait: null };
const DRV_TOK = "fillcore.drive.token", DRV_STATE = "fillcore.drive.state", DRV_AFTER = "fillcore.drive.after", DRV_RET = "fillcore.drive.return", DRV_CLIENT = "fillcore.drive.client";
const DRV_SCOPE = "https://www.googleapis.com/auth/drive.file", DRV_API = "https://www.googleapis.com", DRV_FOLDER = "Sketch Proto";
const drvLS = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} } };
const drvClientId = () => drvLS.get(DRV_CLIENT) || DRIVE_CLIENT_ID;
const drvWeb = () => /^https?:$/.test(location.protocol); // (the single file opened from disk can't sign in to Google)
const drvAvailable = () => drvWeb() && !!drvClientId();
const drvStandalone = () => !!navigator.standalone || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
const drvAuthPage = () => location.origin + location.pathname.replace(/[^/]*$/, "") + "drive-auth.html";
const drvEsc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const drvBase = (name) => (name || "drawing").replace(/\.(fillsketch|json)$/i, "");

// ── sign-in ──
function drvToken() { try { const o = JSON.parse(drvLS.get(DRV_TOK) || "null"); if (o && o.t && o.exp > Date.now() + 60e3) return o.t; } catch {} return null; }
function drvSignedIn() { return !!drvToken(); }
// → a token. Call it first in a click handler (before any await), or Safari blocks the popup. after: what to carry on with
// if the page has to go to Google and come back ({ act: "save", id } | { act: "open", fileId } | { act: "browse" }).
function drvNeedToken(after) {
  const t = drvToken(); if (t) return Promise.resolve(t);
  if (!drvAvailable()) return Promise.reject(new Error("Google Drive isn't set up"));
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36); drvLS.set(DRV_STATE, state);
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: drvClientId(), redirect_uri: drvAuthPage(), response_type: "token", scope: DRV_SCOPE, include_granted_scopes: "true", state });
  const viaPage = async () => { // the whole page goes to Google and comes back: save the drawing first, remember what to do after
    drvLS.set(DRV_AFTER, JSON.stringify(after || { act: "browse" })); drvLS.set(DRV_RET, location.href.split("#")[0]);
    try { clearTimeout(autosaveT); while (ADB.busy) await new Promise((r) => setTimeout(r, 100)); await autosave(); await libFlush(true); } catch (e) { console.warn("before signing in:", e); }
    location.assign(url); return new Promise(() => {});
  };
  if (drvStandalone()) return viaPage();
  drvLS.set(DRV_RET, null);
  const w = window.open(url, "fcDriveAuth", "width=480,height=640");
  if (!w) return viaPage();
  if (DRV.wait) DRV.wait.reject(new Error("signed in again"));
  toast("Sign in to Google in the window that opened.");
  return new Promise((res, rej) => { // drive-auth.html puts the token in localStorage (the popup can't reach this page directly: Google cuts the link)
    const t0 = Date.now(), done = () => { clearInterval(iv); removeEventListener("storage", st); DRV.wait = null; };
    const check = () => { const t = drvToken(); if (t) { done(); res(t); return; } const err = drvLS.get("fillcore.drive.error"); if (err) { drvLS.set("fillcore.drive.error", null); done(); rej(new Error(err)); } else if (Date.now() - t0 > 300e3) { done(); rej(new Error("sign-in timed out")); } };
    const st = (e) => { if (e.key === DRV_TOK || e.key === "fillcore.drive.error") check(); }, iv = setInterval(check, 500);
    addEventListener("storage", st); DRV.wait = { reject: (e) => { done(); rej(e); } };
  });
}
function drvSignOut() {
  const t = drvToken(); drvLS.set(DRV_TOK, null); DRV.list = null; DRV.folder = null;
  if (t) fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(t), { method: "POST" }).catch(() => {});
  toast("Signed out of Google Drive."); libRender();
}

// ── the Drive API ──
class DrvAuthError extends Error {}
async function drvFetch(path, opt = {}) {
  const t = drvToken(); if (!t) throw new DrvAuthError("not signed in");
  const r = await fetch(path.startsWith("http") ? path : DRV_API + path, { ...opt, headers: { ...(opt.headers || {}), Authorization: "Bearer " + t } });
  if (r.status === 401) { drvLS.set(DRV_TOK, null); throw new DrvAuthError("the Google sign-in ran out"); }
  if (!r.ok) { let m = ""; try { const j = await r.json(); m = (j.error && j.error.message) || ""; } catch {} const e = new Error(m || `Google Drive answered ${r.status}`); e.status = r.status; throw e; }
  return r;
}
const DRV_FIELDS = "id,name,version,modifiedTime,size,thumbnailLink,trashed,appProperties";
async function drvFolder() { // the "Sketch Proto" folder (made by this app: the only one it can see)
  if (DRV.folder) return DRV.folder;
  const q = `name='${DRV_FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const j = await (await drvFetch("/drive/v3/files?" + new URLSearchParams({ q, fields: "files(id)", pageSize: "1" }))).json();
  if (j.files && j.files[0]) return (DRV.folder = j.files[0].id);
  const r = await drvFetch("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: DRV_FOLDER, mimeType: "application/vnd.google-apps.folder" }) });
  return (DRV.folder = (await r.json()).id);
}
async function drvListFiles() { // every drawing this app put on Drive (wherever it was moved to in Drive), newest first
  const out = []; let page = "";
  do {
    const p = new URLSearchParams({ q: "trashed=false and mimeType!='application/vnd.google-apps.folder'", fields: `nextPageToken,files(${DRV_FIELDS})`, orderBy: "modifiedTime desc", pageSize: "200" }); if (page) p.set("pageToken", page);
    const j = await (await drvFetch("/drive/v3/files?" + p)).json();
    out.push(...(j.files || []).filter((f) => /\.(fillsketch|json)$/i.test(f.name))); page = j.nextPageToken || "";
  } while (page);
  return out;
}
const drvMeta = async (id) => (await drvFetch(`/drive/v3/files/${id}?fields=${DRV_FIELDS}`)).json();
const drvDownload = async (id) => (await drvFetch(`/drive/v3/files/${id}?alt=media`)).text();
const drvB64url = async (blob) => { const u8 = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
// Writes a drawing: a new file (id null) or a new version of one. Up to 4 MB in one request, bigger drawings (with photos)
// in a resumable upload (Drive takes at most 5 MB in one request).
async function drvUpload(id, meta, body) {
  const fields = "fields=" + DRV_FIELDS, mime = "application/json";
  if (body.size <= 4e6) {
    const b = "fc" + Math.random().toString(36).slice(2), form = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`, body, `\r\n--${b}--`]);
    return (await drvFetch(`/upload/drive/v3/files${id ? "/" + id : ""}?uploadType=multipart&${fields}`, { method: id ? "PATCH" : "POST", headers: { "Content-Type": `multipart/related; boundary=${b}` }, body: form })).json();
  }
  const s = await drvFetch(`/upload/drive/v3/files${id ? "/" + id : ""}?uploadType=resumable&${fields}`, { method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(body.size) }, body: JSON.stringify(meta) });
  const loc = s.headers.get("Location"); if (!loc) throw new Error("Google Drive did not start the upload");
  return (await drvFetch(loc, { method: "PUT", headers: { "Content-Type": mime }, body })).json();
}
const drvAgo = (iso) => { try { return ago(Date.parse(iso)); } catch { return ""; } };
function drvFail(e, what) {
  console.warn("Google Drive:", e);
  if (e instanceof DrvAuthError) toast(`Could not ${what}: ${e.message}. Try again to sign in.`);
  else if (e instanceof TypeError) toast(`Could not ${what}: no connection to Google Drive.`);
  else toast(`Could not ${what}: ${e.message}`);
}

// ── save ──
// The drawing in the library (the open one by default) to Drive: a new file the first time, then the same file again.
let drvSaving = false;
function drvSave(id = null, copy = false) {
  const lid = id || libCur();
  drvNeedToken({ act: "save", id: lid, copy }).then(() => drvSaveNow(lid, copy), (e) => drvFail(e, "sign in to Google"));
}
async function drvSaveNow(id, copy = false) {
  if (drvSaving) { toast("Still saving to Google Drive…"); return; } drvSaving = true;
  try {
    if (!id || id === libCur()) { const m = await libFlush(true); id = (m && m.id) || libCur(); }
    const m = await libDoc(id), b = await libData(id); if (!m || !b) { toast("Nothing to save."); return; }
    let target = copy ? null : m.drive && m.drive.id, name = drvBase(m.name), isCopy = copy;
    if (target) {
      let r = null; try { r = await drvMeta(target); } catch (e) { if (e.status !== 404) throw e; }
      if (!r || r.trashed) { target = null; toast(`“${name}” was no longer on Google Drive: saving it as a new file.`); }
      else if (String(r.version) !== String(m.drive.version)) {
        const a = await fcDialog(`“${name}” was changed on Google Drive ${drvAgo(r.modifiedTime)}, after you last opened or saved it here (probably on another device). Replace the Drive version with this one?`, { ok: "Replace", alt: "Save as a copy", danger: true });
        if (a === "alt") { target = null; isCopy = true; } else if (a !== true) return;
      }
    }
    if (isCopy) name += " copy";
    toast(`Saving “${name}” to Google Drive…`);
    const meta = { name: name + ".fillsketch", mimeType: "application/json", appProperties: { app: "sketch-proto" } };
    if (m.thumb && m.thumb.size < 1.5e6) try { meta.contentHints = { thumbnail: { image: await drvB64url(m.thumb), mimeType: m.thumb.type || "image/jpeg" } }; } catch {}
    if (!target) meta.parents = [await drvFolder()];
    const f = await drvUpload(target, meta, b);
    const m2 = await libDoc(id) || m; m2.drive = { id: f.id, version: String(f.version), dirty: m2.modified !== m.modified }; if (isCopy) { /* a copy: its own library entry */ m2.id = libNewId(); m2.name = name; m2.created = Date.now(); m2.handle = null; await libPut(m2, b); if (id === libCur()) libLoaded(m2.id, name, null); /* you go on with the copy */ } else await libPut(m2);
    if (id === libCur() && m2.id === id) { DRV.cur = m2.drive; DRV.curId = id; setDirty(false); }
    toast(`Saved “${name}” to Google Drive (${(b.size / 1024).toFixed(0)} KB).`); drvListChanged();
  } catch (e) { drvFail(e, "save to Google Drive"); }
  finally { drvSaving = false; }
}
// ⌘S / Save: a drawing that's on Drive is saved there again. → true when it took the save.
function drvSaveIfLinked() { if (!DRV.cur || DRV.curId !== libCur() || !drvAvailable()) return false; drvSave(); return true; }
async function drvNoteCurrent(id) { DRV.curId = id; DRV.cur = null; try { const m = id && await libDoc(id); if (DRV.curId === id) DRV.cur = (m && m.drive) || null; } catch {} if (DRV.cur && drvSignedIn()) drvCheckNewer(id); }

// ── open ──
// A Drive file into the library and onto the canvas. Its library entry (if it has one) is updated; if that entry has
// changes that were never saved to Drive, they are kept as a copy first, so nothing is lost either way.
function drvOpen(fileId) { drvNeedToken({ act: "open", fileId }).then(() => drvOpenNow(fileId), (e) => drvFail(e, "sign in to Google")); }
async function drvOpenNow(fileId, f = null, quiet = false) {
  try {
    f = f || await drvMeta(fileId);
    const local = (await libDocs()).find((d) => !d.deleted && d.drive && d.drive.id === fileId), name = drvBase(f.name);
    if (local && String(local.drive.version) === String(f.version)) { await libOpenDoc(local.id); return; } // the same as here
    const changedHere = local && !!local.drive.dirty;
    if (local && changedHere) {
      const a = await fcDialog(`“${name}” was changed both here and on Google Drive (${drvAgo(f.modifiedTime)}). Use the Drive version? Yours is then kept as a copy in Drawings.`, { ok: "Use Drive's", alt: "Keep mine", cancel: "Cancel" });
      if (a === "alt") { await libOpenDoc(local.id); return; } if (a !== true) return;
    }
    if (!quiet) toast(`Opening “${name}” from Google Drive…`);
    const text = await drvDownload(fileId);
    try { const j = JSON.parse(text); if (j.format !== FORMAT) throw new Error("not a Sketch Proto drawing"); } catch (e) { toast(`Could not open ${name}: ${e.message}`); return; }
    if (local && local.id === libCur()) await libFlush(true);
    if (local && changedHere) { const ob = await libData(local.id); const now = Date.now(); if (ob) await libPut({ ...(await libDoc(local.id)), id: libNewId(), name: local.name + " (this device)", created: now, modified: now, handle: null, drive: null, deleted: null }, ob); }
    const now = Date.now(), mod = Date.parse(f.modifiedTime) || now, id = local ? local.id : libNewId();
    const meta = { id, created: local ? local.created : now, name, modified: mod, size: text.length, thumb: local ? local.thumb : null, deleted: null, handle: null, drive: { id: f.id, version: String(f.version) } };
    await libPut(meta, new Blob([text], { type: "application/json" }));
    if (id === libCur()) { // the open drawing itself: load the new version without snapshotting the old one over it
      try { loadDoc(JSON.parse(text), name); } catch (e) { toast(`Could not open ${name}: ${e.message}`); return; }
      libLoaded(id, name, null); libHide();
    } else await libOpenDoc(id);
    await libFlush(true); const m = await libDoc(id); if (m && m.drive && m.drive.dirty) { m.drive.dirty = false; await libPut(m); } // (written again on loading: not an edit)
    toast(`Opened “${name}” from Google Drive.`); drvListChanged();
  } catch (e) { drvFail(e, "open from Google Drive"); }
}
// Opening a drawing that's on Drive (signed in already: no sign-in popup for this): a newer version there is offered.
async function drvCheckNewer(id) {
  try {
    const m = await libDoc(id); if (!m || !m.drive) return;
    const f = await drvMeta(m.drive.id); if (f.trashed || String(f.version) === String(m.drive.version)) return;
    if (id !== libCur()) return;
    if (await fcConfirm(`A newer version of “${drvBase(m.name)}” is on Google Drive (saved ${drvAgo(f.modifiedTime)}). Open it?`, { ok: "Open newer version", cancel: "Not now" })) drvOpenNow(f.id, f, true);
  } catch (e) { if (!(e instanceof DrvAuthError)) console.warn("Google Drive check:", e); }
}

// ── the Drive section of the Drawings screen ──
function drvBrowse() { DRV.open = true; libShow(); drvNeedToken({ act: "browse" }).then(() => drvRefresh(), (e) => { DRV.listErr = e.message; libRender(); }); }
async function drvRefresh() {
  if (DRV.loading) return; DRV.loading = true; DRV.listErr = ""; libRender();
  try { DRV.list = await drvListFiles(); } catch (e) { DRV.list = null; DRV.listErr = e instanceof TypeError ? "no connection to Google Drive" : e.message; }
  DRV.loading = false; libRender();
}
function drvListChanged() { DRV.list = null; if (DRV.open && LIBUI.el && !LIBUI.el.hidden) drvRefresh(); else libRender(); }
function drvHeadButton() { return drvWeb() ? `<button data-a="drvToggle">Google Drive</button>` : ""; }
function drvTag(d) { if (!d.drive) return ""; const behind = !!d.drive.dirty; return `<span class="libTag drv${behind ? " behind" : ""}" title="${behind ? "Changed here since it was last saved to Google Drive: ⌘S saves it there" : "Saved on Google Drive"}">${behind ? "Drive ·  not saved" : "Drive"}</span>`; }
function drvMenuItems() { return drvWeb() ? `<button data-a="drvSave">Save to Google Drive</button>` : ""; }
function drvRender(el, docs) {
  const box = el.querySelector(".libDrive"); if (!box) return;
  const tb = el.querySelector('[data-a="drvToggle"]'); if (tb) tb.classList.toggle("on", DRV.open);
  box.hidden = !DRV.open; if (!DRV.open) return;
  if (!drvClientId()) { box.innerHTML = `<div class="drvBar"><h3>Google Drive</h3><button data-a="drvClose" class="libX" title="Hide">×</button></div><p class="libNote">Google Drive isn't set up in this copy of the app yet: it needs an OAuth client ID from the Google Cloud console (see docs/GOOGLE_DRIVE.md). <button data-a="drvSetup">Enter client ID…</button></p>`; return; }
  const signed = drvSignedIn(), byDrive = new Map(docs.filter((d) => !d.deleted && d.drive).map((d) => [d.drive.id, d]));
  let body;
  if (!signed && !DRV.loading) body = `<p class="libNote">${DRV.listErr ? drvEsc(DRV.listErr) + ". " : ""}Sign in to see the drawings you saved to Google Drive. <button data-a="drvSignIn" class="primary">Sign in with Google</button></p>`;
  else if (DRV.loading && !DRV.list) body = `<p class="libNote">Loading…</p>`;
  else if (DRV.listErr) body = `<p class="libNote">Could not list Google Drive: ${drvEsc(DRV.listErr)}. <button data-a="drvRefresh">Try again</button></p>`;
  else if (!DRV.list) body = `<p class="libNote">…</p>`;
  else if (!DRV.list.length) body = `<p class="libNote">No drawings on Google Drive yet. Open a drawing's ⋯ menu and choose Save to Google Drive (or Menu → Save to Google Drive).</p>`;
  else body = `<div class="libGrid">${DRV.list.map((f) => {
    const loc = byDrive.get(f.id), u = loc && loc.thumb ? URL.createObjectURL(loc.thumb) : ""; if (u) LIB.urls.push(u);
    const src = u || f.thumbnailLink || "", letter = drvEsc(drvBase(f.name).slice(0, 1).toUpperCase() || "?");
    const tag = loc ? (String(loc.drive.version) === String(f.version) ? (loc.drive.dirty ? `<span class="libTag drv behind">changed here</span>` : `<span class="libTag">here too</span>`) : `<span class="libTag drv">newer on Drive</span>`) : "";
    return `<div class="libCard" data-fid="${drvEsc(f.id)}"><div class="libThumb" data-a="drvOpen" tabindex="0" role="button" aria-label="${drvEsc(drvBase(f.name))}">${src ? `<img src="${drvEsc(src)}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{textContent:'${letter}'}))">` : `<span>${letter}</span>`}</div>
      <div class="libMeta"><div class="libName" title="${drvEsc(f.name)}">${drvEsc(drvBase(f.name))}</div><div class="libSub">${drvAgo(f.modifiedTime)} ${tag}</div></div></div>`;
  }).join("")}</div>`;
  box.innerHTML = `<div class="drvBar"><h3>Google Drive</h3><span class="drvActs">${signed ? `<button data-a="drvRefresh"${DRV.loading ? " disabled" : ""}>${DRV.loading ? "Loading…" : "Refresh"}</button><button data-a="drvSignOut">Sign out</button>` : ""}<button data-a="drvClose" class="libX" title="Hide">×</button></span></div>${body}`;
}
// Clicks in the Drawings screen that are Drive's (app.js hands them over). → true when handled.
function drvAction(a, b, id) {
  if (!a.startsWith("drv")) return false;
  if (a === "drvToggle") { if (DRV.open) { DRV.open = false; libRender(); } else { DRV.open = true; if (drvSignedIn() && !DRV.list) drvRefresh(); else libRender(); } }
  else if (a === "drvClose") { DRV.open = false; libRender(); }
  else if (a === "drvSignIn") drvNeedToken({ act: "browse" }).then(() => drvRefresh(), (e) => { DRV.listErr = e.message; libRender(); });
  else if (a === "drvSignOut") drvSignOut();
  else if (a === "drvRefresh") drvRefresh();
  else if (a === "drvSave") drvSave(id);
  else if (a === "drvOpen") { const c = b.closest("[data-fid]"); if (c) drvOpen(c.dataset.fid); }
  else if (a === "drvSetup") drvSetup();
  return true;
}
async function drvSetup() {
  const v = await fcPrompt("Google OAuth client ID (…apps.googleusercontent.com). It's kept in this browser only.", drvLS.get(DRV_CLIENT) || "", { ok: "Save" });
  if (v == null) return; drvLS.set(DRV_CLIENT, v.trim() || null); DRV.listErr = ""; libRender();
}
// After the page came back from Google's sign-in (installed app, or the popup was blocked): carry on with what was asked.
async function drvResume() {
  try { await drvNoteCurrent(libCur()); } catch {}
  const err = drvLS.get("fillcore.drive.error"); if (err) { drvLS.set("fillcore.drive.error", null); drvLS.set(DRV_AFTER, null); toast(`Google sign-in: ${err}`); return; }
  let after = null; try { after = JSON.parse(drvLS.get(DRV_AFTER) || "null"); } catch {} drvLS.set(DRV_AFTER, null);
  if (!after || !drvToken()) return;
  if (after.act === "save") drvSaveNow(after.id || libCur(), !!after.copy);
  else if (after.act === "open" && after.fileId) drvOpenNow(after.fileId);
  else { DRV.open = true; libShow(); drvRefresh(); }
}
