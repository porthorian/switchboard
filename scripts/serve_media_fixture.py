"""Loopback-only server for the CEF media smoke test."""

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADDRESS = ("127.0.0.1", 18765)
HOST = "%s:%d" % ADDRESS
MEDIA = ROOT / "target/cef-media-158/chromium/src/media/test/data"


class MediaHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.headers.get("Host") != HOST or self.path not in self.server.files:
            self.send_error(404)
            return
        media_type, data = self.server.files[self.path]
        self.send_response(200 if data else 204)
        self.send_header("Content-Type", media_type)
        if data:
            self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if (self.path != "/report" or self.headers.get("Host") != HOST
                or self.headers.get("Origin") != "http://" + HOST
                or self.headers.get("Content-Type") != "application/json"):
            self.send_error(403)
            return
        try:
            length = int(self.headers["Content-Length"])
            if not 0 < length <= 4096:
                raise ValueError
            result = json.loads(self.rfile.read(length))
        except (TypeError, ValueError, RecursionError):
            self.send_error(400)
            return
        print(json.dumps(result, indent=2), flush=True)
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("clip", type=Path, nargs="?",
                      help="Use a custom fragmented H.264/AAC MP4 for both checks")
    mode.add_argument("--capabilities-only", action="store_true",
                      help="Show the codec matrix without testing playback")
    args = parser.parse_args()
    fixture = ROOT / "docs/smoke-fixture/media.html"
    files = {"/media.html": ("text/html; charset=utf-8", fixture.read_bytes())}
    # Use the normal MP4 for file demuxing and the fragmented variant for MSE.
    clips = {
        "/file.mp4": args.clip or MEDIA / "bear-1280x720.mp4",
        "/stream.mp4": args.clip or MEDIA / "bear-1280x720-av_frag.mp4",
    }
    for url, clip in clips.items():
        if args.capabilities_only:
            files[url] = ("video/mp4", b"")
        elif not clip.is_file() or not 0 < clip.stat().st_size <= 16 * 1024 * 1024:
            parser.error(f"Expected a local clip up to 16 MiB at {clip}")
        else:
            files[url] = ("video/mp4", clip.read_bytes())

    with ThreadingHTTPServer(ADDRESS, MediaHandler) as server:
        server.files = files
        print(f"Open http://{HOST}/media.html", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
