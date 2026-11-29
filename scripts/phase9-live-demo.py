"""Run one real analysis of the documented fictional case against ProofPath.

Prints only status and report metadata, never credentials or the source body.
Usage: python scripts/phase9-live-demo.py https://proofpath.embarko.app
"""

from __future__ import annotations

from datetime import datetime
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "docs/demo/fictional-internship.txt").read_text(encoding="utf-8").strip()


def post(base: str, route: str, payload: dict) -> tuple[int, dict]:
    request = Request(
        base.rstrip("/") + route,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        response = urlopen(request, timeout=40)
    except HTTPError as error:
        response = error
    with response:
        return response.status, json.loads(response.read())


def main() -> None:
    if len(sys.argv) != 2 or not sys.argv[1].startswith("https://"):
        raise SystemExit("Pass the deployed HTTPS base URL")
    base = sys.argv[1]
    intake_status, intake = post(
        base, "/api/intake", {"sourceType": "text", "text": SOURCE}
    )
    UUID(intake["caseId"])
    datetime.fromisoformat(intake["submittedAt"].replace("Z", "+00:00"))
    if intake_status != 201 or intake.get("extractedText") != SOURCE:
        raise RuntimeError("Fictional source intake did not preserve the text")
    analysis_status, report = post(
        base,
        "/api/analyze",
        {
            "caseId": intake["caseId"],
            "sourceType": "text",
            "extractionMethod": "user_supplied",
            "reviewedText": SOURCE,
            "userCorrected": False,
            "confirmed": True,
        },
    )
    if analysis_status != 200 or report.get("status") != "complete":
        print(json.dumps({"intakeHttp": intake_status, "analysisHttp": analysis_status, "code": report.get("code")}))
        raise RuntimeError("Live Groq analysis did not complete")
    quotations_match = all(
        SOURCE[item["start"] : item["end"]] == item["quotation"]
        for item in report["findings"]
    )
    print(json.dumps({
        "intakeHttp": intake_status,
        "analysisHttp": analysis_status,
        "caseIdValid": True,
        "timestampValid": True,
        "sourcePreserved": True,
        "model": report.get("model"),
        "findingCount": len(report["findings"]),
        "classification": report["risk"]["classification"],
        "warningIndex": report["risk"]["score"],
        "findingQuotesMatchSource": quotations_match,
    }))
    if not quotations_match:
        raise RuntimeError("A finding quotation did not match the confirmed source")


if __name__ == "__main__":
    main()
