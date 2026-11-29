"""Local production RSS sampler using fictional sources; requires psutil and Pillow.

Build first, then run `python scripts/phase8-profile.py`. Pass --analyze to make
one real Groq request using the server's existing environment configuration.
The script prints statuses and aggregate memory only, never source text or keys.
"""

from __future__ import annotations

import argparse
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import psutil
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (
    "FICTIONAL DEMONSTRATION — SOFTWARE DEVELOPMENT INTERNSHIP. "
    "You have been selected for a software development internship. "
    "Pay a refundable registration fee of ₹1,499 within 30 minutes. "
    "Do not contact official HR; communicate through Telegram."
)
MIB = 1024 * 1024


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(base: str, path: str, data: bytes | None = None, headers: dict | None = None):
    req = Request(base + path, data=data, headers=headers or {})
    try:
        with urlopen(req, timeout=35) as response:
            return response.status, json.loads(response.read())
    except HTTPError as error:
        try:
            body = json.loads(error.read())
        except ValueError:
            body = {"code": "non_json_error"}
        return error.code, body


def memory(process: psutil.Process) -> tuple[int, int]:
    processes = [process]
    try:
        processes.extend(process.children(recursive=True))
    except psutil.Error:
        pass
    total = 0
    alive = 0
    for item in processes:
        try:
            total += item.memory_info().rss
            alive += 1
        except psutil.Error:
            pass
    return total, alive


def make_large_image(path: Path):
    image = Image.new("RGB", (4000, 3000), "#f7f5ee")
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.truetype("arial.ttf", 92)
    except OSError:
        font = ImageFont.load_default()
    draw.text((160, 160), "Software development internship", fill="#252525", font=font)
    draw.text((160, 320), "Pay 1499 within 30 minutes", fill="#252525", font=font)
    image.save(path, format="PNG")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--analyze", action="store_true", help="make one live Groq request")
    args = parser.parse_args()
    port = free_port()
    environment = os.environ.copy()
    environment["PORT"] = str(port)
    environment["NODE_ENV"] = "production"
    child = subprocess.Popen(
        ["node", "dist-server/server/index.js"],
        cwd=ROOT,
        env=environment,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    process = psutil.Process(child.pid)
    base = f"http://127.0.0.1:{port}"
    stop = threading.Event()
    samples: list[tuple[int, int]] = []

    def sample():
        while not stop.is_set():
            samples.append(memory(process))
            stop.wait(0.02)

    sampler = threading.Thread(target=sample, daemon=True)
    sampler.start()
    try:
        for _ in range(100):
            if child.poll() is not None:
                raise RuntimeError("production server exited during startup")
            try:
                if request(base, "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("production health check did not respond")

        def run(name: str, operation):
            samples.clear()
            started = time.perf_counter()
            status, body = operation()
            time.sleep(0.15)
            peak = max((item[0] for item in samples), default=0)
            current, processes = memory(process)
            print(json.dumps({
                "case": name,
                "status": status,
                "code": body.get("code"),
                "processingStatus": body.get("processingStatus"),
                "durationMs": round((time.perf_counter() - started) * 1000),
                "peakTreeRssMiB": round(peak / MIB, 1),
                "afterTreeRssMiB": round(current / MIB, 1),
                "processesAfter": processes,
            }))
            return status, body

        run("idle", lambda: request(base, "/api/health"))
        json_headers = {"Content-Type": "application/json"}
        text_data = json.dumps({"sourceType": "text", "text": SOURCE}).encode()
        status, text_result = run(
            "text_intake", lambda: request(base, "/api/intake", text_data, json_headers)
        )
        if status != 201:
            raise RuntimeError("text intake failed")
        run(
            "public_url",
            lambda: request(base, "/api/intake", json.dumps({
                "sourceType": "url", "url": "https://example.com/"
            }).encode(), json_headers),
        )
        pdf = ROOT / "artifacts/phase7/case-a-suspicious.pdf"
        if pdf.exists():
            pdf_bytes = pdf.read_bytes()
            run("text_pdf", lambda: request(base, "/api/intake", pdf_bytes, {
                "Content-Type": "application/octet-stream",
                "X-Source-Type": "pdf",
                "X-File-Name": "fictional-report.pdf",
            }))
        screenshot = (ROOT / "server/processing/fixtures/ocr-sample.png").read_bytes()
        image_headers = {
            "Content-Type": "application/octet-stream",
            "X-Source-Type": "image",
            "X-File-Name": "fictional-screenshot.png",
        }
        run("screenshot_ocr", lambda: request(base, "/api/intake", screenshot, image_headers))
        with tempfile.TemporaryDirectory(prefix="proofpath-profile-") as temporary:
            large_path = Path(temporary) / "large.png"
            make_large_image(large_path)
            large_bytes = large_path.read_bytes()
            run("large_screenshot_ocr", lambda: request(base, "/api/intake", large_bytes, image_headers))
        if args.analyze:
            run("groq_analysis", lambda: request(base, "/api/analyze", json.dumps({
                "caseId": text_result["caseId"],
                "sourceType": "text",
                "extractionMethod": "user_supplied",
                "reviewedText": SOURCE,
                "userCorrected": False,
                "confirmed": True,
            }).encode(), json_headers))
        for index in range(3):
            run(f"sequential_text_{index + 1}", lambda: request(base, "/api/intake", text_data, json_headers))
        def concurrent_ocr():
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [
                    pool.submit(request, base, "/api/intake", screenshot, image_headers)
                    for _ in range(2)
                ]
                statuses = [future.result()[0] for future in futures]
            return 0, {"code": ",".join(map(str, statuses))}

        run("concurrent_ocr", concurrent_ocr)
        print(json.dumps({"finalHealth": request(base, "/api/health")[0]}))
    finally:
        stop.set()
        sampler.join(timeout=1)
        child.terminate()
        try:
            child.wait(timeout=6)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=3)


if __name__ == "__main__":
    main()
