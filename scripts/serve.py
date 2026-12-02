"""Serve the site/ folder locally and open it in the browser.

Browsers will not load the SQLite file from a page opened as a plain file, so run this instead:
    python scripts/serve.py            (any Python 3; no packages needed)
    python scripts/serve.py --port 8080 --no-browser
"""
import argparse
import functools
import http.server
import os
import socket
import socketserver
import threading
import webbrowser
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent / "site"


class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    """One thread per connection (a page loads dozens of modules at once; browsers also keep idle connections open).
    On Windows SO_REUSEADDR lets a SECOND server bind a port that is already served: connections then land on either one
    and the browser sees random 'connection refused'. So Windows gets the exclusive option and a clear error instead."""
    daemon_threads = True
    request_queue_size = 64
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".wasm": "application/wasm", ".sqlite": "application/octet-stream",
                      ".js": "text/javascript", ".mjs": "text/javascript", ".webmanifest": "application/manifest+json"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")  # always pick up a rebuilt database
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    if not (SITE / "avancestry.sqlite").exists():
        raise SystemExit("site/avancestry.sqlite not found. Build it first: python scripts/build_db.py")
    handler = functools.partial(Handler, directory=str(SITE))
    try:
        httpd = Server(("127.0.0.1", args.port), handler)
    except OSError as e:
        raise SystemExit(f"Port {args.port} is already in use ({e.strerror or e}). Another serve.py may still be running: stop it, or use --port.")
    with httpd:
        url = f"http://127.0.0.1:{args.port}/"
        print(f"Serving {SITE} at {url}  (Ctrl+C to stop)")
        if not args.no_browser:
            threading.Timer(0.5, lambda: webbrowser.open(url)).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")


if __name__ == "__main__":
    main()
