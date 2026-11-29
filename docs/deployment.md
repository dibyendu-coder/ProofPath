# Embarko deployment and operations

ProofPath is deployed at <https://proofpath.embarko.app>. The application is a single Node service that serves both the built React site and same-origin API. It does not require a database, Docker image, Vite server, or background service. The live application was claimed by its owner. The production Groq key was set in Embarko's environment settings and a real `/api/analyze` request returned HTTP 200 with three findings for a fictional internship.

## Build and runtime

Use Node 20.19 or newer, as required by `package.json`. Embarko's current public documentation does not specify the exact Node release selected by its builder. The package scripts are:

```text
npm ci
npm run build
npm start
```

`npm start` runs `node dist-server/server/index.js`; the server reads the platform's `PORT` and binds to `0.0.0.0`. The built frontend is served from `dist/`. `/verify` works on a direct request and refresh. `/api/health` returns `{"status":"ok"}` without checking Groq or other external services. The platform supplies the HTTPS origin and may replace the application's CSP header.

The initial deployment used an official Embarko source-archive upload because the connected deployment tool accepts only small inline source packages. The `.tar.gz` contained the application sources, package lockfile, configuration, and public assets. It excluded `.env`, `node_modules`, `dist`, tests, artifacts, and development-only local files. Embarko installed dependencies, built the project, and started the Node service. For subsequent deployments, use the Embarko dashboard's source archive workflow or another authenticated method documented by Embarko. Verify build success, live status, and `/api/health` before considering a version promoted.

## Environment and secrets

Set `GROQ_API_KEY` in Embarko's environment settings and apply/restart the app. `GROQ_MODEL` is optional; its default is `openai/gpt-oss-120b`. `PORT` is provided by the host. No key belongs in `.env.example`, frontend code, source archive, Git, logs, or exported reports. A local ignored `.env` is for development only. A missing key produces a structured API configuration error; it never produces a synthetic report. Rotate a key at its provider, update the host secret, apply/restart, and verify one bounded analysis with fictional text.

The host configuration currently has `GROQ_API_KEY` but no `GROQ_MODEL`, so production selects the code default `openai/gpt-oss-120b`. The ignored local `.env` explicitly selects `openai/gpt-oss-20b`; this explains the difference. Both models support Groq strict JSON schema output. Earlier production analyses using the 120b model completed in approximately 2.4–3.5 seconds at the application API. Provider limits depend on the account; consult Groq's current limits page rather than treating public plan figures as this account's quota.

## Phase 8.1 reliability repair

The effective production CSP observed on `/verify` was `default-src 'self'; img-src 'self' data: blob: https: *; style-src 'self' 'unsafe-inline' https: *; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https: *; font-src 'self' data: https: *; connect-src 'self' data: blob: https: *; media-src 'self' data: blob: https: *; worker-src 'self' blob: https: *; object-src 'self' blob: data:; frame-src 'self' blob: data: https: *;`. Embarko replaces the stricter CSP set by the Node service. The live response retained `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and the app's `Permissions-Policy`. React, lazy chunks, local font loading, same-origin API calls, and browser PDF/JSON exports worked under the effective policy in Phase 8. The broad host CSP is a platform-controlled security limitation; do not describe the application CSP as effective on Embarko.

The 12 MP OCR failure was a `422 ocr_memory_limit` emitted by the 160 MiB sampled RSS watchdog. A first repair that only reduced the OCR raster to 1200 px failed on the deployed Linux host: even ordinary mobile and desktop screenshots reached 162–174 MiB during Tesseract recognition. Version 5 split Sharp preprocessing and Tesseract recognition into sequential children, preserving the watchdog and total 15-second deadline. Its first mobile, desktop, long mobile, and 12 MP requests returned 201, but a repeat mobile request hit 161 MiB and returned 422. Version 6 uses 1200 px for ordinary screenshots and 400 px high rasters for very long or high-pixel inputs. On Embarko, mobile, desktop, long mobile, 12 MP, and repeated mobile intake returned 201; two concurrent mobile requests returned 201 and the intended structured 503. Recognition workers sampled 137–154 MiB RSS and the API remained healthy, with no recorded restart or OOM kill. This is bounded functional verification, not a sustained load or container peak measurement. Production logs record only sampled worker RSS and stage, never uploaded text or bytes.

Upload boundary probes returned local JSON 413 for declared and streamed files above 5 MB. On Embarko, a streamed over-limit request returned JSON 413; a request with an over-limit `Content-Length` and no body timed out at the proxy, while one just over the limit disconnected during upload. A malformed multipart request returned JSON 415. An invalid file just below 5 MB reached format validation and returned JSON 415. The frontend rejects selected files over 5 MB before sending them and now provides a useful error while retaining the selected file if a connection closes mid-upload. The proxy's behavior for an incomplete or still-uploading declared body is outside application control.

## Observed live checks

On v6, public HTTPS checks returned: landing page 200; direct and repeated `/verify` 200; health 200; favicon and Open Graph image 200; unknown API route JSON 404; text, `https://example.com/` URL, representative screenshot OCR, and text PDF intake 201; invalid image and PDF 415; and real Groq analysis 200 with four findings and a High risk classification for the fictional sample. A previous Phase 8 browser run displayed a genuine report, graph, verification plan, and export dialog, downloaded a 311,769-byte PDF and 21,332-byte JSON report, and found no horizontal overflow or page errors at 1440, 1280, 768, and 390 CSS px. Browser interaction was not repeated on v6; its UI source is unchanged except for the upload connection error message. A 5 MB plus one byte upload on an earlier version reached the backend and was logged as 413, but the test client lost the connection while still uploading, so the client-visible response was not confirmed. Do not treat these checks as load or worst-case memory tests.

