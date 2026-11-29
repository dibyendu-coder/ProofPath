"""Bounded deployed OCR regression against fictional lab screenshots.

Run `node scripts/phase8-1-ocr-lab.mjs` first to generate the fixtures.
Usage: python scripts/phase8-1-live-ocr.py https://proofpath.embarko.app
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

FIXTURES = Path(__file__).resolve().parents[1] / "artifacts/phase8-1"


def request(base: str, name: str):
    data = (FIXTURES / name).read_bytes()
    started = time.perf_counter()
    try:
        req = Request(base.rstrip("/") + "/api/intake", data=data, headers={
            "Content-Type": "application/octet-stream",
            "X-Source-Type": "image",
            "X-File-Name": name,
        })
        try:
            response = urlopen(req, timeout=30)
        except HTTPError as error:
            response = error
        with response:
            status = response.status
            body = json.loads(response.read())
        text = body.get("extractedText", "")
        result = {
            "case": name,
            "http": status,
            "code": body.get("code"),
            "method": body.get("extractionMethod"),
            "ms": round((time.perf_counter() - started) * 1000),
            "characters": len(text),
            "title": "Frontend Engineering Internship" in text,
            "organization": "Nexora" in text,
            "stipendDigits": bool(re.search(r"(?<!\d)18[,.]?000(?!\d)", text)),
            "feeDigits": bool(re.search(r"(?<!\d)1[,.]?499(?!\d)", text)),
            "deadline": "30 minutes" in text,
            "email": "maya.recruiter@example.org" in text,
            "rupee": "₹" in text,
        }
    except (URLError, OSError, ValueError) as error:
        result = {"case": name, "connectionError": type(error).__name__}
    print(json.dumps(result))
    return result


if __name__ == "__main__":
    if len(sys.argv) != 2 or not (sys.argv[1].startswith("https://") or sys.argv[1].startswith("http://localhost:")):
        raise SystemExit("Pass the deployed HTTPS base URL or a localhost URL")
    base = sys.argv[1]
    for name in ("mobile.png", "desktop.jpeg", "long-mobile.png", "twelve-megapixel.png", "mobile.png"):
        request(base, name)
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda _: request(base, "mobile.png"), range(2)))
    with urlopen(base.rstrip("/") + "/api/health", timeout=10) as response:
        print(json.dumps({"case": "health_after", "http": response.status}))
