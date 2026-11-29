import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createWorker } from 'tesseract.js';

type OcrWorkerResult =
  { ok: true; text: string } | { ok: false; code: string; message: string };

const require = createRequire(import.meta.url);
const languagePath = join(
  dirname(require.resolve('@tesseract.js-data/eng')),
  '4.0.0_best_int',
);
const MAX_RSS_BYTES = 160 * 1024 * 1024;
let stage: 'initialization' | 'recognition' | 'termination' = 'initialization';

async function recognizeImage(rasters: Buffer[]): Promise<OcrWorkerResult> {
  try {
    stage = 'initialization';
    const worker = await createWorker('eng', 1, {
      langPath: languagePath,
      cacheMethod: 'none',
    });
    try {
      stage = 'recognition';
      const parts: string[] = [];
      for (const raster of rasters)
        parts.push((await worker.recognize(raster)).data.text.trim());
      const text = parts.filter(Boolean).join('\n');
      if (!text)
        return {
          ok: false,
          code: 'ocr_no_text',
          message: 'No readable text was found in this screenshot.',
        };
      return { ok: true, text };
    } finally {
      stage = 'termination';
      await worker.terminate();
    }
  } catch {
    return {
      ok: false,
      code: 'ocr_failed',
      message: 'Screenshot text extraction failed.',
    };
  }
}

process.once('message', ({ rasters }: { rasters: Buffer[] }) => {
  let finished = false;
  let peakRssBytes = process.memoryUsage().rss;
  let peakStage = stage;
  const observe = () => {
    const rss = process.memoryUsage().rss;
    if (rss > peakRssBytes) {
      peakRssBytes = rss;
      peakStage = stage;
    }
  };
  const send = (result: OcrWorkerResult) => {
    if (finished) return;
    finished = true;
    clearInterval(memoryWatch);
    observe();
    process.send?.({ ...result, peakRssBytes, peakStage }, () =>
      process.exit(0),
    );
  };
  const memoryWatch = setInterval(() => {
    observe();
    if (peakRssBytes > MAX_RSS_BYTES)
      send({
        ok: false,
        code: 'ocr_memory_limit',
        message: 'This screenshot requires too much memory to process.',
      });
  }, 20);
  recognizeImage(rasters)
    .then(send)
    .catch(() =>
      send({
        ok: false,
        code: 'ocr_failed',
        message: 'Screenshot text extraction failed.',
      }),
    );
});
