/** Compare a Tesseract-only child with the combined Sharp + Tesseract worker. */
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { clearInterval, setInterval } from 'node:timers';

if (process.argv[2] === '--worker') {
  const { createWorker } = await import('tesseract.js');
  const require = createRequire(import.meta.url);
  const languagePath = join(
    dirname(require.resolve('@tesseract.js-data/eng')),
    '4.0.0_best_int',
  );
  const bytes = await readFile(process.argv[3]);
  let peak = process.memoryUsage().rss;
  const timer = setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 10);
  const started = performance.now();
  const worker = await createWorker('eng', 1, {
    langPath: languagePath,
    cacheMethod: 'none',
  });
  const result = await worker.recognize(bytes);
  await worker.terminate();
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().rss);
  console.log(
    JSON.stringify({
      peakMiB: Math.round(peak / 1048576),
      ms: Math.round(performance.now() - started),
      chars: result.data.text.length,
      feeExact: /(?<!\d)1[,.]?499(?!\d)/.test(result.data.text),
      title: result.data.text.includes('Frontend Engineering Internship'),
    }),
  );
} else {
  const sharp = (await import('sharp')).default;
  for (const [file, side] of [
    ['mobile.png', 1600],
    ['desktop.jpeg', 1600],
    ['long-mobile.png', 1600],
    ['twelve-megapixel.png', 1200],
  ]) {
    const input = `artifacts/phase8-1/${file}`;
    const normalized = `artifacts/phase8-1/normalized-${file}.png`;
    const bytes = await sharp(await readFile(input), {
      failOn: 'warning',
      limitInputPixels: 12_000_000,
    })
      .rotate()
      .resize({
        width: side,
        height: side,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    await writeFile(normalized, bytes);
    const result = spawnSync(
      process.execPath,
      [process.argv[1], '--worker', normalized],
      {
        encoding: 'utf8',
        timeout: 20000,
      },
    );
    console.log(
      JSON.stringify({
        file,
        side,
        output: result.stdout.trim(),
        error: result.stderr.trim().slice(0, 100),
      }),
    );
  }
}
