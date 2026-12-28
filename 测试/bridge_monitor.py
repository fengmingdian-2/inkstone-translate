"""Offline integration against a loopback provider, without API keys or PDF files."""
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from urllib.parse import urlsplit
import http.client
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "源码"
sys.path.insert(0, str(SRC))



def run_test():
    spec = importlib.util.spec_from_file_location("at_build_fixture", SRC / "build.py")
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    code = build.bridge()

    waiting = Event()
    release = Event()
    first_chunk = Event()
    finish = Event()
    fixture_data = b'{"fixture":"synthetic content"}'
    half = b'data: start\n\n' * 700
    tail = b'data: end\n\n'

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            payload = self.rfile.read(int(self.headers["Content-Length"]))
            assert payload == fixture_data
            if self.path == "/wait/v1/responses":
                waiting.set()
                assert release.wait(8)
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(half) + len(tail)))
                self.end_headers()
                self.wfile.write(half)
                self.wfile.flush()
                first_chunk.set()
                assert finish.wait(8)
                self.wfile.write(tail)
                return
            self.send_response(429)
            self.send_header("Content-Length", "0")
            self.end_headers()

    windows = Path(os.environ["SystemRoot"])
    framework = windows / "Microsoft.NET/Framework64/v4.0.30319"
    refs = [framework / name for name in ("System.Runtime.dll", "System.Runtime.WindowsRuntime.dll", "System.Web.Extensions.dll")]
    refs += [windows / "System32/WinMetadata" / ("Windows." + name + ".winmd")
             for name in ("Data", "Foundation", "Globalization", "Graphics", "Media", "Storage")]

    with tempfile.TemporaryDirectory(prefix="at-relay-monitor-") as directory:
        tmp = Path(directory)
        source, page, program = (tmp / name for name in ("Bridge.cs", "test.html", "Bridge.exe"))
        source.write_bytes(code.encode("utf-8"))
        page.write_bytes(b"<title>Monitor fixture</title>")
        subprocess.run([str(framework / "csc.exe"), "/nologo", "/utf8output", "/codepage:65001", "/platform:x64",
                        "/out:" + str(program), "/resource:" + str(page) + ",AT.lite",
                        *["/r:" + str(ref) for ref in refs], str(source)], check=True)
        with ThreadingHTTPServer(("127.0.0.1", 0), Provider) as provider, subprocess.Popen(
                [str(program), "--no-open"], env={**os.environ, "AT_FIXTURE": "1"},
                stdout=subprocess.PIPE, text=True, encoding="utf-8-sig") as bridge:
            Thread(target=provider.serve_forever, daemon=True).start()
            base = urlsplit(bridge.stdout.readline().strip())
            origin = "http://" + base.netloc

            def post(route, body=b"", **headers):
                conn = http.client.HTTPConnection(base.hostname, base.port, timeout=10)
                try:
                    conn.request("POST", base.path + route, body, {"Origin": origin, "X-AT": "1", **headers})
                    response = conn.getresponse()
                    return response.status, response.read()
                finally:
                    conn.close()

            def monitor():
                status, raw = post("monitor")
                assert status == 200
                cols = {"id", "channel", "stage", "http", "sent", "received", "ms", "started"}
                rows = json.loads(raw)["rows"]
                for row in rows:
                    assert set(row) == cols and row["started"].endswith("Z") and row["ms"] >= 0
                assert not any(secret in raw for secret in (b"fixture-key", b"synthetic content", b"responses", b"127.0.0.1"))
                return rows

            def transfer(route, provider_path):
                return post(route, fixture_data, **{
                    "Content-Type": "application/json",
                    "Authorization": "Bearer fixture-key",
                    "X-AT-Endpoint": f"http://127.0.0.1:{provider.server_port}{provider_path}"
                })

            try:
                assert monitor() == []
                assert post("monitor", Origin="https://fixture.invalid")[0] == 403
                with ThreadPoolExecutor(max_workers=1) as pool:
                    translate = pool.submit(transfer, "translate", "/wait/v1/responses")
                    try:
                        assert waiting.wait(8)
                        row = monitor()[0]
                        assert (row["channel"], row["stage"], row["http"], row["sent"], row["received"]) == (
                            "translate", "waiting", None, len(fixture_data), 0)
                        assert transfer("chat", "/fail/v1/responses")[0] == 429
                        chat, continued = monitor()
                        assert chat["id"] > continued["id"]
                        assert (chat["channel"], chat["stage"], chat["http"]) == ("chat", "failed", 429)
                        assert continued["stage"] == "waiting"
                        release.set()
                        assert first_chunk.wait(8)
                        for _ in range(100):
                            receiving = monitor()[1]
                            if receiving["stage"] == "streaming" and receiving["received"] > 0:
                                break
                            time.sleep(.025)
                        else:
                            raise AssertionError("streaming counters did not advance")
                        assert receiving["http"] == 200 and receiving["ms"] >= row["ms"]
                    finally:
                        release.set()
                        finish.set()
                    assert translate.result() == (200, half + tail)
                done = monitor()[1]
                assert (done["stage"], done["received"]) == ("completed", len(half) + len(tail))
                time.sleep(.03)
                assert monitor()[1]["ms"] == done["ms"]
                for _ in range(100):
                    assert transfer("chat", "/fail/v1/responses")[0] == 429
                rows = monitor()
                assert len(rows) == 100 and [row["id"] for row in rows] == list(range(102, 2, -1))
                assert post("shutdown")[0] == 200
                assert bridge.wait(timeout=8) == 0
                print("PASS monitor: local access, concurrent channels, waiting, streaming bytes, final status, ring limit, no sensitive fields")
            finally:
                if bridge.poll() is None:
                    bridge.terminate()
                provider.shutdown()


if __name__ == "__main__":
    run_test()
