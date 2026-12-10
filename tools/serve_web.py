#!/usr/bin/env python3
"""Sync shared/ into web/ and serve web/ locally with explicit MIME types.

  python tools/serve_web.py            -> http://127.0.0.1:8086/
  python tools/serve_web.py --port 9000

`python -m http.server` takes MIME types from the OS; on Windows the registry
often maps .js to text/plain, and browsers then refuse ES modules (blank page).
This server fixes the types it needs instead of relying on the OS.
"""

from __future__ import annotations

import argparse
import functools
import http.server
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import sync_web  # noqa: E402

WEB = Path(__file__).resolve().parents[1] / "web"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wav": "audio/wav",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8086)
    ap.add_argument("--bind", default="127.0.0.1")
    ap.add_argument("--no-sync", action="store_true", help="skip copying shared/ into web/shared/")
    args = ap.parse_args(argv)
    if not args.no_sync:
        sync_web.main()
    server = http.server.ThreadingHTTPServer((args.bind, args.port), functools.partial(Handler, directory=str(WEB)))
    print(f"serving {WEB} at http://{args.bind}:{args.port}/  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
