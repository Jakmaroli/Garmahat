"""Run the API locally: python local_server.py [--port 3001]

Wraps app.handler (the same code Lambda runs) in a tiny HTTP server with an in-memory
store and sample homes. No AWS account needed. Set TABLE_NAME to use a real DynamoDB table.
"""
import argparse
import base64
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "src"))

import app  # noqa: E402


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # the default backlog of 5 drops connections when many donors pledge at once
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _run(self, method):
        url = urlsplit(self.path)
        length = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(length) if length else b""
        binary = method == "PUT"  # photo uploads arrive as raw bytes, like API Gateway's base64 bodies
        body = (base64.b64encode(raw).decode("ascii") if binary else raw.decode()) if raw else None
        event = {
            "rawPath": url.path,
            "queryStringParameters": dict(parse_qsl(url.query)) or None,
            "headers": {k: v for k, v in self.headers.items()},
            "requestContext": {"http": {"method": method}},
            "body": body,
            "isBase64Encoded": binary,
        }
        if url.path == "/__admin/expire" and method == "POST":
            import time

            import expire

            out = {"expired": expire.run(app.get_store(), int(time.time()) + int(json.loads(body or "{}").get("advanceSeconds", 0)))}
            result = app.resp(200, out)
        else:
            result = app.handler(event)
        if result.get("isBase64Encoded"):
            data = base64.b64decode(result.get("body") or "")
        else:
            data = (result.get("body") or "").encode()
        self.send_response(result["statusCode"])
        for k, v in result.get("headers", {}).items():
            self.send_header(k, v)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._run("GET")

    def do_POST(self):
        self._run("POST")

    def do_PUT(self):
        self._run("PUT")

    def do_PATCH(self):
        self._run("PATCH")

    def do_OPTIONS(self):
        self._run("OPTIONS")

    def log_message(self, fmt, *args):
        if os.environ.get("QUIET") != "1":
            sys.stderr.write("%s %s\n" % (self.command, self.path))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 3001)))
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    app.get_store()
    srv = Server((args.host, args.port), Handler)
    print(f"Garmahat API on http://{args.host}:{args.port}/api  (store: {type(app.get_store()).__name__})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
