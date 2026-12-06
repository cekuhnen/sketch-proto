#!/usr/bin/env python3
"""Serve web/www for testing on other devices (iPad), telling browsers never to reuse old copies.

    python3 web/serve_nocache.py [port] [host]   # default 8766, on all interfaces (0.0.0.0)
    python3 web/serve_nocache.py 8765 127.0.0.1  # the desktop preview: this computer only

Plain `python3 -m http.server` lets Safari keep showing cached app.js / ui.js after an edit; here every
response says `Cache-Control: no-cache` (the browser must ask again each time; unchanged files still
come back as a quick 304) and wasm is served with its proper type.
"""
import functools, http.server, os, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript"}
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, must-revalidate")
        super().end_headers()

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    host = sys.argv[2] if len(sys.argv) > 2 else "0.0.0.0"
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "www")
    handler = functools.partial(NoCache, directory=root)
    with http.server.ThreadingHTTPServer((host, port), handler) as srv:
        print(f"serving {root} on {host}:{port} (no-cache)", flush=True)
        srv.serve_forever()
