#!/usr/bin/env python3
"""Make a copy of web/www that is ready to upload to any static web host.

    python3 web/release.py            # writes web/dist/

What it does:
  * copies www/ to dist/, leaving out working files (ui-proposal.html, dot files);
  * gives app.js, ui.js, ui.css, model3d.js and fillcore.wasm a version in their address (app.js?v=1a2b3c4d),
    taken from their contents, so after an update every browser loads the new files together (a browser that
    kept an old app.js next to a new index.html showed a half-updated app);
  * names the service worker's offline copy after this release (sw.js), so installed apps update;
  * copies the LICENSE (MIT) next to index.html as LICENSE.txt (served as text);
  * builds the single-file version, fillcore.html (dist-single/, and in dist/ as fillcore-offline.html for the
    menu's Download for offline use): everything inside, to open from disk in Chrome or Edge, no connection;
  * adds a _headers file (Netlify, Cloudflare Pages) that tells browsers to check for a new version each time.
vendor/ (three.js, opentype.js) keeps its plain addresses: those files don't change, and the 3D loader imports
three.js by its plain address too (a second address would load it twice).
"""
import hashlib, os, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, DST = os.path.join(HERE, "www"), os.path.join(HERE, "dist")
SKIP = {"ui-proposal.html"}
VERSIONED = ["app.js", "drive.js", "ui.js", "ui.css", "model3d.js", "fillcore.wasm"]


