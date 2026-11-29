"""Bounded public HTTP smoke test with fictional data and no provider call.

Usage: python scripts/phase8-live-smoke.py https://your-app.embarko.app
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
TEXT = (
    "FICTIONAL DEMONSTRATION — Software development internship. "
    "Pay a refundable ₹1,499 fee within 30 minutes. "
    "Do not contact official HR; use Telegram only."
)


def send(base: str, path: str, data: bytes | None = None, headers: dict | None = None):
    request = Request(base + path, data=data, headers=headers or {})
    try:
        with urlopen(request, timeout=35) as response:
            return response.status, {k.lower(): v for k, v in response.headers.items()}, response.read()
    except HTTPError as error:
        return error.code, {k.lower(): v for k, v in error.headers.items()}, error.read()
    except (URLError, OSError):
        return 0, {"content-type": "application/json"}, b'{"code":"connection_error"}'


def record(name: str, response):
    status, headers, body = response
    content_type = headers.get("content-type", "")
    result = {"check": name, "http": status, "contentType": content_type}
    if "json" in content_type:
        try:
            payload = json.loads(body)
            for key in ("status", "code", "processingStatus", "extractionMethod"):
                if key in payload:
                    result[key] = payload[key]
            if "extractedText" in payload:
                result["characters"] = len(payload["extractedText"])
            if "findings" in payload:
                result["findings"] = len(payload["findings"])
            if "risk" in payload:
                result["risk"] = payload["risk"]["classification"]
        except ValueError:
            result["json"] = "invalid"
    else:
        result["bytes"] = len(body)
    print(json.dumps(result))
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("base", help="deployed HTTPS base URL")
    parser.add_argument("--analyze", action="store_true", help="make one real provider request")
    parser.add_argument("--expect-missing-key", action="store_true")
    parser.add_argument("--large-upload", action="store_true")
    args = parser.parse_args()
    if not args.base.startswith("https://"):
        raise SystemExit("Pass the deployed HTTPS base URL")
    base = args.base.rstrip("/")
    for path in ("/", "/verify", "/verify", "/api/health", "/favicon.svg", "/og-proofpath.webp"):
        record(path, send(base, path))
    record("unknown_api", send(base, "/api/not-a-route"))
    text_response = send(base, "/api/intake", json.dumps({
        "sourceType": "text", "text": TEXT,
    }).encode(), {"Content-Type": "application/json"})
    text = record("text_intake", text_response)
    record("public_url", send(base, "/api/intake", json.dumps({
        "sourceType": "url", "url": "https://example.com/",
    }).encode(), {"Content-Type": "application/json"}))
    image_headers = {
        "Content-Type": "application/octet-stream",
        "X-Source-Type": "image",
        "X-File-Name": "fictional-screenshot.png",
    }
    image = (ROOT / "server/processing/fixtures/ocr-sample.png").read_bytes()
    record("screenshot_ocr", send(base, "/api/intake", image, image_headers))
    pdf = ROOT / "artifacts/phase7/case-a-suspicious.pdf"
    if pdf.exists():
        record("text_pdf", send(base, "/api/intake", pdf.read_bytes(), {
            "Content-Type": "application/octet-stream",
            "X-Source-Type": "pdf",
            "X-File-Name": "fictional-report.pdf",
        }))
    record("invalid_image", send(base, "/api/intake", b"not-an-image", image_headers))
    record("invalid_pdf", send(base, "/api/intake", b"not-a-pdf", {
        "Content-Type": "application/octet-stream",
        "X-Source-Type": "pdf",
        "X-File-Name": "invalid.pdf",
    }))
    if args.large_upload:
        record("oversized_image", send(base, "/api/intake", b"x" * (5 * 1024 * 1024 + 1), image_headers))
    if text["http"] != 201:
        raise RuntimeError("Text intake did not succeed")
    if args.analyze or args.expect_missing_key:
        case_id = json.loads(text_response[2])["caseId"]
        record("groq_analysis", send(base, "/api/analyze", json.dumps({
            "caseId": case_id,
            "sourceType": "text",
            "extractionMethod": "user_supplied",
            "reviewedText": TEXT,
            "userCorrected": False,
            "confirmed": True,
        }).encode(), {"Content-Type": "application/json"}))
    record("health_after", send(base, "/api/health"))


if __name__ == "__main__":
    main()
