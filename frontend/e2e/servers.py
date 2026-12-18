"""Start the real Python API and the Vite dev server for end-to-end runs, and stop them again.

Used by the pytest fixtures in conftest.py and by scripts/screenshots.py, so both run the app the same way:
- API: backend/local_server.py with SEED=1 (in-memory store, sample homes), ADMIN_KEY set, Bedrock off.
- Web: Vite dev server, proxying /api to that API.

Ports come from E2E_API_PORT / E2E_WEB_PORT (defaults 3124 / 5224). Chromium comes from CHROMIUM_PATH
(default /tmp/chromium); set CHROMIUM_PATH="" to use Playwright's own browser, or point it at your Chrome.
"""
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from pathlib import Path

FRONTEND = Path(__file__).resolve().parents[1]
REPO = FRONTEND.parent
BACKEND = REPO / "backend"

API_PORT = int(os.environ.get("E2E_API_PORT", "3124"))
WEB_PORT = int(os.environ.get("E2E_WEB_PORT", "5224"))
ADMIN_KEY = os.environ.get("E2E_ADMIN_KEY", "e2e-admin")
API = f"http://127.0.0.1:{API_PORT}"
WEB = f"http://127.0.0.1:{WEB_PORT}"

# Env vars that would point the local API at real AWS. Cleared so runs are offline and repeatable.
_AWS_VARS = ("TABLE_NAME", "PHOTO_BUCKET", "USE_AMAZON_LOCATION", "BEDROCK_MODEL_ID")


# CHROMIUM_SINGLE_PROCESS=1 adds --single-process --no-zygote (for tight sandboxes). In that mode closing a
# browser context takes the whole browser down, so the fixtures leave contexts open until the browser closes.
SINGLE_PROCESS = os.environ.get("CHROMIUM_SINGLE_PROCESS") == "1"


def chromium_launch_kwargs():
    """Launch options for headless Chromium. CHROMIUM_PATH picks the binary; empty means Playwright's own."""
    path = os.environ.get("CHROMIUM_PATH", "/tmp/chromium")
    kwargs = {"headless": True}
    if path:
        if not Path(path).exists():
            raise RuntimeError(f"No browser at CHROMIUM_PATH={path}. Point it at Chrome/Chromium, or set it to '' "
                               "to use Playwright's own (run `python3 -m playwright install chromium` once).")
        kwargs["executable_path"] = path
    args = ["--no-sandbox", "--headless=new"]
    if SINGLE_PROCESS:
        args += ["--single-process", "--no-zygote"]
    kwargs["args"] = args
    return kwargs


def http_json(method, url, body=None, headers=None, timeout=10):
    """Small JSON client for setting up and checking state through the API. Returns (status, data)."""
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("content-type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw.decode(errors="replace")


def _wait_for(url, proc, name, timeout=40):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"{name} exited early with code {proc.returncode}. See its log above.")
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return
        except Exception as e:  # noqa: BLE001 (any failure means "not up yet")
            last = e
        time.sleep(0.2)
    raise RuntimeError(f"{name} did not answer at {url} within {timeout}s ({last})")


def _port_free(port):
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) != 0


def _spawn(cmd, cwd, env, log_path):
    log = open(log_path, "wb")  # noqa: SIM115 (closed in _stop)
    kwargs = {"cwd": str(cwd), "env": env, "stdout": log, "stderr": subprocess.STDOUT}
    if os.name == "posix":
        kwargs["start_new_session"] = True  # own process group, so the whole tree is killed on teardown
    else:
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    proc = subprocess.Popen(cmd, **kwargs)
    proc._log = log  # type: ignore[attr-defined]
    return proc


def _stop(proc):
    if proc is None:
        return
    try:
        if proc.poll() is None:
            if os.name == "posix":
                os.killpg(proc.pid, signal.SIGTERM)
            else:
                proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                if os.name == "posix":
                    os.killpg(proc.pid, signal.SIGKILL)
                else:
                    proc.kill()
                proc.wait(timeout=5)
    except ProcessLookupError:
        pass
    finally:
        log = getattr(proc, "_log", None)
        if log:
            log.close()


def start_api(log_dir):
    if not _port_free(API_PORT):
        raise RuntimeError(f"Port {API_PORT} is busy. Stop what runs there or set E2E_API_PORT.")
    env = {k: v for k, v in os.environ.items() if k not in _AWS_VARS}
    env.update({"SEED": "1", "ADMIN_KEY": ADMIN_KEY, "QUIET": "1", "BEDROCK_ENABLED": "0", "PYTHONUNBUFFERED": "1"})
    proc = _spawn([sys.executable, "local_server.py", "--port", str(API_PORT)], BACKEND, env, Path(log_dir) / "api.log")
    try:
        _wait_for(f"{API}/api/stats", proc, "The API")
    except Exception:
        _stop(proc)
        raise
    return proc


def start_web(log_dir):
    if not _port_free(WEB_PORT):
        raise RuntimeError(f"Port {WEB_PORT} is busy. Stop what runs there or set E2E_WEB_PORT.")
    vite = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    if not vite.exists():
        raise RuntimeError("Vite is not installed. Run `npm install` in frontend/ first.")
    env = dict(os.environ, API_PROXY=API, BROWSER="none")
    # --bypass-lock: Vite 8 refuses to start beside another dev server of the same project (e.g. your `npm run dev`).
    cmd = ["node", str(vite), "--port", str(WEB_PORT), "--strictPort", "--host", "127.0.0.1", "--bypass-lock"]
    proc = _spawn(cmd, FRONTEND, env, Path(log_dir) / "web.log")
    try:
        _wait_for(f"{WEB}/", proc, "The Vite dev server")
        _wait_for(f"{WEB}/api/stats", proc, "The Vite proxy to the API")
    except Exception:
        _stop(proc)
        raise
    return proc


@contextmanager
def running_app(log_dir):
    """Both servers up for the duration of the block; killed afterwards even on errors."""
    Path(log_dir).mkdir(parents=True, exist_ok=True)
    api = web = None
    try:
        api = start_api(log_dir)
        web = start_web(log_dir)
        yield {"api": API, "web": WEB}
    finally:
        _stop(web)
        _stop(api)


def tiny_png(width=8, height=8, rgb=(46, 49, 146)):
    """A small valid PNG (solid colour), made without Pillow."""
    import struct
    import zlib

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def striped_png(width=600, height=400):
    """A larger demo 'handover photo' for screenshots: soft horizontal knit-like stripes, no Pillow needed."""
    import struct
    import zlib

    bands = [(178, 74, 52), (232, 214, 186), (52, 58, 120), (232, 214, 186), (120, 132, 96)]
    rows = []
    for y in range(height):
        base = bands[(y // 22) % len(bands)]
        row = bytearray(b"\x00")
        for x in range(width):
            shade = 10 if ((x // 6 + y // 3) % 2) else 0  # a little texture, like a weave
            row += bytes(max(0, c - shade) for c in base)
        rows.append(bytes(row))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b""))
