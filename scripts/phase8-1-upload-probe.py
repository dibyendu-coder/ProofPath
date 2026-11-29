"""Bounded upload boundary probe using fictional, invalid file bytes only.

Usage: python scripts/phase8-1-upload-probe.py https://proofpath.embarko.app
"""

from __future__ import annotations

import http.client
import json
import sys
from urllib.parse import urlparse

MAX = 5 * 1024 * 1024


def connection(base: str):
    parsed = urlparse(base)
    if parsed.scheme == "https":
        return http.client.HTTPSConnection(parsed.hostname, parsed.port or 443, timeout=20)
    if parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1"):
        return http.client.HTTPConnection(parsed.hostname, parsed.port or 80, timeout=20)
    raise ValueError("Use a deployed HTTPS URL or local HTTP URL")


def read_response(client):
    response = client.getresponse()
    raw = response.read()
    try:
        body = json.loads(raw)
    except ValueError:
        body = {}
    return {"http": response.status, "contentType": response.getheader("Content-Type"), "code": body.get("code"), "bytes": len(raw)}


def probe(base, name, size=None, mode="binary"):
    client = connection(base)
    try:
        client.putrequest("POST", "/api/intake")
        client.putheader("Content-Type", "multipart/form-data; boundary=test" if mode == "multipart" else "application/octet-stream")
        client.putheader("X-Source-Type", "image")
        client.putheader("X-File-Name", "fictional.png")
        if mode == "chunked":
            client.putheader("Transfer-Encoding", "chunked")
        else:
            client.putheader("Content-Length", size or 0)
        client.endheaders()
        if mode == "chunked":
            remaining = size or 0
            while remaining:
                chunk = b"x" * min(65536, remaining)
                client.send(f"{len(chunk):X}\r\n".encode() + chunk + b"\r\n")
                remaining -= len(chunk)
            client.send(b"0\r\n\r\n")
        elif name != "oversized_declared":
            remaining = size or 0
            while remaining:
                chunk = b"x" * min(65536, remaining)
                client.send(chunk)
                remaining -= len(chunk)
        result = read_response(client)
    except (OSError, http.client.HTTPException) as error:
        result = {"connectionError": type(error).__name__}
    finally:
        client.close()
    print(json.dumps({"case": name, **result}))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Pass one deployed HTTPS or local HTTP base URL")
    base = sys.argv[1]
    probe(base, "oversized_declared", MAX + 1)
    probe(base, "oversized_streamed", MAX + 1, "chunked")
    probe(base, "multipart_small", 100, "multipart")
    probe(base, "just_below_limit", MAX - 1)
    probe(base, "just_above_limit", MAX + 1)
