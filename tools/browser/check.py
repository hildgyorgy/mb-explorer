"""Run the browser regressions with an installed Chromium-based browser."""

import argparse
import functools
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
import threading


class ResultReader(HTMLParser):
    def __init__(self):
        super().__init__()
        self.result = None

    def handle_starttag(self, tag, attrs):
        if tag == "body":
            self.result = dict(attrs).get("data-result")


class LocalHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser", help="Path to the Chromium, Chrome, or Edge executable")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    handler = functools.partial(LocalHandler, directory=root)
    failures = []
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/tools/browser/regressions.html"
            for case in ("renderer-restore", "artist-retry", "dynamic-play"):
                with tempfile.TemporaryDirectory(prefix="mb-explorer-browser-") as profile:
                    result = subprocess.run(
                        [args.browser, "--headless", "--no-first-run",
                         "--disable-background-networking", "--disable-gpu",
                         "--autoplay-policy=no-user-gesture-required",
                         "--no-proxy-server",
                         "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                         f"--user-data-dir={profile}", "--virtual-time-budget=12000",
                         "--dump-dom", f"{url}?{case}"],
                        capture_output=True, text=True, timeout=30, check=True,
                    )
                html = ResultReader()
                html.feed(result.stdout)
                if html.result != "passed":
                    failures.append(case)
                print(f"{case}: {html.result or 'No result from fixture'}")
        finally:
            server.shutdown()
            thread.join()
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