The v6 mobile and desktop OCR fixtures retained the internship title, organization, stipend digits, fee digits, deadline, and contact email. The long mobile and 12 MP fixtures still misread at least one monetary amount; the rupee glyph was omitted in all four. The source review keeps the original screenshot visible and lets the user correct the transcription before sending confirmed text to Groq. OCR must not silently repair monetary values.

The deployed HTML exposes a title, description, favicon, and Open Graph metadata, and the preview image itself returns 200. Its `og:image` uses a root-relative URL; third-party social crawlers were not tested, so an actual share-card preview remains unverified.

## Resource profile and constraints

Embarko's student hosting guide documents a 256 MB per-app memory limit, one process, and no background workers. It does not specify whether child-process RSS is included in its metric, exact cgroup behavior, outbound HTTPS policy, deployment timeout, or process isolation. The production OCR/PDF path does use a short-lived child process per heavy request, so its compatibility must be judged by live behavior and target-host memory telemetry. The app allows at most one heavy OCR or PDF job at once and rejects excess work; there is no waiting queue. The child has a timeout and exits after the request.

The earlier v3 target-host run exposed the valid 4000 × 3000 PNG failure at 422 `ocr_memory_limit`. Version 6 processed the same allowed size successfully, as well as four other sequential OCR cases and a concurrent pair that yielded one 201 and one structured 503 `processing_busy`. The API health check remained 200 afterward. The worker's sampled RSS peak was 154 MiB for recognition and 100 MiB for preprocessing across this run, with server RSS logged at 53–57 MiB. Workers run sequentially, so these peaks are not simultaneous. Embarko reported zero restarts and no OOM kill. Its resource metrics are coarse and did not capture a per-request container peak; target-host container peak memory and recovery are therefore **not tested**. This bounded run does not establish sustained-load readiness.

`python scripts/phase8-profile.py` sampled the Windows API and child-process RSS after the raster and tiling repair. Peaks were 53.0 MiB idle, 53.8 MiB text, 57.9 MiB URL, 154.3 MiB text PDF, 163.3 MiB representative OCR, and 167.7 MiB large 12 MP OCR. Three sequential text requests ended near 60.1 MiB with one process remaining. Two concurrent OCR requests returned 201 and 503, with a 160.4 MiB sampled peak; health returned 200. Earlier single-worker measurements were 181.1 MiB representative OCR and 195.0 MiB large OCR. These are sampled process-tree RSS figures, not hard operating-system limits or Embarko container peaks. They leave uncertain headroom for native allocations and host overhead. Use Embarko's current memory metrics, restart counts, and OOM indicators after each heavy operation; if the platform does not provide per-operation peak memory, mark target-host memory readiness **not tested**. Avoid aggressive load testing on shared hosting.

The production frontend build has an initial JavaScript entry of approximately 276 KB (85 KB gzip), initial CSS 46 KB (10 KB gzip), lazy evidence graph 13 KB (4 KB gzip), lazy verification workspace 10 KB (3 KB gzip), lazy export dialog 103 KB (30 KB gzip), and lazy PDF library chunk 1,138 KB (508 KB gzip). The PDF font is 569 KB and is fetched only for export. These are emitted asset sizes, not a browser network waterfall. The large PDF code is intentional to preserve Unicode report quality.

## Security and troubleshooting

URL retrieval rejects local/private destinations and unsafe redirects, pins validated DNS addresses, and caps response size and time. File signatures, upload byte count, image dimensions, and PDF pages are bounded. OCR/PDF parsing runs in child processes. Groq output is schema-checked, its quotations are checked against confirmed text, and the warning index is calculated deterministically. Rendering of model text and user notes uses React text nodes. Export is client-side with privacy controls and human review; it is not a hosted share link.

For a failure, check live status, `/api/health`, then Embarko stdout/stderr logs using request IDs. Production API logs contain route, status, method, and duration only. A healthy API does not imply Groq is reachable. For analysis authentication errors, confirm the host variable name and apply/restart, then test with fictional text. For OCR/PDF failures, inspect status codes and worker timeout behavior, not uploaded content. Never paste a production key or source document into a support ticket.

To roll back, select a prior successful deployment in Embarko's deployment history and use its rollback action, then poll until live and check `/api/health`, `/verify`, and one fictional intake. Environment variables are managed separately, so verify their presence after rollback. Local changes are not automatically deployed. The current source tree must be rebuilt and uploaded for a code change to reach production.

## References

- [Embarko quickstart](https://embarko.ai/docs/quickstart.md)
- [Embarko deployment guide](https://embarko.ai/docs/deploy.md)
- [Embarko student hosting guide](https://embarko.ai/guides/free-hosting-for-students)