def ver(name):
    with open(os.path.join(SRC, name), "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:10]


def swap(text, old, new, where):
    n = text.count(old)
    if n != 1:
        sys.exit(f"release: expected {old!r} once in {where}, found {n} — update web/release.py")
    return text.replace(old, new)


# ── the single file: everything inside one fillcore.html, to open from disk in Chrome or Edge (Mac / PC) ──
# No server and no connection: the wasm, fonts, three.js, opentype.js, the guide and the licence travel inside as base64,
# and assetURL() / __fcModule() in the app hand out blob: addresses for them. No offline copy or install (those need a
# web address); drawings stay in that browser's storage.
SINGLE_FILES = ["fillcore.wasm", "vendor/opentype.min.js", "vendor/three.module.min.js", "vendor/GLTFLoader.js", "vendor/BufferGeometryUtils.js", "guide.html", "LICENSE.txt"]
SINGLE_BOOT = r"""(() => {
  const F = window.__FC_FILES, urls = {};
  const type = (p) => p.endsWith(".wasm") ? "application/wasm" : p.endsWith(".woff") ? "font/woff" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".html") ? "text/html" : "text/plain";
  const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  window.__fcAsset = (p) => { p = String(p).replace(/^\.\//, ""); if (!(p in F)) return null; return urls[p] || (urls[p] = URL.createObjectURL(new Blob([bytes(F[p])], { type: type(p) }))); };
  const mod = (p, map) => { let src = new TextDecoder().decode(bytes(F[p])); for (const k in map) src = src.split(k).join(map[k]); return URL.createObjectURL(new Blob([src], { type: "text/javascript" })); };
  let three, bgu, gltf;
  window.__fcModule = (n) => { three = three || window.__fcAsset("vendor/three.module.min.js"); if (n === "three") return three;
    bgu = bgu || mod("vendor/BufferGeometryUtils.js", { "'./three.module.min.js'": "'" + three + "'" });
    return gltf = gltf || mod("vendor/GLTFLoader.js", { "'./three.module.min.js'": "'" + three + "'", "'./BufferGeometryUtils.js'": "'" + bgu + "'" }); };
})();"""


def build_single():
    import base64, json, re
    rd = lambda n: open(os.path.join(SRC, n), "rb").read()
    files = {n: base64.b64encode(rd(n)).decode() for n in SINGLE_FILES}
    for f in sorted(os.listdir(os.path.join(SRC, "fonts"))):
        if f.endswith(".woff"):
            files["fonts/" + f] = base64.b64encode(rd("fonts/" + f)).decode()
    js = lambda n: rd(n).decode("utf-8").replace("</script", "<\\/script")
    t = rd("index.html").decode("utf-8")
    t = re.sub(r'<link rel="manifest"[^>]*>\n?|<link rel="apple-touch-icon"[^>]*>\n?|<meta name="apple-mobile-web-app-[^>]*>\n?|<meta name="mobile-web-app-capable"[^>]*>\n?', "", t)
    t = swap(t, '<link rel="icon" href="icons/icon.svg" type="image/svg+xml">', '<link rel="icon" href="data:image/svg+xml;base64,' + base64.b64encode(rd("icons/icon.svg")).decode() + '">', "index.html (single)")
    t = swap(t, '<link rel="stylesheet" href="ui.css">', "<style>\n" + rd("ui.css").decode("utf-8") + "\n</style>", "index.html (single)")
    boot = "<script>window.__FC_FILES = " + json.dumps(files) + ";\n" + SINGLE_BOOT + "</script>\n"
    t = swap(t, '<script src="app.js"></script>', boot + "<script>\n" + js("app.js") + "\n</script>", "index.html (single)")
    t = swap(t, '<script src="drive.js"></script>', "<script>\n" + js("drive.js") + "\n</script>", "index.html (single)")
    t = swap(t, '<script src="model3d.js"></script>', "<script>\n" + js("model3d.js") + "\n</script>", "index.html (single)")
    t = swap(t, '<script src="ui.js"></script>', "<script>\n" + js("ui.js") + "\n</script>", "index.html (single)")
    return t


def main():
    if os.path.exists(DST):
        shutil.rmtree(DST)
    shutil.copytree(SRC, DST, ignore=lambda d, names: [n for n in names if n.startswith(".") or n in SKIP])
    v = {n: ver(n) for n in VERSIONED}

    p = os.path.join(DST, "index.html")
    t = open(p, encoding="utf-8").read()
    t = swap(t, '<link rel="stylesheet" href="ui.css">', f'<link rel="stylesheet" href="ui.css?v={v["ui.css"]}">', "index.html")
    for n in ["app.js", "drive.js", "model3d.js", "ui.js"]:
        t = swap(t, f'<script src="{n}"></script>', f'<script src="{n}?v={v[n]}"></script>', "index.html")
    open(p, "w", encoding="utf-8").write(t)

    p = os.path.join(DST, "app.js")
    t = open(p, encoding="utf-8").read()
    t = swap(t, 'fetch(assetURL("fillcore.wasm"))', f'fetch(assetURL("fillcore.wasm?v={v["fillcore.wasm"]}"))', "app.js")
    open(p, "w", encoding="utf-8").write(t)

    p = os.path.join(DST, "sw.js")  # the offline copy: a new name for each release, so the old one is replaced
    t = open(p, encoding="utf-8").read()
    t = swap(t, 'const CACHE = "fillcore-dev"', 'const CACHE = "fillcore-' + hashlib.sha256("".join(v.values()).encode()).hexdigest()[:10] + '"', "sw.js")
    open(p, "w", encoding="utf-8").write(t)

    open(os.path.join(DST, "_headers"), "w").write("/*\n  Cache-Control: no-cache\n")
    shutil.copy(os.path.join(HERE, "..", "LICENSE"), os.path.join(DST, "LICENSE.txt"))  # the app's MIT licence (the welcome card links to it)

    single = build_single()
    open(os.path.join(DST, "fillcore-offline.html"), "w", encoding="utf-8").write(single)  # offered by the app's menu: Download for offline use
    os.makedirs(os.path.join(HERE, "dist-single"), exist_ok=True)
    open(os.path.join(HERE, "dist-single", "fillcore.html"), "w", encoding="utf-8").write(single)

    total = 0
    for root, _, files in os.walk(DST):
        for f in files:
            total += os.path.getsize(os.path.join(root, f))
    print(f"dist/ ready: {total / 1e6:.1f} MB, versions " + ", ".join(f"{n} {h}" for n, h in v.items()))


if __name__ == "__main__":
    main()
